import { useState, type FormEvent } from 'react';
import { KeyRound, LogOut } from 'lucide-react';
import { api } from '../api';
import type { UserProfile } from '../types';

interface Props {
  user: UserProfile;
  onChanged: (user: UserProfile) => void;
  onSignOut: () => void;
}

const inputClass =
  'w-full px-3.5 py-2.5 rounded-lg border border-stone-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600';

/**
 * Shown right after sign-in when the account still has a password someone else chose
 * (first sign-in of a family account, or after an admin reset). It cannot be dismissed:
 * the only ways out are choosing a new password or signing out.
 */
export function ForcePasswordChangeModal({ user, onChanged, onSignOut }: Props) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 8) {
      setError('Your new password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('The two new passwords do not match.');
      return;
    }
    if (newPassword === currentPassword) {
      setError('Please choose a new password that is different from the old one.');
      return;
    }
    setLoading(true);
    try {
      await api.changePassword({ currentPassword, newPassword });
      onChanged({ ...user, mustChangePassword: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change your password.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="force-pw-title"
    >
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-stone-200 p-7">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-10 h-10 rounded-xl bg-emerald-700 text-white flex items-center justify-center shadow-xs">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h2 id="force-pw-title" className="text-lg font-semibold text-stone-900">
              Welcome, {user.displayName}! Choose your own password
            </h2>
            <p className="text-xs text-stone-500">
              You signed in with a temporary password. Please pick a new one before continuing.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="block text-sm font-medium text-stone-700 mb-1" htmlFor="force-current-pw">
              Temporary password (the one you just used)
            </label>
            <input
              id="force-current-pw"
              type="password"
              autoComplete="current-password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-stone-700 mb-1" htmlFor="force-new-pw">
              New password (at least 8 characters)
            </label>
            <input
              id="force-new-pw"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-stone-700 mb-1" htmlFor="force-confirm-pw">
              Repeat new password
            </label>
            <input
              id="force-confirm-pw"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className={inputClass}
            />
          </div>

          {error && (
            <div role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-medium text-sm cursor-pointer"
          >
            {loading ? 'Saving…' : 'Save new password'}
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="w-full py-2 rounded-lg text-stone-500 hover:bg-stone-100 text-sm flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogOut className="w-4 h-4" /> Sign out instead
          </button>
        </form>
      </div>
    </div>
  );
}
