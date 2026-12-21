/**
 * « Nouvel entraînement » : un seul écran, tout pré-rempli.
 * Nom, départ (maintenant ou plus tard), durée, mode de suivi, balises avec le
 * nom du bateau repris de la dernière fois. « Lancer » et c'est parti.
 */
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { cn } from '@/lib/utils';
import {
  createEvent,
  effectiveEnd,
  getEvent,
  listBeacons,
  listEventBeacons,
  listEvents,
  listEventSegments,
  listModes,
  listProfiles,
  type Beacon,
  type EventBeaconRow,
  type EventRow,
  type Profile,
  type TrackingMode,
} from './api';
import { Card, Choice, ErrorNote, Field, SectionTitle, beaconLabel, inputClass, navigate } from './ui';
import { Battery, useBeaconsStatus } from './beaconVisuals';
import { ModeInfoButton } from './ModeInfo';
import { BudgetMeters, ModePlanner, PlanBar, normalizePlan, planBudget, type PlanSlot } from './ModePlanner';

/** Durées rapides (en heures) : elles remplissent l'heure de fin. */
const QUICK_HOURS = [6, 12] as const;
type Quick = (typeof QUICK_HOURS)[number];
const MAX_SPAN_MS = 72 * 3600_000;

function defaultName(d: Date) {
  return `Entraînement du ${d.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long' })}`;
}

/** Valeur pour <input type="datetime-local"> à l'heure locale. */
function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function nextRoundHour() {
  const d = new Date();
  d.setHours(d.getHours() + 1, 0, 0, 0);
  return d;
}

