import { useMemo, useState, useEffect } from 'react';
import { useReplayStore } from '@/state/useReplayStore';
import type { TrackPoint } from '@/domain/types';
import { downloadReplayCsv } from '@/lib/replay-csv';
import { Button } from '@/components/ui/button';
import { calculateAverageSOGAndCOG } from '@/domain/tracks';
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

// Helper to find the last point at or before currentTime with valid SOG
function findLastPointWithSOG(points: TrackPoint[], currentTime: number): TrackPoint | null {
  if (points.length === 0) return null;
  
  // Find the last point where t <= currentTime AND has valid SOG
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i].t <= currentTime && points[i].sog !== undefined && points[i].sog !== null) {
      return points[i];
    }
  }
  
  // If no point with SOG found, return null
  return null;
}

type SortMode = 'speed' | 'avgSpeed' | 'selection';

interface BoatListPanelProps {
  /** Nom et début de l'entraînement, pour le fichier CSV téléchargé. */
  exportTitle?: string;
  exportStartsAt?: string | null;
  sortMode?: SortMode;
  currentTime: number;
  onCenterBoat?: (sessionId: string) => void;
  onClose?: () => void;
}

export function BoatListPanel({ sortMode: propSortMode, currentTime, onCenterBoat, onClose, exportTitle = 'entrainement', exportStartsAt = null }: BoatListPanelProps) {
  const sessions = useReplayStore((state) => state.sessions);
  const selectedSessionIds = useReplayStore((state) => state.selectedSessionIds);
  const hiddenSessionIds = useReplayStore((state) => state.hiddenSessionIds);
  const toggleHiddenSession = useReplayStore((state) => state.toggleHiddenSession);
  const focusSessionId = useReplayStore((state) => state.focusSessionId);
  const setFocusSession = useReplayStore((state) => state.setFocusSession);
  const windowStartTime = useReplayStore((state) => state.windowStartTime);
  const [localSortMode, setLocalSortMode] = useState<SortMode>(propSortMode ?? 'speed');
  
  // Sync local state with prop if prop changes
  useEffect(() => {
    if (propSortMode !== undefined) {
      setLocalSortMode(propSortMode);
    }
  }, [propSortMode]);
  
  // Use local state if no prop provided, otherwise use prop
  const sortMode = propSortMode ?? localSortMode;

  // Calculate current speed and averages for each session
  const boatsWithSpeed = useMemo(() => {
    return selectedSessionIds
      .map((sessionId) => {
        const isHidden = hiddenSessionIds.has(sessionId);
        const session = sessions.get(sessionId);
        if (!session) return null;

        // Check if session is active at currentTime
        if (currentTime < session.tMin || currentTime > session.tMax) {
          return {
            sessionId,
            name: session.name,
            color: session.color,
            speed: null,
            cog: null,
            active: false,
            avgSOG: null,
            avgCOG: null,
            isHidden,
          };
        }

        // Find last point at or before currentTime with valid SOG to get speed and COG
        const lastPoint = findLastPointWithSOG(session.points, currentTime);
        const speed = lastPoint?.sog ?? null;
        const cog = lastPoint?.cog ?? null;

        // Calculate average SOG and COG over the slider window [windowStartTime, currentTime]
        let avgSOG: number | null = null;
        let avgCOG: number | null = null;
        if (windowStartTime !== null && windowStartTime < currentTime) {
          const averages = calculateAverageSOGAndCOG(
            session.points,
            windowStartTime,
            currentTime
          );
          if (averages) {
            avgSOG = averages.avgSOG;
            avgCOG = averages.avgCOG;
          }
        }

        return {
          sessionId,
          name: session.name,
          color: session.color,
          speed,
          cog,
          active: true,
          avgSOG,
          avgCOG,
          isHidden,
        };
      })
      .filter((b): b is NonNullable<typeof b> => b !== null);
  }, [selectedSessionIds, hiddenSessionIds, sessions, currentTime, windowStartTime]);

  // Sort boats
  const sortedBoats = useMemo(() => {
    if (sortMode === 'speed') {
      // Sort by instantaneous SOG (current speed)
      return [...boatsWithSpeed].sort((a, b) => {
        if (a.speed === null && b.speed === null) return 0;
        if (a.speed === null) return 1;
        if (b.speed === null) return -1;
        return b.speed - a.speed; // Descending
      });
    } else if (sortMode === 'avgSpeed') {
      // Sort by average SOG over the time window
      return [...boatsWithSpeed].sort((a, b) => {
        if (a.avgSOG === null && b.avgSOG === null) return 0;
        if (a.avgSOG === null) return 1;
        if (b.avgSOG === null) return -1;
        return b.avgSOG - a.avgSOG; // Descending
      });
    }
    // Selection order - maintain original order from selectedSessionIds
    return boatsWithSpeed;
  }, [boatsWithSpeed, sortMode]);


  return (
    <MapPanel
      title="Classement"
      onClose={onClose}
      aside={
        <>
          <span className="text-xs text-muted-foreground">
            {sortedBoats.length} bateau{sortedBoats.length > 1 ? 'x' : ''}
          </span>
          {selectedSessionIds.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => downloadReplayCsv(exportTitle, exportStartsAt)}
              className="h-8 px-2.5 text-xs"
              title="Télécharger les traces (CSV)"
              aria-label="Télécharger les traces en CSV"
            >
              CSV
            </Button>
          )}
        </>
      }
    >

          {/* Sort buttons */}
          <div className="flex gap-1 mb-2 flex-shrink-0 sm:mb-3">
        <Button
          variant={sortMode === 'avgSpeed' ? 'default' : 'outline'}
          size="sm"
          onClick={() => setLocalSortMode('avgSpeed')}
          className="flex-1 px-1 text-xs h-9 sm:h-7"
          title="Trier par vitesse moyenne"
        >
          Selon SOG moy.
        </Button>
        <Button
          variant={sortMode === 'speed' ? 'default' : 'outline'}
          size="sm"
          onClick={() => setLocalSortMode('speed')}
          className="flex-1 px-1 text-xs h-9 sm:h-7"
          title="Trier par vitesse instantanée"
        >
          Selon SOG inst.
        </Button>
        <Button
          variant={sortMode === 'selection' ? 'default' : 'outline'}
          size="sm"
          onClick={() => setLocalSortMode('selection')}
          className="flex-1 px-1 text-xs h-9 sm:h-7"
          title="Ordre de la liste des bateaux"
        >
          Ordre
        </Button>
      </div>

          {/* Table container with scroll */}
          <div className="overflow-auto flex-1 min-h-0 -mx-1 px-1">
        {sortedBoats.length === 0 ? (
          <div className="text-center text-muted-foreground py-4 text-sm">
            Aucun bateau sélectionné
          </div>
        ) : (
          <table className="w-full text-xs sm:text-sm">
            <thead className="sticky top-0 bg-card border-b">
              <tr>
                <th className="p-2 w-6"></th>
                <th className="text-left px-1.5 py-2 sm:p-2 font-semibold text-xs">Nom</th>
                <th className="text-right px-1.5 py-2 sm:p-2 font-semibold text-xs leading-tight">SOG inst</th>
                <th className="text-right px-1.5 py-2 sm:p-2 font-semibold text-xs leading-tight">COG inst</th>
                <th className="text-right px-1.5 py-2 sm:p-2 font-semibold text-xs leading-tight">SOG moy</th>
                <th className="text-right px-1.5 py-2 sm:p-2 font-semibold text-xs leading-tight">COG moy</th>
              </tr>
            </thead>
            <tbody>
              {sortedBoats.map((boat, index) => {
                const isFocused = focusSessionId === boat.sessionId;
                return (
                  <tr
                    key={boat.sessionId}
                    onClick={() => {
                      // Toggle: si déjà focusé, dé-focuser, sinon focuser
                      setFocusSession(isFocused ? null : boat.sessionId);
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      // Center map on boat position at current time
                      if (onCenterBoat) {
                        onCenterBoat(boat.sessionId);
                      }
                    }}
                    className={`cursor-pointer transition-colors ${
                      index % 2 === 0 ? 'bg-background' : 'bg-muted/30'
                    } ${
                      !boat.active || boat.isHidden ? 'opacity-50' : ''
                    } ${
                      isFocused
                        ? 'ring-2 ring-primary bg-accent/50 hover:bg-accent/70'
                        : 'hover:bg-accent/30'
                    }`}
                  >
                    {/* Bouton masquer/afficher */}
                    <td className="p-1 w-6">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleHiddenSession(boat.sessionId);
                        }}
                        title={boat.isHidden ? 'Afficher la trace' : 'Masquer la trace'}
                        aria-label={boat.isHidden ? 'Afficher la trace' : 'Masquer la trace'}
                        className={`grid place-items-center h-8 w-8 sm:h-5 sm:w-5 rounded border transition-colors ${
                          boat.isHidden
                            ? 'bg-muted/50 border-border hover:bg-muted text-muted-foreground'
                            : 'bg-background/40 border-border hover:bg-accent/30'
                        }`}
                      >
                        <EyeIcon off={boat.isHidden} />
                      </button>
                    </td>
                    {/* Nom du bateau */}
                    <td className="px-1.5 py-2 sm:p-2 max-w-[8rem] sm:max-w-none">
                      <div className="flex min-w-0 items-center gap-2">
                        <div
                          className="w-3 h-3 rounded-full flex-shrink-0 border border-border"
                          style={{ backgroundColor: boat.color }}
                        />
                        <span
                          className="font-medium truncate"
                          style={{ color: boat.color }}
                        >
                          {boat.name}
                        </span>
                      </div>
                    </td>
                    {/* SOG instantanée */}
                    <td className="px-1.5 py-2 sm:p-2 text-right font-mono">
                      {boat.speed !== null ? (
                        <span>{boat.speed.toFixed(1)}</span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    {/* COG instantanée */}
                    <td className="px-1.5 py-2 sm:p-2 text-right font-mono">
                      {boat.cog !== null && boat.cog !== undefined ? (
                        <span>{boat.cog.toFixed(0)}°</span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    {/* SOG moyenne */}
                    <td className="px-1.5 py-2 sm:p-2 text-right font-mono">
                      {boat.avgSOG !== null ? (
                        <span>{boat.avgSOG.toFixed(1)}</span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    {/* COG moyenne */}
                    <td className="px-1.5 py-2 sm:p-2 text-right font-mono">
                      {boat.avgCOG !== null ? (
                        <span>{boat.avgCOG.toFixed(0)}°</span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
          </div>
    </MapPanel>
  );
}

