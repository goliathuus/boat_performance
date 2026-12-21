import { useCallback, useEffect, useRef, useState, lazy, Suspense, type ReactNode } from 'react';
import { useReplayStore } from '@/state/useReplayStore';
import { useReplayClock } from '@/hooks/useReplayClock';
import { ReplayMapWithData } from '@/components/replay/ReplayMap';
import { BoatListPanel } from '@/components/replay/BoatListPanel';
import { BoatListWidget } from '@/components/replay/BoatListWidget';
import { GateRankingWidget } from '@/components/replay/GateRankingWidget';
import { ReplayControls } from '@/components/replay/ReplayControls';
import { ToolsPanel } from '@/components/replay/ToolsPanel';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { FullscreenButton } from '@/components/replay/FullscreenButton';
import { WindBackdrop } from '@/components/ui/WindBackdrop';
import { BrandMark, BrandWordmark } from '@/components/ui/brand';
import { formatDateRange } from '@/lib/time';
import { cn } from '@/lib/utils';
import { usePublicEvent } from '@/hooks/usePublicEvent';
import { usePublicTelemetry } from '@/hooks/usePublicTelemetry';
import type { Crossing, Gate, Result } from '@/types';

// La vue 3D tire three.js, drei et un modele GLB de ~21 Mo : chargee a la demande
// pour ne pas peser sur le premier rendu de la carte.
const Replay3DView = lazy(() =>
  import('@/views/Replay3DView').then((m) => ({ default: m.Replay3DView }))
);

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
  const setWindowStartTime = useReplayStore((state) => state.setWindowStartTime);
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [openWidgets, setOpenWidgets] = useState<Set<string>>(() => new Set(['wind']));
  const toggleWind = useCallback(() => {
    setOpenWidgets((prev) => {
      const next = new Set(prev);
      if (next.has('wind')) next.delete('wind');
      else next.add('wind');
      return next;
    });
  }, []);
  const [replayViewMode, setReplayViewMode] = useState<'2d' | '3d'>('2d');
  const [gateStart, setGateStart] = useState<Gate | null>(null);
  const [gateFinish, setGateFinish] = useState<Gate | null>(null);
  const [gateDrawMode, setGateDrawMode] = useState<'none' | 'drawStart' | 'drawFinish'>('none');
  const [gateStartPartial, setGateStartPartial] = useState<{ lat: number; lon: number } | null>(null);
  const [gateFinishPartial, setGateFinishPartial] = useState<{ lat: number; lon: number } | null>(null);
  const [selectedBoatId, setSelectedBoatId] = useState<string | null>(null);
  const [rankings, setRankings] = useState<Result[]>([]);
  const [crossingsByBoat, setCrossingsByBoat] = useState<Map<string, { start?: Crossing; finish?: Crossing }>>(new Map());
  const centerOnBoatRef = useRef<((sessionId: string, currentTime: number) => void) | null>(null);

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

  const clock = useReplayClock(
    globalTMin ?? 0,
    globalTMin ?? 0,
    globalTMax ?? (globalTMin ?? 0)
  );

  const clockInitializedRef = useRef(false);
  useEffect(() => {
    if (loadingTelemetry) {
      clockInitializedRef.current = false;
      return;
    }
    if (globalTMin !== null && globalTMax !== null && !clockInitializedRef.current) {
      clock.setCurrentTime(globalTMax);
      setWindowStartTime(globalTMin, globalTMax);
      clockInitializedRef.current = true;
    }
  }, [globalTMin, globalTMax, loadingTelemetry, clock, setWindowStartTime]);

  // Direct : si l'on regardait la fin de la trace, on suit les nouveaux points.
  const prevTMaxRef = useRef<number | null>(null);
  useEffect(() => {
    const prev = prevTMaxRef.current;
    prevTMaxRef.current = globalTMax;
    if (!live || prev === null || globalTMax === null || globalTMax <= prev) return;
    if (clock.currentTime >= prev - 2000) clock.setCurrentTime(globalTMax);
  }, [globalTMax, live, clock]);

  const handleMapReady = useCallback((centerOnBoat: (sessionId: string, currentTime: number) => void) => {
    centerOnBoatRef.current = centerOnBoat;
  }, []);

  const statusExtras = (onBack || actions) && (
    <div className="flex flex-wrap items-center justify-center gap-2">
      {onBack && (
        <button type="button" onClick={onBack} className="glass h-10 rounded-full border px-4 text-sm font-semibold">
          ← Mes entraînements
        </button>
      )}
      {actions}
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
        text={`L’entraînement commence ${startsAt.toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}. Les bateaux apparaîtront ici dès le départ.`}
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
    <div className="dark bg-background text-foreground w-screen app-shell overflow-hidden flex flex-col">
      {/*
        En-tete public : meme grammaire que la barre du replay (pastilles
        vitrees sur une ligne). L'evenement remplace le bouton retour ; les
        dates disparaissent sur telephone pour laisser la carte respirer.
      */}
      <div className="absolute left-2 right-14 top-2 z-[1000] flex items-center gap-2 safe-top sm:left-16 sm:right-auto sm:top-3 sm:max-w-[calc(100%-4rem-15rem)]">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label="Mes entraînements"
            className="glass grid h-10 w-10 flex-none place-items-center rounded-full border text-lg"
          >
            ←
          </button>
        )}
        <div className="glass flex h-10 min-w-0 items-center gap-2.5 rounded-full border py-1 pl-1.5 pr-4">
          <BrandMark className="h-7 w-7 rounded-full" />
          <div className="min-w-0 leading-tight">
            <div className="truncate text-sm font-semibold">{event.title}</div>
            {event.starts_at && (
              <div className="hidden truncate text-[11px] text-muted-foreground tabular-nums sm:block">
                {formatDateRange(event.starts_at, event.ends_at ?? null)}
              </div>
            )}
          </div>
        </div>
        <div className="glass flex h-10 flex-none items-center rounded-full border p-1" role="group" aria-label="Vue">
          {(['2d', '3d'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={replayViewMode === mode}
              onClick={() => setReplayViewMode(mode)}
              className={cn(
                'h-8 rounded-full px-3.5 text-sm font-semibold transition-colors',
                replayViewMode === mode ? 'bg-primary text-primary-foreground' : 'text-foreground/80 hover:text-foreground'
              )}
            >
              {mode.toUpperCase()}
            </button>
          ))}
        </div>
        {live && (
          <span className="glass flex h-10 flex-none items-center gap-2 rounded-full border px-3.5 text-sm font-semibold text-emerald-300">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
            Direct
          </span>
        )}
        <FullscreenButton className="glass h-10 w-10 flex-none rounded-full" />
        {actions}
      </div>

      <div className="flex-1 relative">
        <ToolsPanel
          activeTool={activeTool}
          onToolChange={setActiveTool}
          openWidgets={openWidgets}
          onToggleWidget={(widgetId) => {
            setOpenWidgets((prev) => {
              const next = new Set(prev);
              if (widgetId === 'boatList' || widgetId === 'gateRanking') {
                next.delete('boatList');
                next.delete('gateRanking');
                if (!prev.has(widgetId)) {
                  next.add(widgetId);
                }
              } else if (next.has(widgetId)) {
                next.delete(widgetId);
              } else {
                next.add(widgetId);
              }
              return next;
            });
          }}
        />
        {replayViewMode === '2d' ? (
          <ReplayMapWithData
            currentTime={clock.currentTime}
            onMapReady={handleMapReady}
            activeTool={activeTool}
            isGateRankingOpen={openWidgets.has('gateRanking')}
            gateStart={gateStart}
            gateFinish={gateFinish}
            gateDrawMode={gateDrawMode}
            gateStartPartial={gateStartPartial}
            gateFinishPartial={gateFinishPartial}
            rankings={rankings}
            crossingsByBoat={crossingsByBoat}
            selectedBoatId={selectedBoatId}
            onSetGateStart={setGateStart}
            onSetGateFinish={setGateFinish}
            onSetGateDrawMode={setGateDrawMode}
            onSetGateStartPartial={setGateStartPartial}
            onSetGateFinishPartial={setGateFinishPartial}
            onSetRankings={setRankings}
            onSetCrossingsByBoat={setCrossingsByBoat}
            onSetSelectedBoatId={setSelectedBoatId}
            showWind={openWidgets.has('wind')}
            onToggleWind={toggleWind}
          />
        ) : (
          <Suspense fallback={<div className="w-full h-full flex items-center justify-center"><LoadingSpinner /></div>}>
            <Replay3DView currentTime={clock.currentTime} />
          </Suspense>
        )}
        <BoatListWidget
          currentTime={clock.currentTime}
          onCenterBoat={(sessionId) => {
            if (centerOnBoatRef.current) {
              centerOnBoatRef.current(sessionId, clock.currentTime);
            }
          }}
        />
        {openWidgets.has('boatList') && (
          <div className="absolute inset-y-0 right-0 z-[1000] max-w-full">
            <BoatListPanel
              currentTime={clock.currentTime}
              onCenterBoat={(sessionId) => {
                if (centerOnBoatRef.current) {
                  centerOnBoatRef.current(sessionId, clock.currentTime);
                }
              }}
            />
          </div>
        )}
        {openWidgets.has('gateRanking') && (
          <div className="absolute inset-y-0 right-0 z-[1000] max-w-full">
            <GateRankingWidget
              gateStart={gateStart}
              gateFinish={gateFinish}
              gateDrawMode={gateDrawMode}
              gateStartPartial={gateStartPartial}
              gateFinishPartial={gateFinishPartial}
              rankings={rankings}
              crossingsByBoat={crossingsByBoat}
              selectedBoatId={selectedBoatId}
              onSetGateStart={setGateStart}
              onSetGateFinish={setGateFinish}
              onSetGateDrawMode={setGateDrawMode}
              onSetGateStartPartial={setGateStartPartial}
              onSetGateFinishPartial={setGateFinishPartial}
              onSetRankings={setRankings}
              onSetCrossingsByBoat={setCrossingsByBoat}
              onSetSelectedBoatId={setSelectedBoatId}
            />
          </div>
        )}
      </div>

      <ReplayControls currentTime={clock.currentTime} setCurrentTime={clock.setCurrentTime} />
    </div>
  );
}

/** Ecran d'attente ou d'erreur de la page publique, au style des pages hors carte. */
function PublicStatus({ title, text, children }: { title?: string; text?: string; children?: ReactNode }) {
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
