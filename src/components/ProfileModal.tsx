import { useState } from 'react';
import { Check, Loader2, LogOut, ShieldCheck, User, X } from 'lucide-react';
import { authSession, history, progress, watchlist, type UserProfile } from '../lib/storage';

interface ProfileModalProps {
  open: boolean;
  user: UserProfile | null;
  onClose: () => void;
  onAuthChange: (user: UserProfile | null) => void;
}

export function ProfileModal({ open, user, onClose, onAuthChange }: ProfileModalProps) {
  const [username, setUsername] = useState('');
  const [passcode, setPasscode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await authSession.login(username, passcode);
      if (!res.ok || !res.user) {
        setError(res.error || 'Could not sign in');
        return;
      }
      onAuthChange(res.user);
      setPasscode('');
      onClose();
    } catch {
      setError('Connection failed. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    setBusy(true);
    await authSession.logout();
    onAuthChange(null);
    setBusy(false);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="glass-strong w-full max-w-md rounded-3xl p-6"
        role="dialog"
        aria-modal="true"
        aria-label="Viewer Profile"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary-main/20 text-primary-light">
              <User size={19} />
            </span>
            <div>
              <h2 className="font-title text-[1.45rem] tracking-[0.06em] text-white">
                {user ? user.displayName : 'Viewer Profile'}
              </h2>
              <p className="text-[0.72rem] text-text-dim">
                {user ? 'Cloud session sync active' : 'Sign in or create a profile to sync across devices'}
              </p>
            </div>
          </div>
          <button type="button" className="icon-btn !h-9 !w-9" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        {user ? (
          <div className="mt-5 space-y-4">
            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
                <p className="font-title text-[1.4rem] text-white">{watchlist.all().length}</p>
                <p className="text-[0.68rem] text-text-dim">My List</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
                <p className="font-title text-[1.4rem] text-white">{progress.list().length}</p>
                <p className="text-[0.68rem] text-text-dim">In Progress</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
                <p className="font-title text-[1.4rem] text-white">{history.all().length}</p>
                <p className="text-[0.68rem] text-text-dim">Watched</p>
              </div>
            </div>

            <div className="flex items-center gap-2 rounded-2xl border border-emerald-400/25 bg-emerald-500/10 px-3.5 py-2.5 text-[0.76rem] text-emerald-200">
              <ShieldCheck size={16} className="shrink-0" />
              Signed in as @{user.username} — watchlist & playback resume sync automatically.
            </div>

            <button
              type="button"
              onClick={() => void handleLogout()}
              disabled={busy}
              className="btn btn-ghost w-full justify-center text-brand-red"
            >
              <LogOut size={15} /> Sign out
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void submit(e)} className="mt-5 space-y-3.5">
            <div>
              <label className="mb-1 block text-[0.72rem] font-medium text-text-muted">Username</label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={32}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. vivek"
                className="w-full rounded-xl border border-white/12 bg-white/[0.05] px-3.5 py-2.5 text-sm text-white outline-none focus:border-primary-main"
              />
            </div>
            <div>
              <label className="mb-1 block text-[0.72rem] font-medium text-text-muted">Passcode (min 4 chars)</label>
              <input
                type="password"
                required
                minLength={4}
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="••••"
                className="w-full rounded-xl border border-white/12 bg-white/[0.05] px-3.5 py-2.5 text-sm text-white outline-none focus:border-primary-main"
              />
            </div>
            {error ? <p className="text-[0.76rem] text-brand-red">{error}</p> : null}
            <button type="submit" disabled={busy} className="btn btn-primary w-full justify-center">
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
              Continue / Create Profile
            </button>
            <p className="text-center text-[0.68rem] text-text-dim">
              Existing username signs in; new username creates a synced profile immediately.
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
