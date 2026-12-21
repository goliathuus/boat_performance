/**
 * Info « i » d'un mode : sa configuration Solustop lue en direct et décodée.
 * Quand la balise prend une position (GPS), et quand elle envoie au serveur (GSM).
 */
import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { getModeConfigs, type ModeConfig, type TrackingMode } from './api';
import { Sheet } from './ui';

// Bits des masques de réveil (doc api/system/config/set).
const CONDITIONS: Array<[number, string]> = [
  [2, 'entrée 1'],
  [4, 'entrée 2'],
  [8, 'entrée 3'],
  [16, 'en mouvement'],
  [32, 'capteur de lumière'],
];
const DISCONTINUOUS = 64 | 128 | 256;
const KNOWN = 1 | 2 | 4 | 8 | 16 | 32 | DISCONTINUOUS;

function conditionLabel(mask: number): string {
  if (mask === 1) return 'Au repos';
  const parts = CONDITIONS.filter(([bit]) => mask & bit).map(([, l]) => l);
  if (parts.length) {
    const s = parts.join(' ou ');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  return mask & ~KNOWN ? 'Conditions avancées' : 'Mode discontinu';
}

export function formatInterval(s: number): string {
  if (s < 60) return `${s} s`;
  if (s < 3600) return s % 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s / 60} min`;
  return s % 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : `${s / 3600} h`;
}

/**
 * Intervalle réel du réveil « calendrier » : la balise se réveille aux pas actifs
 * du calendrier (576 pas de 2,5 min par jour, ou 96 pas de 15 min par semaine).
 */
function calendarInterval(cal: ModeConfig['gps_cal'], fallback: number): number {
  const n = cal?.val?.filter((v) => v === 1).length ?? 0;
  if (!cal || n === 0) return fallback;
  const span = cal.weekly ? 7 * 86400 : 86400;
  return Math.round(span / n);
}

/** Règles distinctes d'une liste de configs (mask, interval). */
function rules(masks: Array<{ mask: number; interval: number }> | null, cal: ModeConfig['gps_cal']) {
  const seen = new Map<string, { label: string; interval: number; advanced: boolean }>();
  (masks ?? []).forEach(({ mask, interval: raw }) => {
    let interval = raw;
    if (!mask) return;
    const label = conditionLabel(mask);
    if (mask === 1) interval = calendarInterval(cal, interval);
    const key = `${label}|${interval}`;
    if (!seen.has(key)) seen.set(key, { label, interval, advanced: !!(mask & ~KNOWN) });
  });
  // Les cas actifs (intervalle court) d'abord, « au repos » à la fin.
  return [...seen.values()].sort((a, b) => a.interval - b.interval);
}

let cache: Promise<ModeConfig[]> | null = null;
function loadConfigs() {
  if (!cache) cache = getModeConfigs().catch((e) => {
    cache = null;
    throw e;
  });
  return cache;
}

function ModeInfoContent({ mode }: { mode: TrackingMode }) {
  const [configs, setConfigs] = useState<ModeConfig[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadConfigs()
      .then((c) => !cancelled && setConfigs(c))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) return <p className="text-sm text-red-300">{error}</p>;
  if (!configs) return <p className="text-sm text-muted-foreground">Lecture de la configuration chez Solustop…</p>;

  const cfg = configs.find((c) => c.mode_code === mode.code);
  if (!cfg) {
    return (
      <p className="text-sm text-muted-foreground">
        Aucune configuration Solustop n’est encore reliée à ce mode : il ne peut pas être lancé pour l’instant.
      </p>
    );
  }
  const gps = rules(cfg.gps, cfg.gps_cal);
  const gsm = rules(cfg.gsm, cfg.gsm_cal);
  const fastestSend = gsm.find((r) => r.label !== 'Au repos');

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">
        {mode.description}
        {mode.budget_hours ? ` · ${mode.budget_hours} h au maximum par entraînement.` : '.'}
      </p>

      <RuleList title="Positions GPS" verb="1 position toutes les" items={gps} />
      <RuleList title="Envoi des données au serveur" verb="envoi toutes les" items={gsm} />

      {fastestSend && (
        <p className="rounded-xl border border-primary/30 bg-primary/10 p-3 text-sm">
          En navigation, le direct a jusqu’à <b>{formatInterval(fastestSend.interval)}</b> de retard : les positions
          arrivent par paquets à chaque envoi.
        </p>
      )}
      {[...gps, ...gsm].some((r) => r.advanced) && (
        <p className="text-xs text-muted-foreground">
          « Conditions avancées » : réglages Solustop que leur documentation ne décrit pas.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Configuration Soluweb « {cfg.preset_name ?? cfg.preset_id} », lue en direct chez Solustop.
      </p>
    </div>
  );
}

function RuleList({ title, verb, items }: { title: string; verb: string; items: ReturnType<typeof rules> }) {
  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      <ul className="divide-y divide-border/50 rounded-xl border border-border/60">
        {items.map((r) => (
          <li key={`${r.label}-${r.interval}`} className="flex items-baseline justify-between gap-3 px-3 py-2.5 text-sm">
            <span className={cn(r.label === 'Au repos' && 'text-muted-foreground')}>{r.label}</span>
            <span className="text-right">
              {verb} <b className="tabular-nums">{formatInterval(r.interval)}</b>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Petit bouton « i » qui ouvre le détail du mode. */
export function ModeInfoButton({ mode, className }: { mode: TrackingMode; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={`Détail du mode ${mode.label}`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        className={cn(
          // Zone de toucher agrandie (44 px) sans grossir le rond.
          "relative grid h-6 w-6 place-items-center rounded-full border border-current/40 font-serif text-xs italic opacity-70 after:absolute after:-inset-2.5 after:content-[''] hover:opacity-100",
          className
        )}
      >
        i
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={`Mode ${mode.label}`}>
        {open && <ModeInfoContent mode={mode} />}
      </Sheet>
    </>
  );
}
