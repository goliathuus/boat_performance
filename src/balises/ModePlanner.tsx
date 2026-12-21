/**
 * Planning du suivi : une suite de créneaux (Ultra High / High / Medium / Low)
 * entre le départ et la fin de l'entraînement, avec les garde-fous
 * (Ultra High + High 6 h, Medium 24 h).
 *
 * Les créneaux sont gardés en minutes depuis le départ : changer l'heure de
 * départ décale tout le planning.
 */
import { cn } from '@/lib/utils';
import { modeBudget, type TrackingMode } from './api';
import { Card, inputClass } from './ui';
import { ModeInfoButton } from './ModeInfo';

export interface PlanSlot {
  offsetMin: number;
  mode: string;
}

export const MODE_COLORS: Record<string, string> = {
  course: 'bg-fuchsia-500',
  high: 'bg-orange-500',
  entrainement: 'bg-sky-500',
  low: 'bg-slate-500',
  veille: 'bg-indigo-400',
};

export function modeColor(code: string) {
  return MODE_COLORS[code] ?? 'bg-slate-400';
}

/** Créneaux valides pour une durée donnée : triés, dans la période, sans doublons consécutifs. */
export function normalizePlan(slots: PlanSlot[], spanMin: number): PlanSlot[] {
  const sorted = [...slots]
    .filter((s) => s.offsetMin >= 0 && s.offsetMin < spanMin)
    .sort((a, b) => a.offsetMin - b.offsetMin);
  const out: PlanSlot[] = [];
  for (const s of sorted) {
    if (out.length && out[out.length - 1].offsetMin === s.offsetMin) out[out.length - 1] = s;
    else if (!out.length || out[out.length - 1].mode !== s.mode) out.push(s);
  }
  if (out.length && out[0].offsetMin !== 0) out.unshift({ offsetMin: 0, mode: out[0].mode });
  return out;
}

export function planBudget(plan: PlanSlot[], start: Date, end: Date, modes: TrackingMode[]) {
  return modeBudget(
    plan.map((s) => ({ start: start.getTime() + s.offsetMin * 60_000, mode: s.mode })),
    end.getTime(),
    modes
  );
}

function fmtHours(h: number) {
  const hh = Math.floor(h + 1e-6);
  const mm = Math.round((h - hh) * 60);
  return mm ? `${hh} h${String(mm).padStart(2, '0')}` : `${hh} h`;
}

