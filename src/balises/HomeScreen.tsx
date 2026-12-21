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
import { CsvReplayButton } from './CsvReplay';

export function HomeScreen({ profile }: { profile: Profile }) {
  const [events, setEvents] = useState<EventRow[] | null>(null);
  const [participants, setParticipants] = useState<EventBeaconRow[]>([]);
  const [owners, setOwners] = useState<Map<string, Profile>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [csvError, setCsvError] = useState<string | null>(null);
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
        {/* Téléphone : le texte sur toute la largeur, les actions dessous ; ordinateur : sur une ligne. */}
        <Card className="flex flex-col p-0 transition-colors hover:border-primary/50 sm:flex-row sm:items-center sm:gap-3 sm:p-0">
          <a href={`#/e/${e.id}`} className="block min-w-0 flex-1 px-4 pb-2 pt-3.5 sm:py-3.5 sm:pr-0">
            <div className="flex items-center gap-2">
              <span
                title={eventStatus(e) === 'active' ? 'En cours' : eventStatus(e) === 'upcoming' ? 'À venir' : 'Terminé'}
                className={`h-2 w-2 flex-none rounded-full sm:hidden ${eventStatus(e) === 'active' ? 'bg-emerald-400' : eventStatus(e) === 'upcoming' ? 'bg-sky-400' : 'bg-foreground/30'}`}
              />
              <span className="truncate font-semibold">{e.name}</span>
              <span className="hidden flex-none sm:inline-flex">
                <StatusPill status={eventStatus(e)} />
              </span>
            </div>
            <div className="mt-0.5 text-sm text-muted-foreground sm:truncate">
              {formatWhen(e.starts_at)} → {formatWhen(effectiveEnd(e))}
              {isAdmin && owner && owner.id !== profile.id && <> · {owner.club_name || owner.email}</>}
            </div>
            {names.length > 0 && (
              <div className="mt-0.5 truncate text-sm">
                {names.length} {names.length > 1 ? 'bateaux' : 'bateau'} · <span className="text-muted-foreground">{names.join(', ')}</span>
              </div>
            )}
          </a>
          <div className="flex flex-none items-center gap-1.5 px-3 pb-3 sm:pb-0 sm:pl-0 [&>*]:flex-1 sm:[&>*]:flex-none">
            {eventStatus(e) === 'active' ? (
              // Même bouton que le replay, version direct : lecture + point vert qui pulse.
              <a
                href={`#/e/${e.id}`}
                className={`${actionClass} relative border-emerald-400/60 text-emerald-300 hover:border-emerald-300 hover:bg-emerald-400/10`}
                title="Voir le direct"
              >
                <Icon d={ICON_PLAY} />
                <span className="absolute -right-0.5 -top-0.5 flex h-2.5 w-2.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
                </span>
                <span className="sm:hidden md:inline">Direct</span>
              </a>
            ) : (
              <a href={`#/e/${e.id}`} className={actionClass} title={eventStatus(e) === 'expired' ? 'Voir le replay' : 'Ouvrir la carte'}>
                <Icon d={eventStatus(e) === 'expired' ? ICON_PLAY : ICON_MAP} />
                <span className="sm:hidden md:inline">{eventStatus(e) === 'expired' ? 'Replay' : 'Carte'}</span>
              </a>
            )}
            <CopyLinkButton url={publicEventUrl(e.share_token)} />
            {eventStatus(e) === 'expired' ? (
              <a href={`#/nouveau?depuis=${e.id}`} className={actionClass} title="Relancer avec les mêmes bateaux">
                <Icon d={ICON_REPLAY} />
                <span className="sm:hidden md:inline">Relancer</span>
              </a>
            ) : (
              <a href={`#/e/${e.id}?gerer`} className={actionClass} title="Modifier l’entraînement">
                <Icon d={ICON_EDIT} />
                <span className="sm:hidden md:inline">Modifier</span>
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
      <CsvReplayButton onError={setCsvError} />
      <ErrorNote error={csvError} />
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
  'inline-flex h-10 min-w-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-input px-2.5 text-xs font-semibold text-foreground/90 transition-colors hover:border-primary/60 hover:bg-primary/10';

const ICON_MAP = ['M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z', 'M9 4v14', 'M15 6v14'];
const ICON_PLAY = ['M7 5v14l11-7z'];
const ICON_REPLAY = ['M3 12a9 9 0 1 0 3-6.7', 'M3 4v5h5'];
const ICON_EDIT = ['M4 20h4L19 9l-4-4L4 16v4z', 'M13.5 6.5l4 4'];
const ICON_LINK = ['M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1', 'M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1'];
const ICON_CHECK = ['M5 12l5 5 9-10'];

function Icon({ d }: { d: string[] }) {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 flex-none" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {d.map((x) => (
        <path key={x} d={x} />
      ))}
    </svg>
  );
}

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
      title={copied ? 'Lien copié' : 'Copier le lien public'}
      aria-label="Copier le lien public"
      className={`${actionClass} ${copied ? 'border-emerald-400/60 text-emerald-300' : ''}`}
    >
      <Icon d={copied ? ICON_CHECK : ICON_LINK} />
      <span className="sm:hidden">{copied ? 'Copié' : 'Lien'}</span>
      <span className="hidden md:inline">{copied ? 'Copié' : 'Lien public'}</span>
    </button>
  );
}
