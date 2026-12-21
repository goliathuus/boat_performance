import { useEffect, useState } from 'react';
import { getPublicEvent } from '@/balises/api';

/** Forme attendue par la page de replay (inchangée depuis l'ancien produit). */
export interface PublicEventMeta {
  id: string;
  title: string;
  starts_at: string | null;
  ends_at: string | null;
}

/** Une « session » = une balise de l'entraînement, ou une trace importée. */
export interface PublicEventSession {
  id: string;
  name: string;
  started_at: string;
  ended_at: string | null;
  boat_display_name: string | null;
  kind: 'beacon' | 'track';
}

interface UsePublicEventResult {
  event: PublicEventMeta | null;
  sessions: PublicEventSession[];
  loading: boolean;
  error: Error | null;
}

export function usePublicEvent(token: string): UsePublicEventResult {
  const [event, setEvent] = useState<PublicEventMeta | null>(null);
  const [sessions, setSessions] = useState<PublicEventSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const data = await getPublicEvent(token);
        if (cancelled) return;
        if (!data) {
          setEvent(null);
          setSessions([]);
          return;
        }
        setEvent({ id: data.id, title: data.name, starts_at: data.starts_at, ends_at: data.ends_at });
        setSessions([
          ...data.beacons.map((b) => ({
            id: b.id,
            name: b.display_name,
            started_at: data.starts_at,
            ended_at: data.ends_at,
            boat_display_name: b.display_name,
            kind: 'beacon' as const,
          })),
          ...data.tracks.map((t) => ({
            id: t.id,
            name: t.display_name,
            started_at: data.starts_at,
            ended_at: data.ends_at,
            boat_display_name: t.display_name,
            kind: 'track' as const,
          })),
        ]);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err : new Error('Impossible de charger l’entraînement'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [token]);

  return { event, sessions, loading, error };
}
