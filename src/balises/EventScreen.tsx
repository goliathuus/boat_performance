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
  effectiveEnd,
  eventStatus,
  extendEvent,
  getEvent,
  listBeacons,
  listConfigCommands,
  listEventBeacons,
  listEventSegments,
  listModes,
  publicEventUrl,
  renameEvent,
  renameEventBeacon,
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

export function EventScreen({ id, profile }: { id: string; profile: Profile }) {
  const [event, setEvent] = useState<EventRow | null | undefined>(undefined);
  const [version, setVersion] = useState(0);
  const [open, setOpen] = useState(false);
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
    let cancelled = false;
    (async () => {
      try {
        const [p, b, c, sg, ms] = await Promise.all([
          listEventBeacons([event.id]),
          listBeacons({ includeRemoved: true }),
          listConfigCommands(event.id),
          listEventSegments(event.id),
          listModes(),
        ]);
        if (cancelled) return;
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

  // Dernière commande de mode (hors Veille) par balise : a-t-elle échoué ?
  const failedConfig = useMemo(() => {
    const m = new Map<string, ConfigCommand>();
    commands.forEach((c) => {
      if (c.status === 'failed') m.set(c.beacon_id, c);
    });
    return m;
  }, [commands]);

  const run = async (fn: () => Promise<void>, remount = true) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await onChanged(remount);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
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
  const extendOptions = [
    { label: '+2 h', ms: 2 * 3600_000 },
    { label: '+6 h', ms: 6 * 3600_000 },
    { label: '+1 jour', ms: 24 * 3600_000 },
  ].filter((o) => end + o.ms - start <= MAX_SPAN_MS);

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
              const failed = failedConfig.get(p.beacon_id);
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
                  <div className="mt-1 px-1 text-xs text-muted-foreground">{b ? beaconLabel(b) : ''}</div>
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
          {status !== 'expired' && (
            <p className="mt-2 text-xs text-muted-foreground">
              « En attente » : la balise n’a pas encore envoyé de position. Elle peut mettre jusqu’à 30 min à se réveiller.
            </p>
          )}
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
            <SectionTitle>Durée</SectionTitle>
            {extendOptions.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {extendOptions.map((o) => (
                  <Button
                    key={o.label}
                    variant="outline"
                    className="h-11 rounded-xl"
                    disabled={busy}
                    onClick={() => run(() => extendEvent(event.id, new Date(end + o.ms)))}
                  >
                    Prolonger {o.label}
                  </Button>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Durée maximale atteinte (3 jours).</p>
            )}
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

        <ErrorNote error={error} />
      </div>
    </Sheet>
  );
}
