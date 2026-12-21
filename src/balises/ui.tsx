/** Petits éléments d'interface communs aux écrans du produit balises. */
import { useEffect, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { WindBackdrop } from '@/components/ui/WindBackdrop';
import { PageHeader } from '@/components/ui/brand';

export type Route =
  | { name: 'home' }
  | { name: 'new'; from?: string }
  | { name: 'beacons' }
  | { name: 'accounts' }
  | { name: 'csv' }
  | { name: 'event'; id: string; manage?: boolean };

export function parseRoute(hash = window.location.hash): Route {
  const [path, query] = hash.replace(/^#\/?/, '').split('?');
  const params = new URLSearchParams(query ?? '');
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 'nouveau') return { name: 'new', from: params.get('depuis') ?? undefined };
  if (parts[0] === 'balises') return { name: 'beacons' };
  if (parts[0] === 'comptes') return { name: 'accounts' };
  if (parts[0] === 'csv') return { name: 'csv' };
  if (parts[0] === 'e' && parts[1]) return { name: 'event', id: parts[1], manage: params.has('gerer') };
  return { name: 'home' };
}

export function routeHash(r: Route): string {
  switch (r.name) {
    case 'new':
      return r.from ? `#/nouveau?depuis=${r.from}` : '#/nouveau';
    case 'beacons':
      return '#/balises';
    case 'accounts':
      return '#/comptes';
    case 'csv':
      return '#/csv';
    case 'event':
      return r.manage ? `#/e/${r.id}?gerer` : `#/e/${r.id}`;
    default:
      return '#/';
  }
}

export function navigate(r: Route) {
  window.location.hash = routeHash(r);
}

/** Page hors carte : fond animé, en-tête, onglets, contenu centré. */
export function Screen({
  title,
  subtitle,
  actions,
  tabs,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  tabs?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="relative w-screen app-shell flex flex-col overflow-hidden">
      <WindBackdrop className="fixed" />
      <PageHeader title={title} subtitle={subtitle} actions={actions}>
        {tabs}
      </PageHeader>
      <main className="relative flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 py-5 pb-24 sm:px-6">{children}</div>
      </main>
    </div>
  );
}

export function Tabs({
  items,
  current,
}: {
  items: Array<{ route: Route; label: string }>;
  current: Route['name'];
}) {
  return (
    <nav className="-mb-px flex gap-1 overflow-x-auto" aria-label="Sections">
      {items.map((it) => (
        <a
          key={it.label}
          href={routeHash(it.route)}
          aria-current={current === it.route.name ? 'page' : undefined}
          className={cn(
            'whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold transition-colors',
            current === it.route.name
              ? 'border-primary text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          )}
        >
          {it.label}
        </a>
      ))}
    </nav>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('glass rounded-2xl border p-4 sm:p-5', className)}>{children}</div>;
}

export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-2 mt-6 flex items-baseline justify-between gap-3 first:mt-0">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{children}</h2>
      {aside}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

export const inputClass =
  'h-11 w-full rounded-xl border border-input bg-background/60 px-3 text-[15px] outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring';

/** Choix exclusif en pastilles (Maintenant / Plus tard, durées, modes…). */
export function Choice<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: Array<{ value: T; label: string; hint?: string }>;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'min-h-11 rounded-xl border px-3.5 py-2 text-left text-sm transition-colors',
            value === o.value
              ? 'border-primary bg-primary/15 text-foreground'
              : 'border-input bg-background/40 text-muted-foreground hover:text-foreground'
          )}
        >
          <span className="block font-semibold">{o.label}</span>
          {o.hint && <span className="block text-xs opacity-80">{o.hint}</span>}
        </button>
      ))}
    </div>
  );
}

export function ErrorNote({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-sm text-red-200">
      {error}
    </p>
  );
}

/** Feuille modale (en bas sur téléphone, centrée sur ordinateur). */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[2000] flex items-end justify-center bg-black/50 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="dark glass max-h-[90dvh] w-full overflow-y-auto overscroll-contain rounded-t-3xl border bg-background/95 p-5 pb-[max(1.25rem,calc(env(safe-area-inset-bottom)+0.75rem))] text-foreground sm:max-w-md sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Fermer" className="grid h-9 w-9 place-items-center rounded-full hover:bg-foreground/10">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function formatWhen(d: Date | string): string {
  const date = typeof d === 'string' ? new Date(d) : d;
  return date.toLocaleString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function beaconLabel(b: { short_number: number | null; serial: string }): string {
  return b.short_number != null ? `Balise ${b.short_number}` : b.serial;
}
