/**
 * Parc de balises (admin) et « Mes balises » (entraîneur).
 * Une grille compacte qui tient sur une page : numéro, batterie en direct,
 * disponibilité. Un clic sur une balise ouvre son détail et ses actions.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { cn } from '@/lib/utils';
import {
  addBeacon,
  effectiveEnd,
  eventStatus,
  listBeacons,
  listEventBeacons,
  listEvents,
  listModes,
  listProfiles,
  listSolustopAccounts,
  listSolustopBeacons,
  updateBeacon,
  type Beacon,
  type BeaconStatus,
  type EventBeaconRow,
  type EventRow,
  type Profile,
  type SolustopAccount,
  type SolustopBeacon,
  type TrackingMode,
} from './api';
import { Battery, ago, batteryTone, isOnline, useBeaconsStatus } from './beaconVisuals';
import { modeColor } from './ModePlanner';
import { ModeInfoButton } from './ModeInfo';
import { Card, ErrorNote, Sheet, beaconLabel, formatWhen, inputClass, navigate } from './ui';

type Use = { event: EventRow; status: 'active' | 'upcoming' };

/** Ce qu'on écrit en gros sur la tuile : le numéro court, sinon le bloc distinctif du n° de série. */
function tileNumber(b: Beacon): { text: string; isShort: boolean } {
  if (b.short_number != null) return { text: String(b.short_number), isShort: true };
  const parts = b.serial.split('-');
  return { text: parts.length >= 2 ? parts[parts.length - 2] : b.serial, isShort: false };
}

