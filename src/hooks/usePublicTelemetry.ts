import { useEffect, useRef, useState } from 'react';
import { useReplayStore } from '@/state/useReplayStore';
import { getPublicEventPoints, getPublicImportedPoints } from '@/balises/api';
import { recomputeSOGAndCOG, dedupeConsecutivePositions } from '@/domain/tracks';
import type { TrackPoint } from '@/domain/types';

/** Rafraîchissement du direct : les balises envoient au mieux toutes les 30 s environ. */
const LIVE_REFRESH_MS = 20_000;
/** Recouvrement à la relecture, pour ne pas perdre un point arrivé en retard. */
const LIVE_OVERLAP_MS = 5 * 60_000;

interface UsePublicTelemetryResult {
  loading: boolean;
  error: Error | null;
  /** Vrai tant que l'entraînement est en cours : les points sont relus régulièrement. */
  live: boolean;
  lastUpdate: number | null;
}

function prepare(points: TrackPoint[]): TrackPoint[] {
  const sorted = [...points].sort((a, b) => a.t - b.t);
  const deduped = dedupeConsecutivePositions(sorted);
  recomputeSOGAndCOG(deduped);
  return deduped;
}

function recomputeGlobalRange() {
  const store = useReplayStore.getState();
  let tMin = Infinity;
  let tMax = -Infinity;
  store.selectedSessionIds.forEach((id) => {
    const s = store.sessions.get(id);
    if (s && s.points.length > 0) {
      tMin = Math.min(tMin, s.tMin);
      tMax = Math.max(tMax, s.tMax);
    }
  });
  if (tMin !== Infinity) useReplayStore.setState({ globalTMin: tMin, globalTMax: tMax });
}

/**
 * Charge les points de toutes les balises de l'entraînement (lus chez Soluweb)
 * et des traces importées, puis relit le direct tant que l'entraînement dure.
 */
export function usePublicTelemetry(token: string, eventEndsAt: string | null): UsePublicTelemetryResult {
  const selectedSessionIds = useReplayStore((state) => state.selectedSessionIds);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [lastUpdate, setLastUpdate] = useState<number | null>(null);
  const loadedRef = useRef(false);
  const endMs = eventEndsAt ? new Date(eventEndsAt).getTime() : null;
  const [live, setLive] = useState(false);

  useEffect(() => {
    loadedRef.current = false;
  }, [token]);

  // Premier chargement complet.
  useEffect(() => {
    if (selectedSessionIds.length === 0 || loadedRef.current) return;
    loadedRef.current = true;
    let cancelled = false;
    setLoading(true);
    setError(null);

    const run = async () => {
      try {
        const [beaconPoints, trackPoints] = await Promise.all([
          getPublicEventPoints(token),
          getPublicImportedPoints(token),
        ]);
        if (cancelled) return;
        const store = useReplayStore.getState();
        const updates: Array<{ sessionId: string; points: TrackPoint[] }> = [];
        for (const id of store.selectedSessionIds) {
          const pts = beaconPoints.get(id) ?? trackPoints.get(id) ?? [];
          updates.push({ sessionId: id, points: prepare(pts) });
        }
        store.updateMultipleSessionPoints(updates);
        updates.forEach((u) => store.updateSessionTimeRange(u.sessionId));
        recomputeGlobalRange();
        setLastUpdate(Date.now());
        setLive(endMs !== null && Date.now() < endMs);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err : new Error('Impossible de charger les positions'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void run();
    return () => {
      cancelled = true;
      loadedRef.current = false;
    };
  }, [token, selectedSessionIds, endMs]);

  // Direct : relit les derniers points et les fusionne.
  useEffect(() => {
    if (!live) return;
    let busy = false;
    const tick = async () => {
      if (busy || document.hidden) return;
      if (endMs !== null && Date.now() > endMs + 60_000) {
        setLive(false);
        return;
      }
      busy = true;
      try {
        const store = useReplayStore.getState();
        let latest = 0;
        store.selectedSessionIds.forEach((id) => {
          const s = store.sessions.get(id);
          if (s && s.points.length > 0) latest = Math.max(latest, s.points[s.points.length - 1].t);
        });
        const since = latest > 0 ? new Date(latest - LIVE_OVERLAP_MS) : undefined;
        const fresh = await getPublicEventPoints(token, since);
        const current = useReplayStore.getState();
        const updates: Array<{ sessionId: string; points: TrackPoint[] }> = [];
        fresh.forEach((pts, id) => {
          const s = current.sessions.get(id);
          if (!s) return;
          const seen = new Set(s.points.map((p) => p.t));
          const added = pts.filter((p) => !seen.has(p.t));
          if (added.length === 0) return;
          updates.push({ sessionId: id, points: prepare([...s.points, ...added]) });
        });
        if (updates.length > 0) {
          current.updateMultipleSessionPoints(updates);
          updates.forEach((u) => current.updateSessionTimeRange(u.sessionId));
          recomputeGlobalRange();
        }
        setLastUpdate(Date.now());
      } catch {
        // Le direct réessaiera au prochain tour ; l'écran garde les points déjà là.
      } finally {
        busy = false;
      }
    };
    const id = window.setInterval(() => void tick(), LIVE_REFRESH_MS);
    return () => window.clearInterval(id);
  }, [live, token, endMs]);

  return { loading, error, live, lastUpdate };
}
