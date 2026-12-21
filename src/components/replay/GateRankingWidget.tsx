import { useReplayStore } from '@/state/useReplayStore';
import type { Gate, Result, Crossing } from '@/types';
import { formatTime } from '@/lib/time';
import { MapPanel } from './MapPanel';

const EyeIcon = ({ off }: { off: boolean }) => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor"
       strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {off ? (
      <>
        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
        <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
        <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
        <line x1="1" y1="1" x2="23" y2="23" />
      </>
    ) : (
      <>
        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
        <circle cx="12" cy="12" r="3" />
      </>
    )}
  </svg>
);

interface GateRankingWidgetProps {
  gateStart: Gate | null;
  gateFinish: Gate | null;
  gateDrawMode: 'none' | 'drawStart' | 'drawFinish';
  gateStartPartial: { lat: number; lon: number } | null;
  gateFinishPartial: { lat: number; lon: number } | null;
  rankings: Result[];
  crossingsByBoat: Map<string, { start?: Crossing; finish?: Crossing }>;
  selectedBoatId: string | null;
  onSetGateStart: (gate: Gate | null) => void;
  onSetGateFinish: (gate: Gate | null) => void;
  onSetGateDrawMode: (mode: 'none' | 'drawStart' | 'drawFinish') => void;
  onSetGateStartPartial: (point: { lat: number; lon: number } | null) => void;
  onSetGateFinishPartial: (point: { lat: number; lon: number } | null) => void;
  onSetRankings: (rankings: Result[]) => void;
  onSetCrossingsByBoat: (crossings: Map<string, { start?: Crossing; finish?: Crossing }>) => void;
  onSetSelectedBoatId: (boatId: string | null) => void;
  onClose?: () => void;
}

