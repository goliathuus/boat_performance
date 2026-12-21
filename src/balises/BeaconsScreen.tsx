/**
 * « Mes balises » (entraîneur) et « Parc de balises » (admin).
 * L'entraîneur voit ses balises et leur disponibilité. L'admin, en plus,
 * ajoute des balises depuis la liste Solustop, les attribue et les retire.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import {
  addBeacon,
  effectiveEnd,
  eventStatus,
  listBeacons,
  listEventBeacons,
  listEvents,
  listProfiles,
  listSolustopAccounts,
  listSolustopBeacons,
  updateBeacon,
  type Beacon,
  type EventBeaconRow,
  type EventRow,
  type Profile,
  type SolustopAccount,
  type SolustopBeacon,
} from './api';
import { Card, ErrorNote, SectionTitle, beaconLabel, formatWhen, inputClass } from './ui';

function useFleet(isAdmin: boolean) {
  const [beacons, setBeacons] = useState<Beacon[] | null>(null);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [parts, setParts] = useState<EventBeaconRow[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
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
    void load();
  }, [load]);

  return { beacons, events, parts, profiles, error, setError, reload: load };
}

/** Où est la balise en ce moment (ou prochainement) ? */
function useAvailability(events: EventRow[], parts: EventBeaconRow[]) {
  return useMemo(() => {
    const byId = new Map(events.map((e) => [e.id, e]));
    const m = new Map<string, { event: EventRow; status: 'active' | 'upcoming' }>();
    parts.forEach((p) => {
      const e = byId.get(p.event_id);
      if (!e) return;
      const s = eventStatus(e);
      if (s === 'expired') return;
      const cur = m.get(p.beacon_id);
      if (!cur || (s === 'active' && cur.status !== 'active') || new Date(e.starts_at) < new Date(cur.event.starts_at)) {
        m.set(p.beacon_id, { event: e, status: s });
      }
    });
    return m;
  }, [events, parts]);
}

function AvailabilityLine({ info }: { info?: { event: EventRow; status: 'active' | 'upcoming' } }) {
  if (!info) return <span className="text-emerald-300">Libre</span>;
  return (
    <a href={`#/e/${info.event.id}`} className="text-sky-300 hover:underline">
      {info.status === 'active' ? 'En cours' : `Prévue ${formatWhen(info.event.starts_at)}`} · {info.event.name}
      {info.status === 'active' && ` (jusqu’à ${effectiveEnd(info.event).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })})`}
    </a>
  );
}

