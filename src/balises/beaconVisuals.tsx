/** Batterie, dernier contact et disponibilité d'une balise : petits visuels partagés. */
import { useCallback, useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { getBeaconsStatus, type BeaconStatus } from './api';

const STATUS_REFRESH_MS = 60_000;
/** Au-delà, la balise est considérée hors ligne (en veille, elle se signale au moins toutes les 30 min). */
const ONLINE_MS = 45 * 60_000;

/** État en direct des balises, relu chaque minute tant que la page est visible. */
export function useBeaconsStatus() {
  const [status, setStatus] = useState<Map<string, BeaconStatus>>(new Map());
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await getBeaconsStatus());
      setUpdatedAt(Date.now());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, STATUS_REFRESH_MS);
    return () => window.clearInterval(id);
  }, [refresh]);

  return { status, updatedAt, error, refresh };
}

export function batteryTone(v: number | null | undefined): 'ok' | 'mid' | 'low' | 'none' {
  if (v == null) return 'none';
  if (v < 20) return 'low';
  if (v < 50) return 'mid';
  return 'ok';
}

const TONE = {
  ok: { bar: 'bg-emerald-400', text: 'text-emerald-300' },
  mid: { bar: 'bg-amber-400', text: 'text-amber-200' },
  low: { bar: 'bg-red-400', text: 'text-red-300' },
  none: { bar: 'bg-foreground/20', text: 'text-muted-foreground' },
};

/** Pile horizontale avec le pourcentage. */
export function Battery({ value, className }: { value: number | null | undefined; className?: string }) {
  const tone = TONE[batteryTone(value)];
  return (
    <span className={cn('inline-flex items-center gap-1.5', className)} title={value == null ? 'Batterie inconnue' : `Batterie ${value} %`}>
      <span className="relative h-3 w-6 rounded-[3px] border border-foreground/40 p-[1.5px]">
        <span className={cn('block h-full rounded-[1px]', tone.bar)} style={{ width: `${Math.max(0, Math.min(100, value ?? 0))}%` }} />
        <span className="absolute -right-[3px] top-1/2 h-1.5 w-[2px] -translate-y-1/2 rounded-r bg-foreground/40" />
      </span>
      <span className={cn('text-xs font-semibold tabular-nums', tone.text)}>{value == null ? '—' : `${value} %`}</span>
    </span>
  );
}

export function isOnline(s: BeaconStatus | undefined, now = Date.now()): boolean {
  return !!s?.last_contact && now - new Date(s.last_contact).getTime() < ONLINE_MS;
}

/** « à l'instant », « il y a 12 min », « il y a 3 h », « il y a 2 j ». */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'jamais';
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (s < 90) return 'à l’instant';
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  if (s < 86400 * 2) return `il y a ${Math.round(s / 3600)} h`;
  return `il y a ${Math.round(s / 86400)} j`;
}