export function GateRankingWidget({
  gateStart,
  gateFinish,
  gateDrawMode,
  gateStartPartial: _gateStartPartial,
  gateFinishPartial: _gateFinishPartial,
  rankings,
  crossingsByBoat: _crossingsByBoat,
  selectedBoatId,
  onSetGateStart,
  onSetGateFinish,
  onSetGateDrawMode,
  onSetGateStartPartial,
  onSetGateFinishPartial,
  onSetRankings,
  onSetCrossingsByBoat,
  onSetSelectedBoatId,
  onClose,
}: GateRankingWidgetProps) {
  const sessions = useReplayStore((state) => state.sessions);
  const hiddenSessionIds = useReplayStore((state) => state.hiddenSessionIds);
  const toggleHiddenSession = useReplayStore((state) => state.toggleHiddenSession);

  const handleReset = () => {
    onSetGateStart(null);
    onSetGateFinish(null);
    onSetGateStartPartial(null);
    onSetGateFinishPartial(null);
    onSetGateDrawMode('none');
    onSetRankings([]);
    onSetCrossingsByBoat(new Map());
    onSetSelectedBoatId(null);
  };

  return (
    <MapPanel
      title="Classement aux portes"
      onClose={onClose}
      aside={
        (gateStart || gateFinish) && (
          <button
            type="button"
            onClick={handleReset}
            className="h-8 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
          >
            Effacer
          </button>
        )
      }
    >
        {/* Téléphone : les deux boutons côte à côte, la carte garde la place. */}
        <div className="grid grid-cols-2 gap-2 mb-2 flex-shrink-0 sm:mb-4 sm:grid-cols-1">
          <button
            onClick={() => {
              if (gateDrawMode === 'drawStart') {
                onSetGateDrawMode('none');
                onSetGateStartPartial(null);
              } else {
                onSetGateDrawMode('drawStart');
                onSetGateFinishPartial(null);
                if (gateDrawMode === 'drawFinish') onSetGateDrawMode('drawStart');
              }
            }}
            className={`min-h-10 text-xs px-3 py-2 rounded-lg transition-colors ${
              gateDrawMode === 'drawStart'
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted hover:bg-accent'
            }`}
          >
            {gateStart ? '✓ Ligne départ' : 'Tracer départ'}
          </button>
          <button
            onClick={() => {
              if (gateDrawMode === 'drawFinish') {
                onSetGateDrawMode('none');
                onSetGateFinishPartial(null);
              } else {
                onSetGateDrawMode('drawFinish');
                onSetGateStartPartial(null);
                if (gateDrawMode === 'drawStart') onSetGateDrawMode('drawFinish');
              }
            }}
            className={`min-h-10 text-xs px-3 py-2 rounded-lg transition-colors ${
              gateDrawMode === 'drawFinish'
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted hover:bg-accent'
            }`}
          >
            {gateFinish ? '✓ Ligne arrivée' : 'Tracer arrivée'}
          </button>
          {gateDrawMode !== 'none' && (
            <div className="col-span-2 text-xs text-muted-foreground px-1 sm:col-span-1">
              Touche ou clique 2 points sur la carte
            </div>
          )}
        </div>

        {/* Ranking Table Section */}
        {gateStart && gateFinish && rankings.length > 0 && (
          <div className="overflow-auto flex-1 min-h-0">
            <table className="w-full text-xs sm:text-sm">
              <thead className="sticky top-0 bg-background border-b">
                <tr>
                  <th className="text-left px-1.5 py-2 sm:p-2 font-semibold text-xs">#</th>
                  <th className="p-2 w-6"></th>
                  <th className="text-left px-1.5 py-2 sm:p-2 font-semibold text-xs">Bateau</th>
                  <th className="text-right px-1.5 py-2 sm:p-2 font-semibold text-xs">Temps</th>
                  <th className="text-right px-1.5 py-2 sm:p-2 font-semibold text-xs leading-tight">Vit. moy<span className="block font-normal text-muted-foreground">nds</span></th>
                  <th className="hidden sm:table-cell text-right p-2 font-semibold text-xs">COG moy</th>
                  <th className="text-right px-1.5 py-2 sm:p-2 font-semibold text-xs leading-tight">Dist.<span className="block font-normal text-muted-foreground">NM</span></th>
                  <th className="hidden sm:table-cell text-right p-2 font-semibold text-xs">Départ</th>
                  <th className="hidden sm:table-cell text-right p-2 font-semibold text-xs">Arrivée</th>
                  <th className="text-right px-1.5 py-2 sm:p-2 font-semibold text-xs">Écart</th>
                </tr>
              </thead>
              <tbody>
                {rankings.map((result, index) => {
                  const isSelected = selectedBoatId === result.boatId;
                  const isHidden = hiddenSessionIds.has(result.boatId);
                  const boatColor = sessions.get(result.boatId)?.color ?? 'transparent';
                  const leaderTime = rankings[0]?.elapsedMs ?? 0;
                  const gap = result.elapsedMs - leaderTime;
                  const minutes = Math.floor(result.elapsedMs / 60000);
                  const seconds = Math.floor((result.elapsedMs % 60000) / 1000);
                  const gapMinutes = Math.floor(gap / 60000);
                  const gapSeconds = Math.floor((gap % 60000) / 1000);

                  return (
                    <tr
                      key={result.boatId}
                      onClick={() => onSetSelectedBoatId(result.boatId)}
                      className={`cursor-pointer transition-colors ${
                        index % 2 === 0 ? 'bg-background' : 'bg-muted/30'
                      } ${isHidden ? 'opacity-60' : ''} ${
                        isSelected
                          ? 'ring-2 ring-primary bg-accent/50 hover:bg-accent/70'
                          : 'hover:bg-accent/30'
                      }`}
                    >
                      <td className="px-1.5 py-2 sm:p-2 font-mono">{index + 1}</td>
                      <td className="p-1 w-6">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleHiddenSession(result.boatId);
                          }}
                          title={isHidden ? 'Afficher la trace' : 'Masquer la trace'}
                          aria-label={isHidden ? 'Afficher la trace' : 'Masquer la trace'}
                          className={`grid place-items-center h-8 w-8 sm:h-5 sm:w-5 rounded border transition-colors ${
                            isHidden
                              ? 'bg-muted/50 border-border hover:bg-muted text-muted-foreground'
                              : 'bg-background/40 border-border hover:bg-accent/30'
                          }`}
                        >
                          <EyeIcon off={isHidden} />
                        </button>
                      </td>
                      <td className="px-1.5 py-2 sm:p-2 max-w-[7rem] sm:max-w-none">
                        <div className="flex min-w-0 items-center gap-2">
                          <div
                            className="w-3 h-3 rounded-full flex-shrink-0 border border-border"
                            style={{ backgroundColor: boatColor }}
                          />
                          <span
                            className="font-medium truncate"
                            style={{ color: boatColor }}
                          >
                            {result.name}
                          </span>
                        </div>
                      </td>
                      <td className="px-1.5 py-2 sm:p-2 text-right font-mono">
                        {minutes}:{seconds.toString().padStart(2, '0')}
                      </td>
                      <td className="px-1.5 py-2 sm:p-2 text-right font-mono text-xs">
                        {result.avgSpeed.toFixed(1)}
                      </td>
                      <td className="hidden sm:table-cell p-2 text-right font-mono text-xs">
                        {result.avgCOG !== undefined ? `${result.avgCOG.toFixed(0)}°` : '—'}
                      </td>
                      <td className="px-1.5 py-2 sm:p-2 text-right font-mono text-xs">
                        {result.distanceNm.toFixed(2)}
                      </td>
                      <td className="hidden sm:table-cell p-2 text-right font-mono text-xs">
                        {formatTime(result.tStart)}
                      </td>
                      <td className="hidden sm:table-cell p-2 text-right font-mono text-xs">
                        {formatTime(result.tFinish)}
                      </td>
                      <td className="px-1.5 py-2 sm:p-2 text-right font-mono text-xs">
                        {index === 0 ? (
                          <span className="text-muted-foreground">—</span>
                        ) : (
                          <span>
                            +{gapMinutes}:{gapSeconds.toString().padStart(2, '0')}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {gateStart && gateFinish && rankings.length === 0 && (
          <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground">
            Aucun bateau n’a franchi les deux lignes
          </div>
        )}
    </MapPanel>
  );
}

