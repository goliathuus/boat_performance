/** Rejouer un fichier CSV téléchargé (ou exporté d'ailleurs), sans rien envoyer au serveur. */
import { useEffect, useRef, useState } from 'react';
import { ReplayStage } from '@/app/ReplayStage';
import { PublicStatus } from '@/app/PublicEventPage';
import { parseReplayCsv, showCsvBoats, type CsvBoat } from '@/lib/replay-csv';
import { useReplayStore } from '@/state/useReplayStore';
import { navigate } from './ui';

// Le fichier est lu sur l'accueil puis affiché sur #/csv : on garde son nom ici.
let loaded: { title: string; startsAt: string; endsAt: string; boats: CsvBoat[] } | null = null;

export function CsvReplayButton({ onError }: { onError: (message: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          setBusy(true);
          onError(null);
          try {
            const { boats, tMin, tMax } = await parseReplayCsv(await file.text());
            loaded = {
              title: file.name.replace(/\.csv$/i, ''),
              startsAt: new Date(tMin).toISOString(),
              endsAt: new Date(tMax).toISOString(),
              boats,
            };
            navigate({ name: 'csv' });
          } catch (err) {
            onError(`Lecture du fichier impossible : ${err instanceof Error ? err.message : String(err)}`);
          } finally {
            setBusy(false);
          }
        }}
      />
      <button
        type="button"
        disabled={busy}
        onClick={() => input.current?.click()}
        className="glass mb-6 flex h-12 w-full items-center justify-center gap-2 rounded-2xl border text-sm font-semibold hover:bg-foreground/5 disabled:opacity-60"
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 20V9" />
          <path d="m7 14 5-5 5 5" />
          <path d="M5 4h14" />
        </svg>
        {busy ? 'Lecture du fichier…' : 'Rejouer un fichier CSV'}
      </button>
    </>
  );
}

export function CsvReplayScreen() {
  const hasData = useReplayStore((s) => s.selectedSessionIds.length > 0);
  // Traces mises dans le store à l'affichage, retirées en quittant.
  useEffect(() => {
    if (loaded) showCsvBoats(loaded.boats);
    return () => useReplayStore.getState().reset();
  }, []);

  if (!loaded || !hasData) {
    return (
      <PublicStatus title="Aucun fichier chargé" text="Choisis un fichier CSV depuis l’accueil pour le rejouer.">
        <button type="button" onClick={() => navigate({ name: 'home' })} className="glass h-10 rounded-full border px-4 text-sm font-semibold">
          ← Mes entraînements
        </button>
      </PublicStatus>
    );
  }
  return (
    <ReplayStage title={loaded.title} startsAt={loaded.startsAt} endsAt={loaded.endsAt} onBack={() => navigate({ name: 'home' })} />
  );
}