export function BeaconsScreen({ profile }: { profile: Profile }) {
  const isAdmin = profile.role === 'admin';
  const fleet = useFleet(isAdmin);
  const availability = useAvailability(fleet.events, fleet.parts);

  if (fleet.beacons === null) return fleet.error ? <ErrorNote error={fleet.error} /> : <LoadingSpinner text="Chargement…" />;

  if (!isAdmin) {
    return (
      <>
        <SectionTitle aside={<span className="text-xs text-muted-foreground">{fleet.beacons.length}</span>}>Mes balises</SectionTitle>
        {fleet.beacons.length === 0 ? (
          <Card>
            <p className="text-sm text-muted-foreground">Aucune balise sur ton compte. Contacte-nous pour en ajouter.</p>
          </Card>
        ) : (
          <ul className="space-y-2">
            {fleet.beacons.map((b) => (
              <li key={b.id}>
                <Card className="p-3 sm:p-4">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-semibold">{beaconLabel(b)}</span>
                    <span className="text-xs text-muted-foreground">{b.serial}</span>
                  </div>
                  <div className="mt-1 text-sm">
                    <AvailabilityLine info={availability.get(b.id)} />
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }

  return <AdminFleet profile={profile} fleet={fleet} availability={availability} />;
}

function AdminFleet({
  profile,
  fleet,
  availability,
}: {
  profile: Profile;
  fleet: ReturnType<typeof useFleet>;
  availability: ReturnType<typeof useAvailability>;
}) {
  const [accounts, setAccounts] = useState<SolustopAccount[] | null>(null);
  const [remote, setRemote] = useState<SolustopBeacon[] | null>(null);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [newNumbers, setNewNumbers] = useState<Record<number, string>>({});
  const [newOwner, setNewOwner] = useState<string>('');
  const { setError } = fleet;

  useEffect(() => {
    listSolustopAccounts()
      .then(setAccounts)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [setError]);

  const owners = fleet.profiles.filter((p) => !p.disabled_at);
  const ownerName = (id: string | null) => {
    const p = fleet.profiles.find((x) => x.id === id);
    if (!p) return 'Non attribuée';
    return p.id === profile.id ? 'Moi (admin)' : p.club_name || p.email || '—';
  };

  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await fleet.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const loadRemote = async () => {
    if (!accounts?.[0]) return;
    setLoadingRemote(true);
    setError(null);
    try {
      setRemote(await listSolustopBeacons(accounts[0].id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingRemote(false);
    }
  };

  const inPark = new Set((fleet.beacons ?? []).map((b) => b.solustop_mobile_id));
  const addable = (remote ?? []).filter((r) => !inPark.has(r.solustop_mobile_id));

  return (
    <div className="space-y-2">
      <ErrorNote error={fleet.error} />

      <SectionTitle aside={<span className="text-xs text-muted-foreground">{fleet.beacons?.length ?? 0}</span>}>
        Parc de balises
      </SectionTitle>
      {(fleet.beacons ?? []).length === 0 && (
        <Card>
          <p className="text-sm text-muted-foreground">Le parc est vide. Ajoute des balises depuis la liste Solustop ci-dessous.</p>
        </Card>
      )}
      <ul className="space-y-2">
        {(fleet.beacons ?? []).map((b) => (
          <li key={b.id}>
            <Card className="space-y-3 p-3 sm:p-4">
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-semibold">{beaconLabel(b)}</span>
                <span className="text-xs text-muted-foreground">{b.serial}</span>
              </div>
              <div className="text-sm">
                <AvailabilityLine info={availability.get(b.id)} />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Attribuée à"
                  value={b.owner_id ?? ''}
                  disabled={busy === b.id}
                  onChange={(e) => act(b.id, () => updateBeacon(b.id, { owner_id: e.target.value || null }))}
                  className={`${inputClass} h-10 flex-1 sm:max-w-xs`}
                >
                  <option value="">Non attribuée</option>
                  {owners.map((p) => (
                    <option key={p.id} value={p.id}>
                      {ownerName(p.id)}
                    </option>
                  ))}
                </select>
                <input
                  aria-label="Numéro court"
                  type="number"
                  placeholder="N°"
                  defaultValue={b.short_number ?? ''}
                  onBlur={(e) => {
                    const v = e.target.value === '' ? null : Number(e.target.value);
                    if (v !== b.short_number) void act(b.id, () => updateBeacon(b.id, { short_number: v }));
                  }}
                  className={`${inputClass} h-10 w-20`}
                />
                <Button
                  variant="outline"
                  className="h-10 rounded-xl"
                  disabled={busy === b.id || availability.has(b.id)}
                  title={availability.has(b.id) ? 'Balise utilisée par un entraînement en cours ou prévu' : undefined}
                  onClick={() => act(b.id, () => updateBeacon(b.id, { removed_at: new Date().toISOString() }))}
                >
                  Retirer
                </Button>
              </div>
            </Card>
          </li>
        ))}
      </ul>

      <SectionTitle>Ajouter depuis Solustop</SectionTitle>
      {accounts === null ? (
        <LoadingSpinner />
      ) : accounts.length === 0 ? (
        <Card>
          <p className="text-sm">Aucun compte Solustop enregistré.</p>
          <p className="mt-1 text-sm text-muted-foreground">
            À faire une fois, dans le SQL Editor de Supabase : <code>admin_register_solustop_account(nom, api_client, clé)</code>.
          </p>
        </Card>
      ) : remote === null ? (
        <Button variant="outline" className="h-11 rounded-xl" disabled={loadingRemote} onClick={loadRemote}>
          {loadingRemote ? 'Lecture chez Solustop…' : `Voir les balises du compte ${accounts[0].name}`}
        </Button>
      ) : addable.length === 0 ? (
        <Card>
          <p className="text-sm text-muted-foreground">Toutes les balises du compte Solustop sont déjà dans le parc.</p>
        </Card>
      ) : (
        <Card className="space-y-3">
          <label className="flex flex-wrap items-center gap-2 text-sm">
            <span>Attribuer à</span>
            <select value={newOwner} onChange={(e) => setNewOwner(e.target.value)} className={`${inputClass} h-10 flex-1`}>
              <option value="">Personne pour l’instant</option>
              {owners.map((p) => (
                <option key={p.id} value={p.id}>
                  {ownerName(p.id)}
                </option>
              ))}
            </select>
          </label>
          <ul className="divide-y divide-foreground/10">
            {addable.map((r) => (
              <li key={r.solustop_mobile_id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.serial}</span>
                <input
                  aria-label={`Numéro court pour ${r.serial}`}
                  type="number"
                  placeholder="N°"
                  value={newNumbers[r.solustop_mobile_id] ?? ''}
                  onChange={(e) => setNewNumbers((m) => ({ ...m, [r.solustop_mobile_id]: e.target.value }))}
                  className={`${inputClass} h-10 w-20`}
                />
                <Button
                  className="h-10 rounded-xl"
                  disabled={busy === r.serial}
                  onClick={() =>
                    act(r.serial, () =>
                      addBeacon({
                        solustop_account_id: accounts[0].id,
                        serial: r.serial,
                        solustop_mobile_id: r.solustop_mobile_id,
                        solustop_system_id: r.solustop_system_id,
                        short_number: newNumbers[r.solustop_mobile_id] ? Number(newNumbers[r.solustop_mobile_id]) : null,
                        owner_id: newOwner || null,
                      })
                    )
                  }
                >
                  Ajouter
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
