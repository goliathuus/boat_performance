import { useEffect, type ReactNode } from 'react';
import { useReplayStore } from '@/state/useReplayStore';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { WindBackdrop } from '@/components/ui/WindBackdrop';
import { BrandWordmark } from '@/components/ui/brand';
import { usePublicEvent } from '@/hooks/usePublicEvent';
import { usePublicTelemetry } from '@/hooks/usePublicTelemetry';
import { ReplayStage } from './ReplayStage';

interface PublicEventPageProps {
  token: string;
  /** Retour (vue entraîneur) : affiche une flèche avant le titre. */
  onBack?: () => void;
  /** Actions supplémentaires (vue entraîneur : partager, prolonger, arrêter). */
  actions?: ReactNode;
}

export function PublicEventPage({ token, onBack, actions }: PublicEventPageProps) {
  const { event, sessions: publicSessions, loading: loadingEvent, error: eventError } = usePublicEvent(token);
  const resetReplay = useReplayStore((state) => state.reset);
  const addSessions = useReplayStore((state) => state.addSessions);
  const setSelectedSessions = useReplayStore((state) => state.setSelectedSessions);
  const sessions = useReplayStore((state) => state.sessions);
  const selectedSessionIds = useReplayStore((state) => state.selectedSessionIds);
  const globalTMin = useReplayStore((state) => state.globalTMin);
  const globalTMax = useReplayStore((state) => state.globalTMax);

  useEffect(() => {
    resetReplay();
    return () => resetReplay();
  }, [resetReplay, token]);

  useEffect(() => {
    if (!event || publicSessions.length === 0) return;

    const toAdd = publicSessions.map((session) => {
      const tMin = new Date(session.started_at).getTime();
      const fallbackEnd = session.ended_at
        ? new Date(session.ended_at).getTime()
        : (event.ends_at ? new Date(event.ends_at).getTime() : tMin + 60 * 60 * 1000);
      return {
        sessionId: session.id,
        name: session.name,
        tMin,
        tMax: Math.max(tMin, fallbackEnd),
        boatDisplayName: session.boat_display_name || undefined,
      };
    });

    addSessions(toAdd);
    setSelectedSessions(toAdd.map((s) => s.sessionId));
  }, [event, publicSessions, addSessions, setSelectedSessions]);

  const { loading: loadingTelemetry, error: telemetryError, live } = usePublicTelemetry(token, event?.ends_at ?? null);


  // Écrans sans carte (à venir, en attente, aucune position) : « Gérer » sert
  // tant que l'entraînement n'est pas fini ; une fois fini, il n'y a plus rien à gérer ici.
  const ended = event?.ends_at ? new Date(event.ends_at).getTime() <= Date.now() : false;
  const statusActions = ended ? null : actions;
  const statusExtras = (onBack || statusActions) && (
    <div className="flex flex-wrap items-center justify-center gap-2">
      {onBack && (
        <button type="button" onClick={onBack} className="glass h-10 rounded-full border px-4 text-sm font-semibold">
          ← Mes entraînements
        </button>
      )}
      {statusActions}
    </div>
  );

  if (loadingEvent) {
    return (
      <PublicStatus>
        <LoadingSpinner size="lg" text="Chargement de l’événement…" />
      </PublicStatus>
    );
  }

  if (eventError || !event) {
    return (
      <PublicStatus
        title="Lien public indisponible"
        text={eventError?.message || 'Ce lien est invalide ou a été désactivé par l’organisateur.'}
      />
    );
  }

  if (telemetryError) {
    return (
      <PublicStatus title="Impossible de charger les traces" text={telemetryError.message} />
    );
  }

  const selectedCount = selectedSessionIds.length;
  const hasAnyTelemetryPoints = selectedSessionIds.some(
    (id) => (sessions.get(id)?.points.length ?? 0) > 0
  );

  const startsAt = event.starts_at ? new Date(event.starts_at) : null;
  if (startsAt && startsAt.getTime() > Date.now()) {
    return (
      <PublicStatus
        title={event.title}
        text={`L’entraînement commence ${startsAt.toLocaleString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}. Les bateaux apparaîtront ici dès le départ.`}
      >
        {statusExtras}
      </PublicStatus>
    );
  }

  if (!loadingTelemetry && selectedCount === 0) {
    return (
      <PublicStatus title={event.title} text="Aucune balise n’est rattachée à cet entraînement.">
        {statusExtras}
      </PublicStatus>
    );
  }

  if (!loadingTelemetry && selectedCount > 0 && !hasAnyTelemetryPoints) {
    return (
      <PublicStatus
        title={live ? 'En attente des premières positions' : 'Aucune position enregistrée'}
        text={
          live
            ? 'Les balises n’ont pas encore envoyé de position. Une balise peut mettre jusqu’à 30 minutes à se réveiller : la page se met à jour toute seule.'
            : 'Aucune balise n’a envoyé de position pendant cet entraînement.'
        }
      >
        {statusExtras}
      </PublicStatus>
    );
  }

  if (loadingTelemetry || globalTMin === null || globalTMax === null) {
    return (
      <PublicStatus>
        <LoadingSpinner size="lg" text="Chargement des traces…" />
      </PublicStatus>
    );
  }

  return (
    <ReplayStage
      title={event.title}
      startsAt={event.starts_at}
      endsAt={event.ends_at}
      live={live}
      onBack={onBack}
      actions={actions}
    />
  );
}

/** Ecran d'attente ou d'erreur de la page publique, au style des pages hors carte. */
export function PublicStatus({ title, text, children }: { title?: string; text?: string; children?: ReactNode }) {
  return (
    <div className="relative w-screen app-shell flex items-center justify-center px-5">
      <WindBackdrop />
      <div className="relative flex w-full max-w-md flex-col items-center gap-5 text-center">
        <BrandWordmark />
        {children}
        {title && (
          <div className="glass w-full rounded-2xl border p-6">
            <div className="text-lg font-semibold">{title}</div>
            {text && <p className="mt-1.5 text-sm text-muted-foreground">{text}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