function useFleet(isAdmin: boolean) {
  const [beacons, setBeacons] = useState<Beacon[] | null>(null);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [parts, setParts] = useState<EventBeaconRow[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const [b, e, p, pr] = await Promise.all([
        listBeacons(),
        listEvents(),
        listEventBeacons(),
        isAdmin ? listProfiles() : Promise.resolve([] as Profile[]),
      ]);
      setBeacons(b);
      setEvents(e);
      setParts(p);
      setProfiles(pr);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [isAdmin]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Entraînement en cours (ou le prochain prévu) pour chaque balise.
  const usage = useMemo(() => {
    const byId = new Map(events.map((e) => [e.id, e]));
    const m = new Map<string, Use>();
    parts.forEach((p) => {
      const e = byId.get(p.event_id);
      if (!e) return;
      const s = eventStatus(e);
      if (s === 'expired') return;
      const cur = m.get(p.beacon_id);
      const better =
        !cur ||
        (s === 'active' && cur.status !== 'active') ||
        (s === cur.status && new Date(e.starts_at) < new Date(cur.event.starts_at));
      if (better) m.set(p.beacon_id, { event: e, status: s });
    });
    return m;
  }, [events, parts]);

  // Nom affiché la dernière fois (pour reconnaître la balise d'un coup d'œil).
  const lastName = useMemo(() => {
    const m = new Map<string, string>();
    parts.forEach((p) => !m.has(p.beacon_id) && m.set(p.beacon_id, p.display_name));
    return m;
  }, [parts]);

  return { beacons, profiles, usage, lastName, error, setError, reload };
}

export function BeaconsScreen({ profile }: { profile: Profile }) {
  const isAdmin = profile.role === 'admin';
  const fleet = useFleet(isAdmin);
  const live = useBeaconsStatus();
  const modes = useModes();
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [ownerFilter, setOwnerFilter] = useState<string>('all');
  const [, setTick] = useState(0);

  // Fait vivre « il y a … » entre deux relectures.
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 30_000);
    return () => window.clearInterval(id);
  }, []);

  if (fleet.beacons === null) return fleet.error ? <ErrorNote error={fleet.error} /> : <LoadingSpinner text="Chargement…" />;

  const ownerName = (id: string | null) => {
    if (!id) return 'Non attribuée';
    const p = fleet.profiles.find((x) => x.id === id);
    if (!p) return '—';
    return p.id === profile.id ? 'Moi (admin)' : p.club_name || p.email || '—';
  };

  const owners = Array.from(new Set(fleet.beacons.map((b) => b.owner_id ?? '')));
  const shown = fleet.beacons.filter((b) => ownerFilter === 'all' || (b.owner_id ?? '') === ownerFilter);
  const inUse = shown.filter((b) => fleet.usage.get(b.id)?.status === 'active').length;
  const lowBattery = shown.filter((b) => batteryTone(live.status.get(b.id)?.battery) === 'low').length;
  const statusKnown = live.updatedAt !== null;
  const offline = statusKnown ? shown.filter((b) => !isOnline(live.status.get(b.id))).length : null;
  const selectedBeacon = fleet.beacons.find((b) => b.id === selected) ?? null;

  return (
    <div className="space-y-4">
      {/* Chiffres clés de la flotte */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Kpi label="Balises" value={shown.length} />
        <Kpi label="En entraînement" value={inUse} sub={`${shown.length - inUse} libre${shown.length - inUse > 1 ? 's' : ''}`} tone="primary" />
        <Kpi label="Batterie faible" value={statusKnown ? lowBattery : null} sub="moins de 20 %" tone={lowBattery > 0 ? 'bad' : undefined} />
        <Kpi label="Hors ligne" value={offline} sub="pas de contact depuis 45 min" tone={offline ? 'warn' : undefined} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => void live.refresh()}
          className="text-xs text-muted-foreground hover:text-foreground"
          title="Relire maintenant"
        >
          {live.updatedAt ? `État lu chez Solustop ${ago(new Date(live.updatedAt).toISOString())} · relu chaque minute ↻` : 'Lecture de l’état des balises…'}
        </button>
        {isAdmin && (
          <Button className="h-10 rounded-xl" onClick={() => setAdding(true)}>
            + Ajouter des balises
          </Button>
        )}
      </div>

      {isAdmin && owners.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1" role="radiogroup" aria-label="Filtrer par client">
          {[{ id: 'all', label: 'Toutes', n: fleet.beacons.length }, ...owners.map((id) => ({
            id,
            label: ownerName(id || null),
            n: fleet.beacons!.filter((b) => (b.owner_id ?? '') === id).length,
          }))].map((o) => (
            <button
              key={o.id || 'none'}
              type="button"
              role="radio"
              aria-checked={ownerFilter === o.id}
              onClick={() => setOwnerFilter(o.id)}
              className={cn(
                'whitespace-nowrap rounded-full border px-3 py-1 text-xs font-semibold',
                ownerFilter === o.id ? 'border-primary bg-primary/15' : 'border-input text-muted-foreground'
              )}
            >
              {o.label} <span className="opacity-70">{o.n}</span>
            </button>
          ))}
        </div>
      )}

      <ErrorNote error={fleet.error ?? live.error} />

      {shown.length === 0 ? (
        <Card>
          <p className="text-sm text-muted-foreground">
            {isAdmin ? 'Le parc est vide. « + Ajouter » pour reprendre des balises du compte Solustop.' : 'Aucune balise sur ton compte. Contacte-nous pour en ajouter.'}
          </p>
        </Card>
      ) : (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {shown.map((b) => (
            <li key={b.id}>
              <BeaconTile
                beacon={b}
                status={live.status.get(b.id)}
                use={fleet.usage.get(b.id)}
                modes={modes}
                owner={isAdmin && ownerFilter === 'all' ? ownerName(b.owner_id) : null}
                onClick={() => setSelected(b.id)}
              />
            </li>
          ))}
        </ul>
      )}

      <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span><Dot className="bg-emerald-400" /> en ligne</span>
        <span><Dot className="bg-foreground/30" /> en veille / hors ligne</span>
        <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm ring-2 ring-primary" /> en entraînement</span>
      </p>

      {selectedBeacon && (
        <BeaconSheet
          beacon={selectedBeacon}
          status={live.status.get(selectedBeacon.id)}
          use={fleet.usage.get(selectedBeacon.id)}
          modes={modes}
          lastName={fleet.lastName.get(selectedBeacon.id)}
          isAdmin={isAdmin}
          profiles={fleet.profiles}
          ownerName={ownerName}
          onClose={() => setSelected(null)}
          onChanged={async () => {
            await fleet.reload();
            void live.refresh();
          }}
        />
      )}

      {isAdmin && adding && (
        <AddSheet
          inPark={new Set(fleet.beacons.map((b) => b.solustop_mobile_id))}
          profiles={fleet.profiles}
          ownerName={ownerName}
          onClose={() => setAdding(false)}
          onAdded={async () => {
            await fleet.reload();
            void live.refresh();
          }}
        />
      )}
    </div>
  );
}

