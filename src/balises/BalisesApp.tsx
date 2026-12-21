/**
 * Application connectée du produit balises : connexion, puis
 * Entraînements / Balises (/ Comptes pour l'admin), et la vue d'un entraînement.
 */
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { WindBackdrop } from '@/components/ui/WindBackdrop';
import { getMyProfile, type Profile } from './api';
import { LoginScreen, SetPasswordScreen } from './LoginScreen';
import { HomeScreen } from './HomeScreen';
import { NewEventScreen } from './NewEventScreen';
import { BeaconsScreen } from './BeaconsScreen';
import { AccountsScreen } from './AccountsScreen';
import { EventScreen } from './EventScreen';
import { CsvReplayScreen } from './CsvReplay';
import { Screen, Tabs, parseRoute, type Route } from './ui';

// Le lien d'invitation ou de « mot de passe oublié » arrive avec type=invite|recovery
// dans l'URL. On le note avant que Supabase ne nettoie l'adresse.
const PASSWORD_FLAG = 'balises:set-password';
if (/type=(invite|recovery)/.test(window.location.hash + window.location.search)) {
  sessionStorage.setItem(PASSWORD_FLAG, '1');
}

function Splash({ text }: { text: string }) {
  return (
    <div className="relative w-screen app-shell flex items-center justify-center">
      <WindBackdrop />
      <LoadingSpinner size="lg" text={text} className="relative" />
    </div>
  );
}

export function BalisesApp() {
  const [state, setState] = useState<'loading' | 'out' | 'in'>('loading');
  const [profile, setProfile] = useState<Profile | null>(null);
  const [mustSetPassword, setMustSetPassword] = useState(() => sessionStorage.getItem(PASSWORD_FLAG) === '1');
  const [route, setRoute] = useState<Route>(() => parseRoute());

  const refresh = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      setProfile(null);
      setState('out');
      return;
    }
    try {
      setProfile(await getMyProfile());
    } finally {
      setState('in');
    }
  }, []);

  useEffect(() => {
    void refresh();
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        sessionStorage.setItem(PASSWORD_FLAG, '1');
        setMustSetPassword(true);
      }
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') {
        // Hors du rappel : supabase-js déconseille d'y appeler l'API.
        window.setTimeout(() => void refresh(), 0);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, [refresh]);

  useEffect(() => {
    const onHash = () => setRoute(parseRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  if (state === 'loading') return <Splash text="Vérification de la session…" />;
  if (state === 'out') return <LoginScreen />;

  if (mustSetPassword) {
    return (
      <SetPasswordScreen
        onDone={() => {
          sessionStorage.removeItem(PASSWORD_FLAG);
          setMustSetPassword(false);
        }}
      />
    );
  }

  if (!profile || profile.disabled_at) {
    return (
      <div className="relative w-screen app-shell flex items-center justify-center p-6 text-center">
        <WindBackdrop />
        <div className="glass relative max-w-sm space-y-4 rounded-2xl border p-6">
          <p className="font-semibold">{profile?.disabled_at ? 'Ce compte est désactivé.' : 'Compte introuvable.'}</p>
          <p className="text-sm text-muted-foreground">Contacte SH Course au large.</p>
          <button type="button" className="text-sm text-primary hover:underline" onClick={() => supabase.auth.signOut()}>
            Se déconnecter
          </button>
        </div>
      </div>
    );
  }

  if (route.name === 'csv') return <CsvReplayScreen />;
  if (route.name === 'event') return <EventScreen key={route.id} id={route.id} profile={profile} manage={route.manage} />;

  const isAdmin = profile.role === 'admin';
  const tabs = (
    <Tabs
      current={route.name === 'new' ? 'home' : route.name}
      items={[
        { route: { name: 'home' }, label: 'Entraînements' },
        { route: { name: 'beacons' }, label: isAdmin ? 'Flotte' : 'Mes balises' },
        ...(isAdmin ? [{ route: { name: 'accounts' } as Route, label: 'Comptes' }] : []),
      ]}
    />
  );
  const logout = (
    <button
      type="button"
      onClick={() => supabase.auth.signOut()}
      title="Déconnexion"
      aria-label="Déconnexion"
      className="inline-flex h-10 min-w-10 items-center justify-center gap-2 rounded-full px-2.5 text-sm text-muted-foreground hover:bg-foreground/10 hover:text-foreground sm:px-3"
    >
      <svg viewBox="0 0 24 24" className="h-5 w-5 sm:hidden" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" />
        <path d="M10 17l-5-5 5-5" />
        <path d="M5 12h11" />
      </svg>
      <span className="hidden sm:inline">Déconnexion</span>
    </button>
  );
  const subtitle = [profile.club_name, profile.coach_name].filter(Boolean).join(' · ') || profile.email || undefined;

  if (route.name === 'new') {
    return (
      <Screen title={route.from ? 'Relancer un entraînement' : 'Nouvel entraînement'} subtitle={subtitle} actions={logout}>
        <NewEventScreen key={route.from ?? 'new'} profile={profile} from={route.from} />
      </Screen>
    );
  }
  if (route.name === 'beacons') {
    return (
      <Screen title={isAdmin ? 'Flotte de balises' : 'Mes balises'} subtitle={subtitle} actions={logout} tabs={tabs}>
        <BeaconsScreen profile={profile} />
      </Screen>
    );
  }
  if (route.name === 'accounts' && isAdmin) {
    return (
      <Screen title="Comptes clients" subtitle={subtitle} actions={logout} tabs={tabs}>
        <AccountsScreen profile={profile} />
      </Screen>
    );
  }
  return (
    <Screen title="Entraînements" subtitle={subtitle} actions={logout} tabs={tabs}>
      <HomeScreen profile={profile} />
    </Screen>
  );
}
