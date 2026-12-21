/**
 * Connexion. Pas d'inscription libre : c'est nous qui créons les comptes et
 * envoyons les accès. Le lien reçu par e-mail (invitation ou mot de passe
 * oublié) ouvre l'écran « Choisis ton mot de passe ».
 */
import { useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';
import { Button } from '@/components/ui/button';
import { WindBackdrop } from '@/components/ui/WindBackdrop';
import { BrandWordmark } from '@/components/ui/brand';
import { ErrorNote, Field, inputClass } from './ui';

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative w-screen app-shell flex items-center justify-center overflow-y-auto px-5 py-10">
      <WindBackdrop intensity={1.2} className="fixed" />
      <div className="relative w-full max-w-sm space-y-6">
        <BrandWordmark />
        {children}
      </div>
    </div>
  );
}

export function LoginScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'login' | 'forgot'>('login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'login') {
        const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (err) setError(err.message === 'Invalid login credentials' ? 'E-mail ou mot de passe incorrect.' : err.message);
      } else {
        const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: window.location.origin,
        });
        if (err) setError(err.message);
        else setSent(true);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell>
      <div className="glass space-y-5 rounded-2xl border p-6">
        <div>
          <h1 className="text-xl font-semibold">{mode === 'login' ? 'Connexion' : 'Mot de passe oublié'}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {mode === 'login'
              ? 'Suivi en direct et replay de vos entraînements.'
              : 'Tu vas recevoir un lien pour choisir un nouveau mot de passe.'}
          </p>
        </div>
        {sent ? (
          <p className="text-sm">C’est envoyé. Ouvre l’e-mail sur ce téléphone ou cet ordinateur et suis le lien.</p>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <Field label="E-mail">
              <input
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={inputClass}
              />
            </Field>
            {mode === 'login' && (
              <Field label="Mot de passe">
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={inputClass}
                />
              </Field>
            )}
            <ErrorNote error={error} />
            <Button type="submit" size="lg" className="w-full rounded-xl" disabled={busy}>
              {busy ? '…' : mode === 'login' ? 'Se connecter' : 'Recevoir le lien'}
            </Button>
          </form>
        )}
        <button
          type="button"
          className="text-sm text-primary hover:underline"
          onClick={() => {
            setMode(mode === 'login' ? 'forgot' : 'login');
            setError(null);
            setSent(false);
          }}
        >
          {mode === 'login' ? 'Mot de passe oublié ?' : '← Retour à la connexion'}
        </button>
      </div>
      <p className="text-center text-xs text-muted-foreground">
        Pas encore de compte ? Il est créé par SH Course au large : contacte-nous.
      </p>
    </Shell>
  );
}

/** Après une invitation ou un « mot de passe oublié » : choisir son mot de passe. */
export function SetPasswordScreen({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < 8) {
      setError('8 caractères minimum.');
      return;
    }
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (err) setError(err.message);
    else onDone();
  };

  return (
    <Shell>
      <form onSubmit={submit} className="glass space-y-5 rounded-2xl border p-6">
        <div>
          <h1 className="text-xl font-semibold">Bienvenue !</h1>
          <p className="mt-1 text-sm text-muted-foreground">Choisis ton mot de passe pour les prochaines connexions.</p>
        </div>
        <Field label="Mot de passe" hint="8 caractères minimum">
          <input
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={inputClass}
          />
        </Field>
        <ErrorNote error={error} />
        <Button type="submit" size="lg" className="w-full rounded-xl" disabled={busy}>
          {busy ? '…' : 'Continuer'}
        </Button>
      </form>
    </Shell>
  );
}
