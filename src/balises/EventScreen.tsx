/**
 * Vue entraîneur d'un entraînement : la même carte que le lien public (direct
 * puis replay), plus un bouton « Gérer » : partager, état des balises,
 * prolonger, arrêter, renommer.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PublicEventPage } from '@/app/PublicEventPage';
import { Button } from '@/components/ui/button';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { useReplayStore } from '@/state/useReplayStore';
import {
  addEventBeacons,
  deleteEvent,
  effectiveEnd,
  eventStatus,
  getEvent,
  listBeacons,
  listConfigCommands,
  listEventBeacons,
  listEventSegments,
  listEvents,
  listModes,
  publicEventUrl,
  renameEvent,
  removeEventBeacon,
  renameEventBeacon,
  setEventEnd,
  stopEvent,
  type Beacon,
  type ConfigCommand,
  type EventBeaconRow,
  type EventRow,
  type Profile,
  type Segment,
  type TrackingMode,
} from './api';
import { PlanBar } from './ModePlanner';
import { ErrorNote, SectionTitle, Sheet, beaconLabel, formatWhen, inputClass, navigate } from './ui';

const MAX_SPAN_MS = 72 * 3600_000;

function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function EventScreen({ id, profile, manage = false }: { id: string; profile: Profile; manage?: boolean }) {
  const [event, setEvent] = useState<EventRow | null | undefined>(undefined);
  const [version, setVersion] = useState(0);
  // Ouvert d'emblée quand on arrive par « Modifier » depuis la liste.
  const [open, setOpen] = useState(manage);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setEvent(await getEvent(id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setEvent(null);
    }
  }, [id]);

  useEffect(() => {
    void reload();
  }, [reload]);

  if (event === undefined) {
    return (
      <div className="w-screen app-shell grid place-items-center">
        <LoadingSpinner size="lg" text="Chargement…" />
      </div>
    );
  }
  if (!event) {
    return (
      <div className="w-screen app-shell grid place-items-center p-6 text-center">
        <div className="space-y-4">
          <p className="font-semibold">Entraînement introuvable.</p>
          <ErrorNote error={error} />
          <Button onClick={() => navigate({ name: 'home' })}>Mes entraînements</Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <PublicEventPage
        key={`${event.share_token}-${version}`}
        token={event.share_token}
        onBack={() => navigate({ name: 'home' })}
        actions={
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="glass h-10 flex-none rounded-full border bg-primary/20 px-4 text-sm font-semibold"
          >
            Gérer
          </button>
        }
      />
      <ManageSheet
        open={open}
        onClose={() => setOpen(false)}
        event={event}
        profile={profile}
        onChanged={async (remount) => {
          await reload();
          if (remount) setVersion((v) => v + 1);
        }}
      />
    </>
  );
}

function ManageSheet({
  open,
  onClose,
  event,
  profile,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  event: EventRow;
  profile: Profile;
  onChanged: (remount: boolean) => Promise<void>;
}) {
  const [parts, setParts] = useState<EventBeaconRow[]>([]);
  const [beacons, setBeacons] = useState<Map<string, Beacon>>(new Map());
  const [commands, setCommands] = useState<ConfigCommand[]>([]);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [otherEvents, setOtherEvents] = useState<EventRow[]>([]);
  const [allParts, setAllParts] = useState<EventBeaconRow[]>([]);
  const [adding, setAdding] = useState<Map<string, string> | null>(null); // beacon_id → nom
  const [removing, setRemoving] = useState<string | null>(null);
  const [endInput, setEndInput] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [modes, setModes] = useState<TrackingMode[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [name, setName] = useState(event.name);
  const sessions = useReplayStore((s) => s.sessions);
  const status = eventStatus(event);
  const url = publicEventUrl(event.share_token);
  const isAdmin = profile.role === 'admin';

  useEffect(() => {
    if (!open) return;
    setName(event.name);
    setError(null);
    setConfirmStop(false);
    setConfirmDelete(false);
    setAdding(null);
    setRemoving(null);
    setEndInput(toLocalInput(new Date(event.ends_at)));
    let cancelled = false;
    (async () => {
      try {
        const [p, b, c, sg, ms, evs, ap] = await Promise.all([
          listEventBeacons([event.id]),
          listBeacons({ includeRemoved: true }),
          listConfigCommands(event.id),
          listEventSegments(event.id),
          listModes(),
          listEvents(),
          listEventBeacons(),
        ]);
        if (cancelled) return;
        setOtherEvents(evs.filter((x) => x.id !== event.id));
        setAllParts(ap);
        setSegments(sg);
        setModes(ms);
        setParts(p.sort((x, y) => x.display_name.localeCompare(y.display_name)));
        setBeacons(new Map(b.map((x) => [x.id, x])));
        setCommands(c);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, event]);

  // Par balise : le dernier envoi déjà dû (reçu, en attente ou en échec).
  // Un échec suivi d'un renvoi réussi pour la même heure ne compte plus.
  const lastConfig = useMemo(() => {
    const m = new Map<string, ConfigCommand>();
    const now = Date.now();
    [...commands]
      .filter((c) => c.status !== 'cancelled' && new Date(c.apply_at).getTime() <= now + 60_000)
      .sort((a, b) => a.apply_at.localeCompare(b.apply_at) || a.created_at.localeCompare(b.created_at))
      .forEach((c) => m.set(c.beacon_id, c));
    return m;
  }, [commands]);

  /** Exécute une action ; true si elle a réussi. */
  const run = async (fn: () => Promise<void>, remount = true): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await onChanged(remount);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const share = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: event.name, url });
        return;
      } catch {
        /* partage annulé : on copie à la place */
      }
    }
    await navigator.clipboard.writeText(url);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const start = new Date(event.starts_at).getTime();
  const end = effectiveEnd(event).getTime();
  const editable = status !== 'expired';

  // Balises du compte libres sur la période de l'entraînement.
  const inEvent = new Set(parts.map((p) => p.beacon_id));
  const busyBeacons = new Set(
    allParts
      .filter((p) => {
        const e = otherEvents.find((x) => x.id === p.event_id);
        return e && new Date(e.starts_at).getTime() < end && effectiveEnd(e).getTime() > start;
      })
      .map((p) => p.beacon_id)
  );
  const lastName = new Map<string, string>();
  allParts.forEach((p) => {
    if (!lastName.has(p.beacon_id)) lastName.set(p.beacon_id, p.display_name);
  });
  const freeBeacons = [...beacons.values()]
    .filter((b) => !b.removed_at && b.owner_id === event.owner_id && !inEvent.has(b.id) && !busyBeacons.has(b.id))
    .sort((a, b) => (a.short_number ?? 9999) - (b.short_number ?? 9999));

  // Nouvelle fin saisie.
  const newEnd = new Date(endInput);
  const newEndError = Number.isNaN(newEnd.getTime())
    ? 'Heure de fin invalide.'
    : newEnd.getTime() <= Date.now() + 60_000
      ? 'La fin doit être dans le futur (sinon, arrête l’entraînement).'
      : newEnd.getTime() - start > MAX_SPAN_MS
        ? 'Un entraînement dure 3 jours au maximum.'
        : null;
  const endChanged = !Number.isNaN(newEnd.getTime()) && Math.abs(newEnd.getTime() - new Date(event.ends_at).getTime()) >= 60_000;

  return (
    <Sheet open={open} onClose={onClose} title="Gérer l’entraînement">
      <div className="space-y-5">
        <div className="text-sm text-muted-foreground">
          {formatWhen(event.starts_at)} → {formatWhen(effectiveEnd(event))}
          {event.stopped_at && ' (arrêté)'}
        </div>

        {segments.length > 0 && (
          <section>
            <SectionTitle>Planning du suivi</SectionTitle>
            <PlanBar
              plan={segments.map((x) => ({
                offsetMin: Math.round((new Date(x.starts_at).getTime() - new Date(event.starts_at).getTime()) / 60_000),
                mode: x.mode_code,
              }))}
              start={new Date(event.starts_at)}
              end={new Date(event.ends_at)}
              modes={modes}
            />
          </section>
        )}

        <section>
          <SectionTitle>Lien à partager</SectionTitle>
          <p className="mb-2 text-sm text-muted-foreground">Sans compte : le direct, puis le replay au même lien.</p>
          <div className="flex gap-2">
            <input readOnly value={url} onFocus={(e) => e.target.select()} className={`${inputClass} text-xs`} />
            <Button className="h-11 rounded-xl" onClick={share}>
              {copied ? 'Copié ✓' : 'Partager'}
            </Button>
          </div>
        </section>

        <section>
          <SectionTitle>Bateaux</SectionTitle>
          <ul className="space-y-2">
            {parts.map((p) => {
              const b = beacons.get(p.beacon_id);
              const hasPoints = (sessions.get(p.id)?.points.length ?? 0) > 0;
              const last = lastConfig.get(p.beacon_id);
              const failed = last?.status === 'failed' ? last : undefined;
              const modeLabel = last ? (modes.find((m) => m.code === last.mode_code)?.label ?? last.mode_code) : '';
              return (
                <li key={p.id} className="rounded-xl border border-input p-2.5">
                  <div className="flex items-center gap-2">
                    <input
                      aria-label="Nom du bateau"
                      defaultValue={p.display_name}
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        if (v && v !== p.display_name) void run(() => renameEventBeacon(p.id, v));
                      }}
                      className={`${inputClass} h-9 flex-1`}
                    />
                    <span
                      className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        hasPoints ? 'bg-emerald-400/15 text-emerald-300' : 'bg-amber-400/15 text-amber-200'
                      }`}
                    >
                      {hasPoints ? 'Active' : status === 'expired' ? 'Aucun point' : 'En attente'}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 px-1 text-xs text-muted-foreground">
                    <span>{b ? beaconLabel(b) : ''}</span>
                    {editable && removing !== p.id && (
                      <button type="button" className="font-semibold text-red-300 hover:underline" onClick={() => setRemoving(p.id)}>
                        Retirer
                      </button>
                    )}
                  </div>
                  {removing === p.id && (
                    <div className="mt-2 space-y-2 rounded-lg border border-red-400/30 bg-red-400/10 p-2.5 text-xs">
                      <p>
                        {status === 'active'
                          ? 'La balise repasse en veille tout de suite et sa trace disparaît du replay.'
                          : 'La balise ne recevra rien pour cet entraînement.'}
                      </p>
                      <div className="flex gap-2">
                        <Button variant="outline" size="sm" className="rounded-lg" onClick={() => setRemoving(null)}>
                          Annuler
                        </Button>
                        <Button
                          variant="destructive"
                          size="sm"
                          className="flex-1 rounded-lg"
                          disabled={busy}
                          onClick={() => run(() => removeEventBeacon(p.id)).then((ok) => ok && setRemoving(null))}
                        >
                          Retirer {p.display_name}
                        </Button>
                      </div>
                    </div>
                  )}
                  {last && last.status === 'applied' && (
                    <div className="mt-1 px-1 text-xs text-emerald-300/90">
                      {modeLabel} reçu par la balise
                      {last.applied_at && ` à ${new Date(last.applied_at).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' })}`}
                    </div>
                  )}
                  {last && last.status === 'scheduled' && (
                    <div className="mt-1 px-1 text-xs text-amber-200">
                      {modeLabel} envoyé, pas encore reçu : la balise le prendra à son prochain contact (en veille, dès qu’elle bouge).
                    </div>
                  )}
                  {failed && (
                    <div className="mt-1 px-1 text-xs text-amber-200">
                      Mode de suivi non envoyé à la balise : elle garde son réglage actuel.
                      {isAdmin && failed.response && (
                        <span className="block break-all opacity-80">{String(failed.response.error ?? JSON.stringify(failed.response))}</span>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {editable && (
            <p className="mt-2 text-xs text-muted-foreground">
              « En attente » : la balise n’a pas encore envoyé de position. Elle peut mettre jusqu’à 30 min à se réveiller.
            </p>
          )}
          {editable &&
            (adding === null ? (
              <Button variant="outline" className="mt-3 h-11 w-full rounded-xl" onClick={() => setAdding(new Map())}>
                + Ajouter des balises
              </Button>
            ) : (
              <div className="mt-3 space-y-2 rounded-xl border border-primary/40 p-3">
                {freeBeacons.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Aucune autre balise libre sur ce compte pendant cet entraînement.</p>
                ) : (
                  freeBeacons.map((b) => {
                    const on = adding.has(b.id);
                    return (
                      <div key={b.id} className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          aria-pressed={on}
                          onClick={() =>
                            setAdding((prev) => {
                              const next = new Map(prev ?? []);
                              if (next.has(b.id)) next.delete(b.id);
                              else next.set(b.id, lastName.get(b.id) ?? '');
                              return next;
                            })
                          }
                          className="flex min-h-10 items-center gap-2 text-left text-sm"
                        >
                          <span
                            className={`grid h-5 w-5 place-items-center rounded border text-xs ${on ? 'border-primary bg-primary text-primary-foreground' : 'border-input'}`}
                          >
                            {on ? '✓' : ''}
                          </span>
                          <span className="font-semibold">{beaconLabel(b)}</span>
                        </button>
                        {on && (
                          <input
                            aria-label={`Nom du bateau pour ${beaconLabel(b)}`}
                            placeholder="Nom du bateau"
                            value={adding.get(b.id) ?? ''}
                            onChange={(e) => {
                              const v = e.target.value;
                              setAdding((prev) => new Map(prev ?? []).set(b.id, v));
                            }}
                            className={`${inputClass} h-9 min-w-0 flex-1`}
                          />
                        )}
                      </div>
                    );
                  })
                )}
                <p className="text-xs text-muted-foreground">Elles reçoivent tout de suite le mode en cours, puis la suite du planning.</p>
                <div className="flex gap-2">
                  <Button variant="outline" className="h-10 rounded-xl" onClick={() => setAdding(null)}>
                    Annuler
                  </Button>
                  <Button
                    className="h-10 flex-1 rounded-xl"
                    disabled={busy || adding.size === 0}
                    onClick={() =>
                      run(() =>
                        addEventBeacons(
                          event.id,
                          [...adding].map(([beacon_id, display_name]) => {
                            const b = beacons.get(beacon_id)!;
                            return { beacon_id, display_name: display_name.trim() || beaconLabel(b) };
                          })
                        )
                      ).then((ok) => ok && setAdding(null))
                    }
                  >
                    Ajouter ({adding.size})
                  </Button>
                </div>
              </div>
            ))}
        </section>

        <section>
          <SectionTitle>Nom de l’entraînement</SectionTitle>
          <div className="flex gap-2">
            <input value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
            <Button
              variant="outline"
              className="h-11 rounded-xl"
              disabled={busy || !name.trim() || name.trim() === event.name}
              onClick={() => run(() => renameEvent(event.id, name.trim()))}
            >
              Renommer
            </Button>
          </div>
        </section>

        {status !== 'expired' && (
          <section>
            <SectionTitle>Heure de fin</SectionTitle>
            <div className="flex flex-wrap gap-2">
              {[
                { label: '+2 h', ms: 2 * 3600_000 },
                { label: '+6 h', ms: 6 * 3600_000 },
              ].map((o) => (
                <Button
                  key={o.label}
                  variant="outline"
                  className="h-11 rounded-xl"
                  disabled={busy || end + o.ms - start > MAX_SPAN_MS}
                  onClick={() => run(() => setEventEnd(event.id, new Date(end + o.ms)))}
                >
                  Prolonger {o.label}
                </Button>
              ))}
            </div>
            <div className="mt-2 flex gap-2">
              <input
                type="datetime-local"
                aria-label="Nouvelle heure de fin"
                value={endInput}
                onChange={(e) => setEndInput(e.target.value)}
                className={inputClass}
              />
              <Button
                variant="outline"
                className="h-11 rounded-xl"
                disabled={busy || !endChanged || !!newEndError}
                onClick={() => run(() => setEventEnd(event.id, newEnd))}
              >
                Enregistrer
              </Button>
            </div>
            <p className={`mt-1 text-xs ${endChanged && newEndError ? 'text-red-300' : 'text-muted-foreground'}`}>
              {endChanged && newEndError
                ? newEndError
                : 'Plus tôt ou plus tard : le retour en veille suit la nouvelle heure. 3 jours maximum.'}
            </p>
            <div className="mt-3">
              {confirmStop ? (
                <div className="space-y-2 rounded-xl border border-red-400/30 bg-red-400/10 p-3">
                  <p className="text-sm">
                    Les balises repassent en veille. Le replay reste disponible au même lien.
                  </p>
                  <div className="flex gap-2">
                    <Button variant="outline" className="h-11 rounded-xl" onClick={() => setConfirmStop(false)}>
                      Annuler
                    </Button>
                    <Button
                      variant="destructive"
                      className="h-11 flex-1 rounded-xl"
                      disabled={busy}
                      onClick={() => run(() => stopEvent(event.id))}
                    >
                      Arrêter maintenant
                    </Button>
                  </div>
                </div>
              ) : (
                <Button variant="destructive" className="h-11 w-full rounded-xl" onClick={() => setConfirmStop(true)}>
                  Arrêter l’entraînement
                </Button>
              )}
            </div>
          </section>
        )}

        {status === 'expired' && (
          <Button className="h-11 w-full rounded-xl" onClick={() => navigate({ name: 'new', from: event.id })}>
            Relancer avec les mêmes bateaux
          </Button>
        )}

        <section className="border-t border-border/50 pt-4">
          {confirmDelete ? (
            <div className="space-y-2 rounded-xl border border-red-400/30 bg-red-400/10 p-3">
              <p className="text-sm">
                L’entraînement, son lien public et son replay disparaissent.
                {status === 'active' && ' Les balises repassent en veille tout de suite.'}
                {status === 'upcoming' && ' Rien ne sera envoyé aux balises.'}
              </p>
              <div className="flex gap-2">
                <Button variant="outline" className="h-11 rounded-xl" onClick={() => setConfirmDelete(false)}>
                  Annuler
                </Button>
                <Button
                  variant="destructive"
                  className="h-11 flex-1 rounded-xl"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setError(null);
                    try {
                      await deleteEvent(event.id);
                      navigate({ name: 'home' });
                    } catch (e) {
                      setError(e instanceof Error ? e.message : String(e));
                      setBusy(false);
                    }
                  }}
                >
                  Supprimer définitivement
                </Button>
              </div>
            </div>
          ) : (
            <button type="button" className="text-sm font-semibold text-red-300 hover:underline" onClick={() => setConfirmDelete(true)}>
              Supprimer l’entraînement
            </button>
          )}
        </section>

        <ErrorNote error={error} />
      </div>
    </Sheet>
  );
}