function Kpi({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: number | null;
  sub?: string;
  tone?: 'primary' | 'bad' | 'warn';
}) {
  return (
    <div className="glass rounded-2xl border px-3.5 py-3">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div
        className={cn(
          'mt-0.5 text-3xl font-semibold leading-tight tabular-nums',
          tone === 'primary' && 'text-primary',
          tone === 'bad' && 'text-red-300',
          tone === 'warn' && 'text-amber-200'
        )}
      >
        {value ?? '…'}
      </div>
      {sub && <div className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">{sub}</div>}
    </div>
  );
}

function Dot({ className }: { className?: string }) {
  return <span className={cn('mr-1 inline-block h-2 w-2 rounded-full align-middle', className)} />;
}

function BeaconTile({
  beacon,
  status,
  use,
  modes,
  owner,
  onClick,
}: {
  beacon: Beacon;
  status: BeaconStatus | undefined;
  use: Use | undefined;
  modes: TrackingMode[];
  owner: string | null;
  onClick: () => void;
}) {
  const num = tileNumber(beacon);
  const online = isOnline(status);
  const low = batteryTone(status?.battery) === 'low';
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'glass relative flex w-full flex-col items-start gap-1.5 rounded-2xl border p-2.5 text-left transition-colors hover:border-primary/60 sm:p-3',
        use?.status === 'active' && 'ring-2 ring-primary',
        low && 'border-red-400/50'
      )}
      aria-label={`${beaconLabel(beacon)}, batterie ${status?.battery ?? 'inconnue'}`}
    >
      <span
        className={cn('absolute right-2.5 top-2.5 h-2 w-2 rounded-full', online ? 'bg-emerald-400' : 'bg-foreground/30')}
        title={online ? 'En ligne' : 'En veille ou hors ligne'}
      />
      <span className={cn('font-semibold leading-none tabular-nums', num.isShort ? 'text-2xl' : 'text-lg')}>{num.text}</span>
      <Battery value={status?.battery} />
      <ModeBadge status={status} modes={modes} />
      <span
        className={cn(
          'w-full truncate text-[11px] font-medium',
          use?.status === 'active' ? 'text-primary' : use ? 'text-sky-300' : 'text-muted-foreground'
        )}
      >
        {use ? (use.status === 'active' ? use.event.name : `Prévue ${formatWhen(use.event.starts_at)}`) : 'Libre'}
      </span>
      {owner && <span className="w-full truncate text-[10px] text-muted-foreground/80">{owner}</span>}
    </button>
  );
}

