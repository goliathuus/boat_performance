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

type Duration = '6h' | '1d' | '2d' | '3d';
const DURATION_MS: Record<Duration, number> = {
  '6h': 6 * 3600_000,
  '1d': 24 * 3600_000,
  '2d': 48 * 3600_000,
  '3d': 72 * 3600_000,
};

function defaultName(d: Date) {
  return `Entraînement du ${d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}`;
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
  const [duration, setDuration] = useState<Duration>('6h');
  const [modeCode, setModeCode] = useState('');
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
        if (cancelled) return;
        setBeacons(bs);
        setModes(ms.filter((m) => !m.is_standby));
        setEvents(evs);
        setParticipations(parts);
        setAccounts(profs.filter((p) => !p.disabled_at));
        setModeCode((source?.mode_code ?? ms.find((m) => m.is_default)?.code ?? ms[0]?.code) || '');
        if (source) {
          setName(source.name);
          setOwnerId(source.owner_id);
          const fromParts = parts.filter((p) => p.event_id === source.id);
          setPicked(new Map(fromParts.map((p) => [p.beacon_id, p.display_name])));
          const span = new Date(source.ends_at).getTime() - new Date(source.starts_at).getTime();
          const best = (Object.keys(DURATION_MS) as Duration[]).reduce((a, b) =>
            Math.abs(DURATION_MS[b] - span) < Math.abs(DURATION_MS[a] - span) ? b : a
          );
          setDuration(best);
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
  const endsAt = new Date(startsAt.getTime() + DURATION_MS[duration]);

  // Nom affiché la dernière fois pour chaque balise (participations triées, plus récentes d'abord).
  const lastName = useMemo(() => {
    const m = new Map<string, string>();
    participations.forEach((p) => {
      if (!m.has(p.beacon_id)) m.set(p.beacon_id, p.display_name);
    });
    return m;
  }, [participations]);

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
      else next.set(b.id, lastName.get(b.id) ?? '');
      return next;
    });
  };

  const launch = async () => {
    setError(null);
    if (picked.size === 0) {
      setError('Choisis au moins une balise.');
      return;
    }
    if (when === 'later' && Number.isNaN(startsAt.getTime())) {
      setError('Indique l’heure de départ.');
      return;
    }
    setBusy(true);
    try {
      const id = await createEvent({
        name: name.trim(),
        startsAt,
        endsAt,
        modeCode,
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
          <span className="text-sm font-medium">Durée</span>
          <Choice
            value={duration}
            onChange={setDuration}
            options={[
              { value: '6h', label: '6 h' },
              { value: '1d', label: '1 jour' },
              { value: '2d', label: '2 jours' },
              { value: '3d', label: '3 jours' },
            ]}
          />
          <p className="text-xs text-muted-foreground">
            Fin {endsAt.toLocaleString('fr-FR', { weekday: 'long', hour: '2-digit', minute: '2-digit' })}. Tu pourras arrêter
            plus tôt ou prolonger.
          </p>
        </div>
        <div className="space-y-2">
          <span className="text-sm font-medium">Mode de suivi</span>
          <Choice
            value={modeCode}
            onChange={setModeCode}
            options={modes.map((m) => ({
              value: m.code,
              label: m.label,
              hint: m.gps_interval_s ? `1 position / ${m.gps_interval_s} s` : m.description,
            }))}
          />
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
                          {taken ? `Prise par « ${taken.name} »` : b.short_number != null ? b.serial : lastName.get(b.id) ?? ''}
                        </span>
                      </span>
                    </button>
                    {on && (
                      <input
                        aria-label={`Nom du bateau pour ${beaconLabel(b)}`}
                        placeholder="Nom du bateau ou du coureur"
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

      <div className="sticky bottom-3 z-10 flex gap-2">
        <Button variant="outline" size="lg" className="h-14 rounded-2xl" onClick={() => navigate({ name: 'home' })}>
          Annuler
        </Button>
        <Button size="lg" className="h-14 flex-1 rounded-2xl text-base" disabled={busy || picked.size === 0} onClick={launch}>
          {busy ? 'Lancement…' : when === 'now' ? `Lancer (${picked.size})` : `Programmer (${picked.size})`}
        </Button>
      </div>
    </div>
  );
}
