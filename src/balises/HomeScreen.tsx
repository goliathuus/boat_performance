/** Accueil entraîneur (et admin) : les entraînements, et le gros bouton pour en lancer un. */
import { useEffect, useMemo, useState } from 'react';
import { StatusPill } from '@/components/ui/brand';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { Button } from '@/components/ui/button';
import {
  eventStatus,
  effectiveEnd,
  listEventBeacons,
  listEvents,
  listProfiles,
  publicEventUrl,
  type EventBeaconRow,
  type EventRow,
  type Profile,
} from './api';
import { Card, ErrorNote, SectionTitle, formatWhen, navigate } from './ui';

export function HomeScreen({ profile }: { profile: Profile }) {
  const [events, setEvents] = useState<EventRow[] | null>(null);
  const [participants, setParticipants] = useState<EventBeaconRow[]>([]);
  const [owners, setOwners] = useState<Map<string, Profile>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const isAdmin = profile.role === 'admin';

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const evs = await listEvents();
        const [parts, profs] = await Promise.all([
          listEventBeacons(evs.map((e) => e.id)),
          isAdmin ? listProfiles() : Promise.resolve([] as Profile[]),
        ]);
        if (cancelled) return;
        setEvents(evs);
        setParticipants(parts);
        setOwners(new Map(profs.map((p) => [p.id, p])));
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  const groups = useMemo(() => {
    const now = new Date();
    const g = { active: [] as EventRow[], upcoming: [] as EventRow[], expired: [] as EventRow[] };
    (events ?? []).forEach((e) => g[eventStatus(e, now)].push(e));
    g.upcoming.reverse(); // le plus proche d'abord
    return g;
  }, [events]);

  const namesByEvent = useMemo(() => {
    const m = new Map<string, string[]>();
    participants.forEach((p) => {
      const list = m.get(p.event_id) ?? [];
      list.push(p.display_name);
      m.set(p.event_id, list);
    });
    return m;
  }, [participants]);

  const renderEvent = (e: EventRow) => {
    const names = namesByEvent.get(e.id) ?? [];
    const owner = owners.get(e.owner_id);
    return (
      <li key={e.id}>
        <Card className="overflow-hidden p-0 transition-colors hover:border-primary/50 sm:p-0">
          <a href={`#/e/${e.id}`} className="block p-4 pb-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate font-semibold">{e.name}</div>
                <div className="mt-0.5 text-sm text-muted-foreground">
                  {formatWhen(e.starts_at)} → {formatWhen(effectiveEnd(e))}
                </div>
                {isAdmin && owner && owner.id !== profile.id && (
                  <div className="mt-0.5 text-xs text-muted-foreground">{owner.club_name || owner.email}</div>
                )}
              </div>
              <StatusPill status={eventStatus(e)} />
            </div>
            {names.length > 0 && (
              <div className="mt-2 truncate text-sm">
                {names.length} {names.length > 1 ? 'bateaux' : 'bateau'} · <span className="text-muted-foreground">{names.join(', ')}</span>
              </div>
            )}
          </a>
          <div className="flex flex-wrap items-center gap-2 border-t border-border/50 px-4 py-2.5">
            <a href={`#/e/${e.id}`} className={actionClass}>
              {eventStatus(e) === 'expired' ? 'Voir le replay' : 'Ouvrir la carte'}
            </a>
            <CopyLinkButton url={publicEventUrl(e.share_token)} />
            {eventStatus(e) === 'expired' && (
              <a href={`#/nouveau?depuis=${e.id}`} className={actionClass}>
                Relancer avec les mêmes bateaux
              </a>
            )}
          </div>
        </Card>
      </li>
    );
  };

  return (
    <>
      <Button size="lg" className="mb-6 h-14 w-full rounded-2xl text-base" onClick={() => navigate({ name: 'new' })}>
        + Nouvel entraînement
      </Button>
      <ErrorNote error={error} />
      {events === null && !error && <LoadingSpinner text="Chargement…" />}
      {events && events.length === 0 && (
        <Card>
          <p className="font-semibold">Aucun entraînement pour l’instant.</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Lance le premier : choisis les balises, donne un nom à chaque bateau, et partage le lien.
          </p>
        </Card>
      )}
      {groups.active.length > 0 && (
        <>
          <SectionTitle>En cours</SectionTitle>
          <ul className="space-y-3">{groups.active.map(renderEvent)}</ul>
        </>
      )}
      {groups.upcoming.length > 0 && (
        <>
          <SectionTitle>À venir</SectionTitle>
          <ul className="space-y-3">{groups.upcoming.map(renderEvent)}</ul>
        </>
      )}
      {groups.expired.length > 0 && (
        <>
          <SectionTitle>Terminés</SectionTitle>
          <ul className="space-y-3">{groups.expired.map(renderEvent)}</ul>
        </>
      )}
    </>
  );
}

const actionClass =
  'inline-flex h-9 items-center gap-1.5 rounded-full border border-input px-3 text-xs font-semibold text-foreground/90 transition-colors hover:border-primary/60 hover:bg-primary/10';

/** Copie le lien public (direct puis replay, sans compte) dans le presse-papiers. */
function CopyLinkButton({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt('Lien public à copier :', url);
      return;
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };
  return (
    <button
      type="button"
      onClick={copy}
      title={url}
      className={`${actionClass} ${copied ? 'border-emerald-400/60 text-emerald-300' : ''}`}
    >
      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {copied ? (
          <path d="M5 12l5 5 9-10" />
        ) : (
          <>
            <path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1" />
            <path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" />
          </>
        )}
      </svg>
      {copied ? 'Lien copié' : 'Copier le lien public'}
    </button>
  );
}
