import type { ReactNode } from 'react';

/**
 * Emplacement d'un panneau posé sur la carte.
 * Téléphone : feuille en bas, à demi-hauteur, pour que la carte reste visible
 * et touchable au-dessus (tracer une porte, suivre un bateau).
 * Ordinateur : colonne à droite, sur toute la hauteur.
 */
export function MapPanelSlot({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-x-0 bottom-0 z-[1000] flex max-h-[55%] sm:inset-x-auto sm:inset-y-0 sm:right-0 sm:max-h-none">
      {children}
    </div>
  );
}

/** Panneau de la carte : titre, actions, bouton fermer, contenu qui défile. */
export function MapPanel({
  title,
  aside,
  onClose,
  children,
}: {
  title: string;
  aside?: ReactNode;
  onClose?: () => void;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="glass flex max-h-full w-full flex-col rounded-t-2xl border-t px-3 pb-2 pt-2.5 shadow-2xl shadow-black/40 sm:h-full sm:w-[400px] sm:rounded-none sm:rounded-tl-xl sm:border-l sm:border-t-0 sm:p-4"
    >
      <div className="mb-2 flex flex-none items-center justify-between gap-2 sm:mb-3">
        <h2 className="truncate text-base font-semibold sm:text-lg">{title}</h2>
        <div className="flex flex-none items-center gap-2">
          {aside}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={`Fermer : ${title}`}
              title="Fermer"
              className="-mr-1 grid h-9 w-9 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden>
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          )}
        </div>
      </div>
      {children}
    </section>
  );
}
