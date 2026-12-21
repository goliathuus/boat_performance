/** Admin : créer le compte d'un client (l'accès part par e-mail), voir et désactiver les comptes. */
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { inviteClient, listBeacons, listProfiles, updateProfile, type Beacon, type Profile } from './api';
import { Card, ErrorNote, Field, SectionTitle, inputClass } from './ui';

export function AccountsScreen({ profile }: { profile: Profile }) {
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [beacons, setBeacons] = useState<Beacon[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [club, setClub] = useState('');
  const [coach, setCoach] = useState('');
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [p, b] = await Promise.all([listProfiles(), listBeacons()]);
      setProfiles(p);
      setBeacons(b);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const beaconCount = useMemo(() => {
    const m = new Map<string, number>();
    beacons.forEach((b) => b.owner_id && m.set(b.owner_id, (m.get(b.owner_id) ?? 0) + 1));
    return m;
  }, [beacons]);

  const invite = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSentTo(null);
    try {
      await inviteClient({ email: email.trim(), club_name: club.trim(), coach_name: coach.trim() });
      setSentTo(email.trim());
      setEmail('');
      setClub('');
      setCoach('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleDisabled = async (p: Profile) => {
    setError(null);
    try {
      await updateProfile(p.id, { disabled_at: p.disabled_at ? null : new Date().toISOString() });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-2">
      <SectionTitle>Nouveau client</SectionTitle>
      <Card>
        <form onSubmit={invite} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Club">
              <input required value={club} onChange={(e) => setClub(e.target.value)} className={inputClass} />
            </Field>
            <Field label="Entraîneur">
              <input value={coach} onChange={(e) => setCoach(e.target.value)} className={inputClass} />
            </Field>
          </div>
          <Field label="E-mail" hint="Il reçoit un lien pour choisir son mot de passe.">
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
          </Field>
          <Button type="submit" className="h-11 w-full rounded-xl" disabled={busy}>
            {busy ? 'Envoi…' : 'Créer le compte et envoyer l’accès'}
          </Button>
          {sentTo && <p className="text-sm text-emerald-300">Accès envoyé à {sentTo}. Attribue-lui ses balises dans « Parc ».</p>}
        </form>
      </Card>

      <ErrorNote error={error} />

      <SectionTitle aside={<span className="text-xs text-muted-foreground">{profiles?.length ?? ''}</span>}>Comptes</SectionTitle>
      {profiles === null ? (
        <LoadingSpinner />
      ) : (
        <ul className="space-y-2">
          {profiles.map((p) => (
            <li key={p.id}>
              <Card className={`flex flex-wrap items-center gap-3 p-3 sm:p-4 ${p.disabled_at ? 'opacity-60' : ''}`}>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">
                    {p.club_name || p.email}
                    {p.role === 'admin' && <span className="ml-2 text-xs font-normal text-primary">admin</span>}
                  </div>
                  <div className="truncate text-sm text-muted-foreground">
                    {[p.coach_name, p.email].filter(Boolean).join(' · ')}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {beaconCount.get(p.id) ?? 0} balise{(beaconCount.get(p.id) ?? 0) > 1 ? 's' : ''}
                    {p.disabled_at && ' · désactivé'}
                  </div>
                </div>
                {p.id !== profile.id && (
                  <Button variant="outline" className="h-10 rounded-xl" onClick={() => toggleDisabled(p)}>
                    {p.disabled_at ? 'Réactiver' : 'Désactiver'}
                  </Button>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
