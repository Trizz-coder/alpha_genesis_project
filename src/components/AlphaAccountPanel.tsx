import React, { useEffect, useState } from 'react';
import { LogIn, UserPlus, X } from 'lucide-react';
import {
  fetchAccountsStatus,
  loginAlphaAccount,
  registerAlphaAccount,
  type AlphaUser,
} from '../lib/alphaAuth';

interface AlphaAccountPanelProps {
  open: boolean;
  onClose: () => void;
  onSignedIn: (user: AlphaUser) => void;
}

export const AlphaAccountPanel: React.FC<AlphaAccountPanelProps> = ({ open, onClose, onSignedIn }) => {
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dbConfigured, setDbConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    void fetchAccountsStatus().then((s) => setDbConfigured(s.configured));
  }, [open]);

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const user =
        mode === 'register'
          ? await registerAlphaAccount({ name: name.trim() || undefined, email, password })
          : await loginAlphaAccount({ email, password });
      setPassword('');
      onSignedIn(user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const inputClass =
    'w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true" aria-label="Alpha Genesis account" onClick={onClose}>
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0b1226]" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {mode === 'register' ? 'Create Alpha Genesis account' : 'Sign in to Alpha Genesis'}
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Your account lives on Alpha Genesis (Northwave Automation) — no Google or Firebase needed.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close account panel" className="rounded-lg p-2.5 -m-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="h-4 w-4" />
          </button>
        </div>

        {dbConfigured === false && (
          <div className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            Accounts database not configured yet — add DATABASE_URL in Render Dashboard &gt; alpha-genesis-env
            Environment Group, then redeploy. Until then, sign-up will not save accounts.
          </div>
        )}

        <form onSubmit={(e) => void submit(e)} className="space-y-3">
          {mode === 'register' && (
            <input className={inputClass} placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
          )}
          <input className={inputClass} placeholder="Email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
          <input
            className={inputClass}
            placeholder="Password (8+ characters)"
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
          />
          {error && (
            <div className="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
              {error}
            </div>
          )}
          <button
            type="submit"
            disabled={busy}
            className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-60"
          >
            {mode === 'register' ? <UserPlus className="h-4 w-4" /> : <LogIn className="h-4 w-4" />}
            {busy ? 'Please wait…' : mode === 'register' ? 'Create account' : 'Sign in'}
          </button>
        </form>

        <button
          type="button"
          onClick={() => {
            setMode(mode === 'register' ? 'login' : 'register');
            setError(null);
          }}
          className="mt-4 w-full text-center text-xs font-medium text-sky-700 hover:underline dark:text-sky-400"
        >
          {mode === 'register' ? 'Already have an account? Sign in' : 'New here? Create an account'}
        </button>
      </div>
    </div>
  );
};