function BeaconSheet({
  beacon,
  status,
  use,
  modes,
  lastName,
  isAdmin,
  profiles,
  ownerName,
  onClose,
  onChanged,
}: {
  beacon: Beacon;
  status: BeaconStatus | undefined;
  use: Use | undefined;
  modes: TrackingMode[];
  lastName: string | undefined;
  isAdmin: boolean;
  profiles: Profile[];
  ownerName: (id: string | null) => string;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [number, setNumber] = useState(beacon.short_number?.toString() ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const online = isOnline(status);

  const act = async (fn: () => Promise<void>, close = false) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await onChanged();
      if (close) onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={onClose} title={beaconLabel(beacon)}>
      <div className="space-y-5">
        <div className="text-xs text-muted-foreground">{beacon.serial}{lastName ? ` · dernier nom : ${lastName}` : ''}</div>

        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl border border-input p-3">
            <div className="text-xs text-muted-foreground">Batterie</div>
            <Battery value={status?.battery} className="mt-1.5 [&>span:last-child]:text-base" />
          </div>
          <div className="rounded-xl border border-input p-3">
            <div className="text-xs text-muted-foreground">Dernier contact</div>
            <div className="mt-1 text-sm font-semibold">
              <Dot className={online ? 'bg-emerald-400' : 'bg-foreground/30'} />
              {ago(status?.last_contact)}
            </div>
          </div>
          <div className="col-span-2 rounded-xl border border-input p-3">
            <div className="text-xs text-muted-foreground">Mode de suivi</div>
            <ModeDetail status={status} modes={modes} />
          </div>
          <div className="col-span-2 rounded-xl border border-input p-3">
            <div className="text-xs text-muted-foreground">Dernière position GPS</div>
            <div className="mt-1 text-sm">
              {status?.last_fix_at ? (
                <>
                  {ago(status.last_fix_at)}
                  {status.lat != null && status.lon != null && (
                    <a
                      className="ml-2 text-primary hover:underline"
                      href={`https://www.openstreetmap.org/?mlat=${status.lat}&mlon=${status.lon}#map=15/${status.lat}/${status.lon}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      voir sur la carte
                    </a>
                  )}
                </>
              ) : (
                'aucune'
              )}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-input p-3 text-sm">
          {use ? (
            <a href={`#/e/${use.event.id}`} className="text-primary hover:underline">
              {use.status === 'active'
                ? `En entraînement : ${use.event.name} (jusqu’à ${effectiveEnd(use.event).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' })})`
                : `Prévue : ${use.event.name}, ${formatWhen(use.event.starts_at)}`}
            </a>
          ) : (
            <span className="text-emerald-300">Libre</span>
          )}
        </div>

        {!use && (
          <Button className="h-11 w-full rounded-xl" onClick={() => navigate({ name: 'new' })}>
            Nouvel entraînement
          </Button>
        )}

        {isAdmin && (
          <div className="space-y-3 border-t border-foreground/10 pt-4">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Attribuée à</span>
              <select
                value={beacon.owner_id ?? ''}
                disabled={busy}
                onChange={(e) => act(() => updateBeacon(beacon.id, { owner_id: e.target.value || null }))}
                className={inputClass}
              >
                <option value="">Non attribuée</option>
                {profiles
                  .filter((p) => !p.disabled_at)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {ownerName(p.id)}
                    </option>
                  ))}
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Numéro écrit sur la balise</span>
              <div className="flex gap-2">
                <input
                  type="number"
                  inputMode="numeric"
                  value={number}
                  onChange={(e) => setNumber(e.target.value)}
                  className={inputClass}
                />
                <Button
                  variant="outline"
                  className="h-11 rounded-xl"
                  disabled={busy || number === (beacon.short_number?.toString() ?? '')}
                  onClick={() => act(() => updateBeacon(beacon.id, { short_number: number === '' ? null : Number(number) }))}
                >
                  Enregistrer
                </Button>
              </div>
            </label>
            {confirmRemove ? (
              <div className="space-y-2 rounded-xl border border-red-400/30 bg-red-400/10 p-3">
                <p className="text-sm">La balise sort du parc. Son historique est conservé ; elle pourra être rajoutée.</p>
                <div className="flex gap-2">
                  <Button variant="outline" className="h-11 rounded-xl" onClick={() => setConfirmRemove(false)}>
                    Annuler
                  </Button>
                  <Button
                    variant="destructive"
                    className="h-11 flex-1 rounded-xl"
                    disabled={busy}
                    onClick={() => act(() => updateBeacon(beacon.id, { removed_at: new Date().toISOString() }), true)}
                  >
                    Retirer du parc
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                variant="ghost"
                className="h-11 w-full rounded-xl text-red-300"
                disabled={!!use}
                title={use ? 'Utilisée par un entraînement en cours ou prévu' : undefined}
                onClick={() => setConfirmRemove(true)}
              >
                Retirer du parc
              </Button>
            )}
          </div>
        )}

        <ErrorNote error={error} />
      </div>
    </Sheet>
  );
}

function AddSheet({
  inPark,
  profiles,
  ownerName,
  onClose,
  onAdded,
}: {
  inPark: Set<number>;
  profiles: Profile[];
  ownerName: (id: string | null) => string;
  onClose: () => void;
  onAdded: () => Promise<void>;
}) {
  const [accounts, setAccounts] = useState<SolustopAccount[] | null>(null);
  const [remote, setRemote] = useState<SolustopBeacon[] | null>(null);
  const [owner, setOwner] = useState('');
  const [numbers, setNumbers] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const acc = await listSolustopAccounts();
        if (cancelled) return;
        setAccounts(acc);
        if (acc[0]) {
          const list = await listSolustopBeacons(acc[0].id);
          if (!cancelled) setRemote(list);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const account = accounts?.[0];
  const addable = (remote ?? []).filter((r) => !inPark.has(r.solustop_mobile_id));

  const add = async (r: SolustopBeacon) => {
    if (!account) return;
    setBusy(r.solustop_mobile_id);
    setError(null);
    try {
      await addBeacon({
        solustop_account_id: account.id,
        serial: r.serial,
        solustop_mobile_id: r.solustop_mobile_id,
        solustop_system_id: r.solustop_system_id,
        short_number: numbers[r.solustop_mobile_id] ? Number(numbers[r.solustop_mobile_id]) : null,
        owner_id: owner || null,
      });
      await onAdded();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Sheet open onClose={onClose} title="Ajouter des balises">
      <div className="space-y-4">
        {accounts === null || (account && remote === null && !error) ? (
          <LoadingSpinner text="Lecture chez Solustop…" />
        ) : !account ? (
          <p className="text-sm">
            Aucun compte Solustop enregistré. À faire une fois, dans le SQL Editor de Supabase :{' '}
            <code>admin_register_solustop_account(nom, api_client, clé)</code>.
          </p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">Balises du compte Solustop {account.name} pas encore dans le parc.</p>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Attribuer à</span>
              <select value={owner} onChange={(e) => setOwner(e.target.value)} className={inputClass}>
                <option value="">Personne pour l’instant</option>
                {profiles
                  .filter((p) => !p.disabled_at)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {ownerName(p.id)}
                    </option>
                  ))}
              </select>
            </label>
            {addable.length === 0 ? (
              <p className="text-sm">Toutes les balises Solustop sont déjà dans le parc.</p>
            ) : (
              <ul className="divide-y divide-foreground/10">
                {addable.map((r) => (
                  <li key={r.solustop_mobile_id} className="flex items-center gap-2 py-2">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.serial}</span>
                    <input
                      aria-label={`Numéro pour ${r.serial}`}
                      type="number"
                      inputMode="numeric"
                      placeholder="N°"
                      value={numbers[r.solustop_mobile_id] ?? ''}
                      onChange={(e) => setNumbers((m) => ({ ...m, [r.solustop_mobile_id]: e.target.value }))}
                      className={`${inputClass} h-10 w-20`}
                    />
                    <Button className="h-10 rounded-xl" disabled={busy === r.solustop_mobile_id} onClick={() => add(r)}>
                      Ajouter
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        <ErrorNote error={error} />
      </div>
    </Sheet>
  );
}

/** Modes de suivi (libellés, couleurs), lus une fois. */
function useModes(): TrackingMode[] {
  const [modes, setModes] = useState<TrackingMode[]>([]);
  useEffect(() => {
    listModes()
      .then(setModes)
      .catch(() => setModes([]));
  }, []);
  return modes;
}

function hhmm(iso: string) {
  return new Date(iso).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
}

/** Mode actuel de la balise sur la tuile, et le prochain changement programmé. */
function ModeBadge({ status, modes }: { status: BeaconStatus | undefined; modes: TrackingMode[] }) {
  if (!status?.config_name && !status?.mode_code) return null;
  const mode = modes.find((m) => m.code === status.mode_code);
  const next = modes.find((m) => m.code === status.next_mode_code);
  return (
    <span className="w-full min-w-0 text-[11px] leading-tight">
      <span className="flex min-w-0 items-center gap-1">
        <span className={cn('h-2 w-2 flex-none rounded-full', mode ? modeColor(mode.code) : 'bg-foreground/30')} />
        <span className={cn('truncate font-semibold', !mode && 'font-normal italic text-muted-foreground')}>
          {mode?.label ?? status.config_name}
        </span>
      </span>
      {next && status.next_mode_at && (
        <span className="mt-0.5 block truncate text-muted-foreground">
          → {next.label} à {hhmm(status.next_mode_at)}
        </span>
      )}
    </span>
  );
}

function ModeDetail({ status, modes }: { status: BeaconStatus | undefined; modes: TrackingMode[] }) {
  const mode = modes.find((m) => m.code === status?.mode_code);
  const next = modes.find((m) => m.code === status?.next_mode_code);
  if (!status?.config_name) return <div className="mt-1 text-sm text-muted-foreground">inconnu</div>;
  return (
    <div className="mt-1 space-y-1 text-sm">
      <div className="flex items-center gap-2">
        <span className={cn('h-2.5 w-2.5 rounded-full', mode ? modeColor(mode.code) : 'bg-foreground/30')} />
        <span className="font-semibold">{mode?.label ?? status.config_name}</span>
        {mode ? (
          <span className="text-xs text-muted-foreground">config « {status.config_name} »</span>
        ) : (
          <span className="text-xs text-muted-foreground">config posée hors de l’app</span>
        )}
        {mode && !mode.is_standby && <ModeInfoButton mode={mode} className="ml-auto" />}
      </div>
      {next && status.next_mode_at && (
        <div className="text-xs text-muted-foreground">
          Passe en <b className="text-foreground">{next.label}</b> à {hhmm(status.next_mode_at)}
          {new Date(status.next_mode_at).toDateString() !== new Date().toDateString() &&
            ` le ${new Date(status.next_mode_at).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'short', day: 'numeric' })}`}
          .
        </div>
      )}
    </div>
  );
}