function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fmtTime(d: Date, withDay: boolean) {
  return d.toLocaleString('fr-FR', withDay ? { timeZone: 'Europe/Paris', weekday: 'short', hour: '2-digit', minute: '2-digit' } : { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
}

/** Barre du planning, proportionnelle à la durée. */
export function PlanBar({ plan, start, end, modes, className }: { plan: PlanSlot[]; start: Date; end: Date; modes: TrackingMode[]; className?: string }) {
  const span = (end.getTime() - start.getTime()) / 60_000;
  if (!(span > 0) || plan.length === 0) return null;
  const multiDay = start.toDateString() !== end.toDateString();
  return (
    <div className={className}>
      <div className="flex h-7 overflow-hidden rounded-lg">
        {plan.map((s, i) => {
          const to = i + 1 < plan.length ? plan[i + 1].offsetMin : span;
          const label = modes.find((m) => m.code === s.mode)?.label ?? s.mode;
          return (
            <div
              key={s.offsetMin}
              title={label}
              style={{ width: `${((to - s.offsetMin) / span) * 100}%` }}
              className={cn('grid min-w-0 place-items-center border-r border-background/60 text-[11px] font-semibold text-white last:border-r-0', modeColor(s.mode))}
            >
              <span className="truncate px-1">{label}</span>
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
        <span>{fmtTime(start, multiDay)}</span>
        <span>{fmtTime(end, multiDay)}</span>
      </div>
    </div>
  );
}

/** Jauges des garde-fous. */
export function BudgetMeters({ plan, start, end, modes }: { plan: PlanSlot[]; start: Date; end: Date; modes: TrackingMode[] }) {
  const budget = planBudget(plan, start, end, modes);
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {budget.map((b) => (
        <div key={b.group} className={cn('rounded-xl border p-3', b.over ? 'border-red-400/60 bg-red-500/10' : 'border-border/60')}>
          <div className="flex items-baseline justify-between text-sm">
            <span className="font-medium">{b.labels}</span>
            <span className={cn('tabular-nums', b.over ? 'font-semibold text-red-300' : 'text-muted-foreground')}>
              {fmtHours(b.used)} / {b.limit} h
            </span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-foreground/10">
            <div
              className={cn('h-full rounded-full', b.over ? 'bg-red-400' : 'bg-primary')}
              style={{ width: `${Math.min(100, (b.used / b.limit) * 100)}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ModePlanner({
  plan,
  onChange,
  start,
  end,
  modes,
  onDone,
}: {
  plan: PlanSlot[];
  onChange: (p: PlanSlot[]) => void;
  start: Date;
  end: Date;
  modes: TrackingMode[];
  onDone: () => void;
}) {
  const spanMin = Math.round((end.getTime() - start.getTime()) / 60_000);
  const multiDay = start.toDateString() !== end.toDateString();
  const budget = planBudget(plan, start, end, modes);
  const over = budget.filter((b) => b.over);

  const setSlot = (i: number, patch: Partial<PlanSlot>) => {
    const next = plan.map((s, j) => (j === i ? { ...s, ...patch } : s));
    onChange(normalizePlan(next, spanMin));
  };
  const remove = (i: number) => onChange(normalizePlan(plan.filter((_, j) => j !== i), spanMin));
  const add = () => {
    // Nouveau créneau au milieu du plus long, en Low.
    let best = 0;
    let bestLen = -1;
    plan.forEach((s, i) => {
      const len = (i + 1 < plan.length ? plan[i + 1].offsetMin : spanMin) - s.offsetMin;
      if (len > bestLen) {
        bestLen = len;
        best = i;
      }
    });
    const at = Math.round((plan[best].offsetMin + bestLen / 2) / 15) * 15;
    const mode = plan[best].mode === 'low' ? 'entrainement' : 'low';
    if (at <= plan[best].offsetMin || at >= spanMin) return;
    onChange(normalizePlan([...plan, { offsetMin: at, mode }], spanMin));
  };

  return (
    <div className="space-y-5">
      <Card className="space-y-4">
        <div>
          <h2 className="text-base font-semibold">Planning du suivi</h2>
          <p className="text-sm text-muted-foreground">
            Découpe l’entraînement en créneaux. Chaque changement de mode est programmé sur les balises à l’avance.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          {modes.map((m) => (
            <span key={m.code} className="flex items-center gap-1.5">
              <span className={cn('h-2.5 w-2.5 rounded-full', modeColor(m.code))} />
              {m.label}
              <ModeInfoButton mode={m} className="h-5 w-5 text-[11px]" />
            </span>
          ))}
        </div>
        <PlanBar plan={plan} start={start} end={end} modes={modes} />
        <BudgetMeters plan={plan} start={start} end={end} modes={modes} />
      </Card>

      <ol className="space-y-2">
        {plan.map((s, i) => {
          const from = new Date(start.getTime() + s.offsetMin * 60_000);
          const to = new Date(start.getTime() + (i + 1 < plan.length ? plan[i + 1].offsetMin : spanMin) * 60_000);
          return (
            <li key={`${i}-${s.offsetMin}`} className="glass space-y-3 rounded-2xl border p-3">
              <div className="flex items-center gap-3">
                <span className={cn('h-8 w-1.5 flex-none rounded-full', modeColor(s.mode))} />
                {i === 0 ? (
                  <span className="text-sm font-medium">Départ · {fmtTime(from, multiDay)}</span>
                ) : (
                  <input
                    type="datetime-local"
                    aria-label={`Début du créneau ${i + 1}`}
                    value={toLocalInput(from)}
                    min={toLocalInput(start)}
                    max={toLocalInput(end)}
                    onChange={(e) => {
                      const d = new Date(e.target.value);
                      if (!Number.isNaN(d.getTime())) setSlot(i, { offsetMin: Math.round((d.getTime() - start.getTime()) / 60_000) });
                    }}
                    className={cn(inputClass, 'h-10 w-auto flex-1')}
                  />
                )}
                <span className="ml-auto whitespace-nowrap text-xs text-muted-foreground">→ {fmtTime(to, multiDay)}</span>
                {i > 0 && (
                  <button
                    type="button"
                    onClick={() => remove(i)}
                    aria-label={`Supprimer le créneau ${i + 1}`}
                    className="grid h-9 w-9 flex-none place-items-center rounded-lg text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
                  >
                    ✕
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {modes.map((m) => (
                  <button
                    key={m.code}
                    type="button"
                    aria-pressed={s.mode === m.code}
                    onClick={() => setSlot(i, { mode: m.code })}
                    className={cn(
                      'rounded-xl border px-1 py-2 text-center transition-colors',
                      s.mode === m.code ? 'border-primary bg-primary/15' : 'border-input text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <span className="block text-sm font-semibold">{m.label}</span>
                    <span className="block text-[10px] opacity-80">{m.gps_interval_s ? (m.gps_interval_s >= 60 ? `${m.gps_interval_s / 60} min` : `${m.gps_interval_s} s`) : ''}</span>
                  </button>
                ))}
              </div>
            </li>
          );
        })}
      </ol>

      <button
        type="button"
        onClick={add}
        className="h-12 w-full rounded-2xl border border-dashed border-input text-sm font-medium text-muted-foreground hover:text-foreground"
      >
        + Ajouter un créneau
      </button>

      <p className="text-xs text-muted-foreground">
        Garde-fous par entraînement : Ultra High et High 6 h à eux deux, Medium 24 h. Low sans limite. Ultra High ne se choisit qu’ici.
        Un mode par zone n’est pas possible : la configuration des balises Solustop ne connaît pas les zones.
      </p>

      <div className="sticky bottom-0 z-10 -mx-4 bg-gradient-to-t from-background via-background/95 to-background/0 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-4 sm:-mx-6 sm:px-6">
        <button
          type="button"
          onClick={onDone}
          className="h-14 w-full rounded-2xl bg-primary text-base font-semibold text-primary-foreground disabled:opacity-50"
        >
          {over.length ? 'Retour (planning à corriger)' : 'Valider le planning'}
        </button>
      </div>
    </div>
  );
}
