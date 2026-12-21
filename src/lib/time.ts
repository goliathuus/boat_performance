/**
 * Format timestamp as ISO 8601 string (UTC)
 */
export function formatTimestampUTC(t: number): string {
  return new Date(t).toISOString();
}

/**
 * Format timestamp as local date/time string
 */
export function formatTimestampLocal(t: number): string {
  return new Date(t).toLocaleString('fr-FR', { timeZone: PARIS_TZ });
}

/** Fuseau de tous les horaires affichés (Solustop et la base parlent en UTC). */
export const PARIS_TZ = 'Europe/Paris';

const timeFmt = new Intl.DateTimeFormat('fr-FR', {
  timeZone: PARIS_TZ,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** Heure de Paris, HH:MM:SS. */
export function formatTime(t: number): string {
  return timeFmt.format(new Date(t));
}

/** Décalage de l'heure de Paris sur UTC à cet instant (ms) : +1 h l'hiver, +2 h l'été. */
export function parisOffsetMs(t: number): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: PARIS_TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(t))
      .map((x) => [x.type, x.value])
  );
  const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return wall - Math.floor(t / 1000) * 1000;
}

/**
 * Format duration in milliseconds as human-readable string
 */
export function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);

  if (hours > 0) {
    return `${hours}h ${minutes % 60}m ${seconds % 60}s`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds % 60}s`;
  }
  return `${seconds}s`;
}

/**
 * Plage de dates lisible, en heure de Paris :
 * « 9 mai 2026 · 12:45 → 19:30 », ou deux dates completes si la plage change de jour.
 */
export function formatDateRange(start: string, end: string | null): string {
  const s = new Date(start);
  const day = (d: Date) => d.toLocaleDateString('fr-FR', { timeZone: PARIS_TZ, day: 'numeric', month: 'short', year: 'numeric' });
  const time = (d: Date) => d.toLocaleTimeString('fr-FR', { timeZone: PARIS_TZ, hour: '2-digit', minute: '2-digit' });
  if (!end) return `${day(s)} · ${time(s)}`;
  const e = new Date(end);
  return day(s) === day(e) ? `${day(s)} · ${time(s)} → ${time(e)}` : `${day(s)} ${time(s)} → ${day(e)} ${time(e)}`;
}
