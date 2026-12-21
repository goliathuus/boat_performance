import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useReplayStore } from '@/state/useReplayStore';
import { useReplayClock } from '@/hooks/useReplayClock';
import { ReplayMapWithData } from '@/components/replay/ReplayMap';
import { BoatListPanel } from '@/components/replay/BoatListPanel';
import { BoatListWidget } from '@/components/replay/BoatListWidget';
import { GateRankingWidget } from '@/components/replay/GateRankingWidget';
import { ReplayControls } from '@/components/replay/ReplayControls';
import { ToolsPanel } from '@/components/replay/ToolsPanel';
import { FullscreenButton } from '@/components/replay/FullscreenButton';
import { MapPanelSlot } from '@/components/replay/MapPanel';
import { BrandMark } from '@/components/ui/brand';
import { formatDateRange } from '@/lib/time';
import { downloadReplayCsv } from '@/lib/replay-csv';
import type { Crossing, Gate, Result } from '@/types';

interface ReplayStageProps {
  title: string;
  startsAt: string | null;
  endsAt: string | null;
  /** Direct : suit les nouveaux points quand on regarde la fin de la trace. */
  live?: boolean;
  onBack?: () => void;
  actions?: ReactNode;
}

/**
 * Carte de replay plein écran (en-tête, outils, timeline) sur les traces déjà
 * chargées dans le store : entraînement en ligne ou fichier CSV rejoué.
 */
export function ReplayStage({ title, startsAt, endsAt, live = false, onBack, actions }: ReplayStageProps) {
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
  const closeWidget = useCallback((widgetId: string) => {
    setOpenWidgets((prev) => {
      const next = new Set(prev);
      next.delete(widgetId);
      return next;
    });
  }, []);
  const [gateStart, setGateStart] = useState<Gate | null>(null);
  const [gateFinish, setGateFinish] = useState<Gate | null>(null);
  const [gateDrawMode, setGateDrawMode] = useState<'none' | 'drawStart' | 'drawFinish'>('none');
  const [gateStartPartial, setGateStartPartial] = useState<{ lat: number; lon: number } | null>(null);
  const [gateFinishPartial, setGateFinishPartial] = useState<{ lat: number; lon: number } | null>(null);
  const [selectedBoatId, setSelectedBoatId] = useState<string | null>(null);
  const [rankings, setRankings] = useState<Result[]>([]);
  const [crossingsByBoat, setCrossingsByBoat] = useState<Map<string, { start?: Crossing; finish?: Crossing }>>(new Map());
  const centerOnBoatRef = useRef<((sessionId: string, currentTime: number) => void) | null>(null);

  const clock = useReplayClock(
    globalTMin ?? 0,
    globalTMin ?? 0,
    globalTMax ?? (globalTMin ?? 0)
  );

  const clockInitializedRef = useRef(false);
  useEffect(() => {
    if (globalTMin !== null && globalTMax !== null && !clockInitializedRef.current) {
      clock.setCurrentTime(globalTMax);
      setWindowStartTime(globalTMin, globalTMax);
      clockInitializedRef.current = true;
    }
  }, [globalTMin, globalTMax, clock, setWindowStartTime]);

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

  return (
    <div className="dark bg-background text-foreground w-screen app-shell overflow-hidden flex flex-col">
      {/*
        En-tete public : meme grammaire que la barre du replay (pastilles
        vitrees sur une ligne). L'evenement remplace le bouton retour ; les
        dates disparaissent sur telephone pour laisser la carte respirer.
      */}
      {/* Téléphone : toute la largeur ; la pastille des bateaux est en dessous, à droite. */}
      <div className="absolute left-2 right-2 top-2 z-[1000] flex items-center gap-2 safe-top sm:left-16 sm:right-auto sm:top-3 sm:max-w-[calc(100%-4rem-15rem)]">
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
        {/* Téléphone : le titre prend toute la place libre, sans logo. */}
        <div className="glass flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-full border py-1 pl-4 pr-4 sm:flex-none sm:pl-1.5">
          <BrandMark className="hidden h-7 w-7 flex-none rounded-full sm:block" />
          <div className="min-w-0 leading-tight">
            <div className="truncate text-sm font-semibold" title={title}>
              {title}
            </div>
            {startsAt && (
              <div className="hidden truncate text-[11px] text-muted-foreground tabular-nums sm:block">
                {formatDateRange(startsAt, endsAt ?? null)}
              </div>
            )}
          </div>
        </div>
        {live && (
          <span
            title="En direct"
            className="glass flex h-10 flex-none items-center gap-2 rounded-full border px-3.5 text-sm font-semibold text-emerald-300"
          >
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
            {/* Téléphone : le point seul. */}
            <span className="hidden sm:inline">Direct</span>
          </span>
        )}
        {/* Téléphone : ni téléchargement ni plein écran, le titre manquait de place. */}
        <DownloadCsvButton title={title} startsAt={startsAt} className="hidden sm:grid" />
        <FullscreenButton className="glass hidden h-10 w-10 flex-none rounded-full sm:inline-flex" />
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
        <BoatListWidget
          currentTime={clock.currentTime}
          onCenterBoat={(sessionId) => {
            if (centerOnBoatRef.current) {
              centerOnBoatRef.current(sessionId, clock.currentTime);
            }
          }}
        />
        {openWidgets.has('boatList') && (
          <MapPanelSlot>
            <BoatListPanel
              onClose={() => closeWidget('boatList')}
              exportTitle={title}
              exportStartsAt={startsAt}
              currentTime={clock.currentTime}
              onCenterBoat={(sessionId) => {
                if (centerOnBoatRef.current) {
                  centerOnBoatRef.current(sessionId, clock.currentTime);
                }
              }}
            />
          </MapPanelSlot>
        )}
        {openWidgets.has('gateRanking') && (
          <MapPanelSlot>
            <GateRankingWidget
              onClose={() => closeWidget('gateRanking')}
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
          </MapPanelSlot>
        )}
      </div>

      <ReplayControls currentTime={clock.currentTime} setCurrentTime={clock.setCurrentTime} />
    </div>
  );
}

/** Télécharge les traces affichées, au format que l'import CSV relit. */
function DownloadCsvButton({ title, startsAt, className = '' }: { title: string; startsAt: string | null; className?: string }) {
  return (
    <button
      type="button"
      onClick={() => downloadReplayCsv(title, startsAt)}
      title="Télécharger les traces (CSV)"
      aria-label="Télécharger les traces en CSV"
      className={`glass h-10 w-10 flex-none place-items-center rounded-full border ${className}`}
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M12 4v11" />
        <path d="m7 10 5 5 5-5" />
        <path d="M5 20h14" />
      </svg>
    </button>
  );
}