export function NewEventScreen({ profile, from }: { profile: Profile; from?: string }) {
  const isAdmin = profile.role === 'admin';
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [beacons, setBeacons] = useState<Beacon[]>([]);
  const [modes, setModes] = useState<TrackingMode[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [participations, setParticipations] = useState<EventBeaconRow[]>([]);
  const [accounts, setAccounts] = useState<Profile[]>([]);

  const [ownerId, setOwnerId] = useState(profile.id);
  const [name, setName] = useState(defaultName(new Date()));
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [laterAt, setLaterAt] = useState(toLocalInput(nextRoundHour()));
  // Durée rapide choisie (la fin suit le départ), ou null si la fin a été saisie à la main.
  const [quick, setQuick] = useState<Quick | null>(6);
  const [endAt, setEndAt] = useState('');
  // Planning du suivi : créneaux en minutes depuis le départ.
  const [plan, setPlan] = useState<PlanSlot[]>([]);
  const [planning, setPlanning] = useState(false);
  const [picked, setPicked] = useState<Map<string, string>>(new Map()); // beacon_id → nom affiché
  const [busy, setBusy] = useState(false);
  const live = useBeaconsStatus();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [bs, ms, evs, parts, profs, source] = await Promise.all([
          listBeacons(),
          listModes(),
          listEvents(),
          listEventBeacons(),
          isAdmin ? listProfiles() : Promise.resolve([] as Profile[]),
          from ? getEvent(from) : Promise.resolve(null),
        ]);
        const sourceSegments = source ? await listEventSegments(source.id) : [];
        if (cancelled) return;
        setBeacons(bs);
        setModes(ms.filter((m) => !m.is_standby));
        setEvents(evs);
        setParticipations(parts);
        setAccounts(profs.filter((p) => !p.disabled_at));
        const defaultMode = (ms.find((m) => m.is_default && !m.is_standby) ?? ms.find((m) => !m.is_standby))?.code ?? '';
        setPlan(
          source && sourceSegments.length
            ? sourceSegments.map((x) => ({
                offsetMin: Math.round((new Date(x.starts_at).getTime() - new Date(source.starts_at).getTime()) / 60_000),
                mode: x.mode_code,
              }))
            : [{ offsetMin: 0, mode: source?.mode_code ?? defaultMode }]
        );
        if (source) {
          setName(source.name);
          setOwnerId(source.owner_id);
          const fromParts = parts.filter((p) => p.event_id === source.id);
          setPicked(new Map(fromParts.map((p) => [p.beacon_id, p.display_name])));
          const span = new Date(source.ends_at).getTime() - new Date(source.starts_at).getTime();
          const q = QUICK_HOURS.find((h) => Math.abs(h * 3600_000 - span) < 60_000) ?? null;
          setQuick(q);
          if (q === null) setEndAt(toLocalInput(new Date(Date.now() + span)));
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAdmin, from]);

  const startsAt = when === 'now' ? new Date() : new Date(laterAt);
  const endsAt = quick !== null ? new Date(startsAt.getTime() + quick * 3600_000) : new Date(endAt);
  const spanMs = endsAt.getTime() - startsAt.getTime();
  const periodError = Number.isNaN(spanMs)
    ? 'Indique l’heure de départ et l’heure de fin.'
    : spanMs <= 0
      ? 'La fin doit être après le départ.'
      : spanMs > MAX_SPAN_MS
        ? 'Un entraînement dure 3 jours au maximum.'
        : null;

  // Planning ramené à la durée choisie, et garde-fous.
  const spanMin = Math.round(spanMs / 60_000);
  const effectivePlan = periodError ? plan : normalizePlan(plan, spanMin);
  // Un mode réservé aux créneaux (Ultra High), même seul, s'affiche en planning.
  const custom =
    effectivePlan.length > 1 || !!modes.find((m) => m.code === effectivePlan[0]?.mode)?.planner_only;
  const overBudget = periodError ? [] : planBudget(effectivePlan, startsAt, endsAt, modes).filter((b) => b.over);
  const budgetError = overBudget.length
    ? overBudget.map((b) => `${b.labels} : ${b.limit} h au maximum`).join(' · ') + ' — découpe le planning (Low la nuit par exemple).'
    : null;


  // Balises déjà prises par un autre entraînement sur la période choisie.
  const startMs = startsAt.getTime();
  const endMs = endsAt.getTime();
  const takenBy = useMemo(() => {
    const m = new Map<string, EventRow>();
    const byId = new Map(events.map((e) => [e.id, e]));
    participations.forEach((p) => {
      const e = byId.get(p.event_id);
      if (!e) return;
      if (new Date(e.starts_at).getTime() < endMs && effectiveEnd(e).getTime() > startMs) m.set(p.beacon_id, e);
    });
    return m;
  }, [events, participations, startMs, endMs]);

  const ownBeacons = beacons.filter((b) => b.owner_id === ownerId);

  // Une balise devenue indisponible (changement d'horaire ou de compte) est décochée.
  useEffect(() => {
    setPicked((prev) => {
      let changed = false;
      const next = new Map(prev);
      prev.forEach((_, id) => {
        const b = beacons.find((x) => x.id === id);
        if (!b || b.owner_id !== ownerId || takenBy.has(id)) {
          next.delete(id);
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [beacons, ownerId, takenBy]);

  const toggle = (b: Beacon) => {
    setPicked((prev) => {
      const next = new Map(prev);
      if (next.has(b.id)) next.delete(b.id);
      // Nom par défaut : « Balise N » (champ vide, le nom de la balise sert si rien n'est saisi).
      else next.set(b.id, '');
      return next;
    });
  };

  const launch = async () => {
    setError(null);
    if (picked.size === 0) {
      setError('Choisis au moins une balise.');
      return;
    }
    if (periodError || budgetError) {
      setError(periodError ?? budgetError);
      return;
    }
    setBusy(true);
    try {
      const id = await createEvent({
        name: name.trim(),
        startsAt,
        endsAt,
        modeCode: effectivePlan[0].mode,
        segments: effectivePlan.map((x) => ({ startsAt: new Date(startsAt.getTime() + x.offsetMin * 60_000), modeCode: x.mode })),
        beacons: [...picked].map(([beacon_id, display_name]) => {
          const b = beacons.find((x) => x.id === beacon_id)!;
          return { beacon_id, display_name: display_name.trim() || beaconLabel(b) };
        }),
        ownerId: isAdmin ? ownerId : undefined,
      });
      navigate({ name: 'event', id });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  if (loading) return <LoadingSpinner text="Chargement…" />;

  if (planning && !periodError) {
    return (
      <ModePlanner
        plan={effectivePlan}
        onChange={setPlan}
        start={startsAt}
        end={endsAt}
        modes={modes}
        onDone={() => setPlanning(false)}
      />
    );
  }

  return (
    <div className="space-y-6">
      {isAdmin && accounts.length > 1 && (
        <Card>
          <Field label="Pour le compte">
            <select value={ownerId} onChange={(e) => setOwnerId(e.target.value)} className={inputClass}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.id === profile.id ? 'Moi (admin)' : `${a.club_name || a.email}${a.coach_name ? ` — ${a.coach_name}` : ''}`}
                </option>
              ))}
            </select>
          </Field>
        </Card>
      )}

      <Card className="space-y-5">
        <Field label="Nom">
          <input value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
        </Field>
        <div className="space-y-2">
          <span className="text-sm font-medium">Départ</span>
          <Choice
            value={when}
            onChange={setWhen}
            options={[
              { value: 'now', label: 'Maintenant' },
              { value: 'later', label: 'Plus tard' },
            ]}
          />
          {when === 'later' && (
            <input
              type="datetime-local"
              value={laterAt}
              onChange={(e) => setLaterAt(e.target.value)}
              className={cn(inputClass, 'mt-2')}
            />
          )}
        </div>
        <div className="space-y-2">
          <span className="text-sm font-medium">Fin</span>
          <div className="grid grid-cols-2 gap-2">
            {QUICK_HOURS.map((h) => (
              <button
                key={h}
                type="button"
                aria-pressed={quick === h}
                onClick={() => setQuick(h)}
                className={cn(
                  'h-14 rounded-2xl border text-lg font-semibold transition-colors',
                  quick === h
                    ? 'border-primary bg-primary/15 text-foreground'
                    : 'border-input bg-background/40 text-muted-foreground hover:text-foreground'
                )}
              >
                {h} h
              </button>
            ))}
          </div>
          <input
            type="datetime-local"
            aria-label="Heure de fin"
            value={Number.isNaN(endsAt.getTime()) ? endAt : toLocalInput(endsAt)}
            onChange={(e) => {
              setEndAt(e.target.value);
              setQuick(null);
            }}
            className={inputClass}
          />
          <p className={cn('text-xs', periodError ? 'text-red-300' : 'text-muted-foreground')}>
            {periodError ??
              `Durée ${Math.floor(spanMs / 3600_000)} h${String(Math.round((spanMs % 3600_000) / 60_000)).padStart(2, '0')} · 3 jours maximum. Tu pourras arrêter plus tôt ou prolonger.`}
          </p>
        </div>
        <div className="space-y-2">
          <div className="flex items-baseline justify-between">
            <span className="text-sm font-medium">Mode de suivi</span>
            <button
              type="button"
              disabled={!!periodError}
              onClick={() => setPlanning(true)}
              className="text-sm font-medium text-primary hover:underline disabled:opacity-50"
            >
              {custom ? 'Modifier le planning' : 'Personnaliser par créneaux'}
            </button>
          </div>
          {custom ? (
            <button type="button" onClick={() => setPlanning(true)} className="block w-full text-left">
              <PlanBar plan={effectivePlan} start={startsAt} end={endsAt} modes={modes} />
            </button>
          ) : (
            // Téléphone : une ligne par mode (nom à gauche, rythme à droite) ; ordinateur : trois cartes.
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {modes.filter((m) => !m.planner_only).map((m) => {
                const on = effectivePlan[0]?.mode === m.code;
                return (
                  <div key={m.code} className="relative">
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => setPlan([{ offsetMin: 0, mode: m.code }])}
                      className={cn(
                        'flex h-full min-h-12 w-full items-center justify-between gap-3 rounded-2xl border py-2.5 pl-4 pr-12 text-left transition-colors sm:block sm:pl-3 sm:pr-8',
                        on ? 'border-primary bg-primary/15' : 'border-input text-muted-foreground hover:text-foreground'
                      )}
                    >
                      <span className="block font-semibold">{m.label}</span>
                      <span className="block text-right text-xs opacity-80 sm:text-left">
                        {m.gps_interval_s ? `1 position / ${m.gps_interval_s >= 60 ? `${m.gps_interval_s / 60} min` : `${m.gps_interval_s} s`}` : m.description}
                        {m.budget_hours ? ` · ${m.budget_hours} h max` : ''}
                      </span>
                    </button>
                    <ModeInfoButton mode={m} className="absolute right-3 top-1/2 -translate-y-1/2 sm:right-2 sm:top-2 sm:translate-y-0" />
                  </div>
                );
              })}
            </div>
          )}
          {!periodError && (custom || budgetError) && (
            <BudgetMeters plan={effectivePlan} start={startsAt} end={endsAt} modes={modes} />
          )}
          {budgetError && <p className="text-xs text-red-300">{budgetError}</p>}
        </div>
      </Card>

      <div>
        <SectionTitle aside={<span className="text-xs text-muted-foreground">{picked.size} choisie{picked.size > 1 ? 's' : ''}</span>}>
          Balises
        </SectionTitle>
        {ownBeacons.length === 0 ? (
          <Card>
            <p className="text-sm text-muted-foreground">Aucune balise sur ce compte pour l’instant.</p>
          </Card>
        ) : (
          <ul className="space-y-2">
            {ownBeacons.map((b) => {
              const taken = takenBy.get(b.id);
              const on = picked.has(b.id);
              return (
                <li key={b.id}>
                  <div
                    className={cn(
                      'glass flex flex-wrap items-center gap-3 rounded-2xl border p-3 transition-colors',
                      on && 'border-primary bg-primary/10',
                      taken && 'opacity-50'
                    )}
                  >
                    <button
                      type="button"
                      disabled={!!taken}
                      onClick={() => toggle(b)}
                      aria-pressed={on}
                      className="flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left disabled:cursor-not-allowed"
                    >
                      <span
                        className={cn(
                          'grid h-6 w-6 flex-none place-items-center rounded-md border text-sm',
                          on ? 'border-primary bg-primary text-primary-foreground' : 'border-input'
                        )}
                      >
                        {on ? '✓' : ''}
                      </span>
                      <span className="min-w-0">
                        <span className="flex items-center gap-2.5">
                          <span className="font-semibold">{beaconLabel(b)}</span>
                          <Battery value={live.status.get(b.id)?.battery} />
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {taken ? `Prise par « ${taken.name} »` : b.short_number != null ? b.serial : ''}
                        </span>
                      </span>
                    </button>
                    {on && (
                      <input
                        aria-label={`Nom du bateau pour ${beaconLabel(b)}`}
                        placeholder={`${beaconLabel(b)} (ou nom du bateau, du coureur)`}
                        value={picked.get(b.id) ?? ''}
                        onChange={(e) => {
                          const v = e.target.value;
                          setPicked((prev) => new Map(prev).set(b.id, v));
                        }}
                        className={cn(inputClass, 'basis-full sm:basis-60 sm:flex-none')}
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <ErrorNote error={error} />

      {/* Barre d'action collée en bas, sur un fond opaque : le texte ne passe plus dessous. */}
      <div className="sticky bottom-0 z-10 -mx-4 flex gap-2 bg-gradient-to-t from-background via-background/95 to-background/0 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-4 sm:-mx-6 sm:px-6">
        <Button variant="outline" size="lg" className="h-14 rounded-2xl" onClick={() => navigate({ name: 'home' })}>
          Annuler
        </Button>
        <Button size="lg" className="h-14 flex-1 rounded-2xl text-base" disabled={busy || picked.size === 0 || !!periodError || !!budgetError} onClick={launch}>
          {busy ? 'Lancement…' : when === 'now' ? `Lancer (${picked.size})` : `Programmer (${picked.size})`}
        </Button>
      </div>
    </div>
  );
}
