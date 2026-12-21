/**
 * Traces au format CSV : téléchargement depuis le replay, et relecture du même
 * fichier (accueil → « Rejouer un CSV »). Colonnes lues par `parseCSV` :
 * time (ISO), boat_id, boat_name, lat, lon, et le vent s'il est connu.
 */
import Papa from 'papaparse';
import { parseCSV } from '@/domain/parsing/csv';
import { useReplayStore } from '@/state/useReplayStore';
import { downloadCSV } from './csv-download';
import type { TrackPoint } from '@/domain/types';

const COLUMNS = ['time', 'boat_id', 'boat_name', 'lat', 'lon', 'twd', 'twa', 'awa'];

/** CSV des bateaux affichés dans le replay (un fichier, toutes les traces). */
export function replayToCsv(): string {
  const { selectedSessionIds, sessions } = useReplayStore.getState();
  const rows: Record<string, string | number>[] = [];
  selectedSessionIds.forEach((id, i) => {
    const s = sessions.get(id);
    if (!s || s.points.length === 0) return;
    const name = s.boatDisplayName || s.name || `Bateau ${i + 1}`;
    // Identifiant lisible et stable dans le fichier : b1, b2…
    const boatId = `b${i + 1}`;
    for (const p of s.points) {
      const row: Record<string, string | number> = {
        time: new Date(p.t).toISOString(),
        boat_id: boatId,
        boat_name: name,
        lat: p.lat,
        lon: p.lon,
      };
      if (typeof p.twd === 'number') row.twd = p.twd;
      if (typeof p.twa === 'number') row.twa = p.twa;
      if (typeof p.awa === 'number') row.awa = p.awa;
      rows.push(row);
    }
  });
  if (rows.length === 0) throw new Error('Aucune position à télécharger.');
  rows.sort((a, b) => String(a.time).localeCompare(String(b.time)));
  // Colonnes de vent seulement si une trace en a.
  const columns = COLUMNS.filter((c) => c.length > 3 || rows.some((r) => c in r));
  return Papa.unparse(rows, { header: true, columns });
}

export function downloadReplayCsv(title: string, startsAt: string | null) {
  try {
    const day = (startsAt ? new Date(startsAt) : new Date()).toISOString().slice(0, 10);
    const slug =
      title
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/gi, '-')
        .replace(/^-|-$/g, '')
        .toLowerCase() || 'entrainement';
    downloadCSV(replayToCsv(), `${day}_${slug}.csv`);
  } catch (e) {
    window.alert(e instanceof Error ? e.message : String(e));
  }
}

export type CsvBoat = { id: string; name: string; points: TrackPoint[] };

/** Lit un CSV de traces ; erreur claire s'il n'y a rien d'exploitable. */
export async function parseReplayCsv(content: string): Promise<{ boats: CsvBoat[]; tMin: number; tMax: number }> {
  const dataset = await parseCSV(content);
  const boats = dataset.boats
    .filter((b) => b.points.length > 0)
    .map((b) => ({ id: b.id, name: b.name || b.id, points: b.points }));
  if (boats.length === 0) {
    throw new Error('Aucune position lisible. Il faut au moins les colonnes time, boat_id, lat et lon.');
  }
  return { boats, tMin: dataset.tMin, tMax: dataset.tMax };
}

/** Met des traces lues dans le store du replay (remplace ce qui y était). */
export function showCsvBoats(boats: CsvBoat[]) {
  const store = useReplayStore.getState();
  store.reset();
  const ids = boats.map((b, i) => `csv_${i}_${b.id}`);
  store.addSessions(
    boats.map((b, i) => ({
      sessionId: ids[i],
      name: b.name,
      tMin: b.points[0].t,
      tMax: b.points[b.points.length - 1].t,
      boatDisplayName: b.name,
    }))
  );
  store.updateMultipleSessionPoints(boats.map((b, i) => ({ sessionId: ids[i], points: b.points })));
  ids.forEach((id) => store.updateSessionTimeRange(id));
  store.setSelectedSessions(ids);
}
