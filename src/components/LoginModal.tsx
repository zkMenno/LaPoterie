import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Home, KeyRound, Lock, Mail, Sparkles, X } from 'lucide-react';
import { api, type AuthProviders } from '../api';
import type { UserProfile } from '../types';

interface Props {
  onSuccess: (user: UserProfile) => void;
  onClose: () => void;
  initialNotice?: string | null;
  resetToken?: string | null;
}

type Mode = 'password' | 'magic' | 'forgot' | 'reset';

export function LoginModal({ onSuccess, onClose, initialNotice = null, resetToken = null }: Props) {
  const [mode, setMode] = useState<Mode>(resetToken ? 'reset' : 'password');
  const [providers, setProviders] = useState<AuthProviders>({
    google: { enabled: false },
    email: { enabled: false },
  });

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [error, setError] = useState<string | null>(initialNotice);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api.authProviders()
      .then(setProviders)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (resetToken) setMode('reset');
  }, [resetToken]);

  useEffect(() => {
    if (initialNotice) setError(initialNotice);
  }, [initialNotice]);

  async function handlePasswordSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      const { user } = await api.login(identifier, password);
      onSuccess(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleMagicSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      await api.requestMagicLink(emailInput.trim());
      setInfo('If an account exists for that email, we sent a one-time sign-in link (valid 15 minutes).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send sign-in link');
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      await api.requestPasswordReset(emailInput.trim());
      setInfo('If an account exists for that email, we sent a password reset link (valid 15 minutes).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send password reset email');
    } finally {
      setLoading(false);
    }
  }

  async function handleResetSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (!resetToken) {
      setError('Missing password reset token.');
      return;
    }
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.resetPasswordWithToken(resetToken, newPassword);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset password');
    } finally {
      setLoading(false);
    }
  }

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
    setInfo(null);
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-stone-200 p-7 relative">
        <button
          onClick={onClose}
          aria-label="Close sign in"
          className="absolute top-4 right-4 p-1.5 rounded-lg text-stone-400 hover:bg-stone-100 hover:text-stone-700 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-3 mb-5">
          <div className="w-10 h-10 rounded-xl bg-emerald-700 text-white flex items-center justify-center shadow-xs">
            <Home className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-stone-900">
              {mode === 'reset'
                ? 'Choose a New Password'
                : mode === 'magic'
                  ? 'Sign in with Magic Link'
                  : mode === 'forgot'
                    ? 'Reset Password'
                    : 'Sign in to Design'}
            </h2>
            <p className="text-xs text-stone-500">
              {mode === 'reset'
                ? 'Set a new password for your La Poterie account'
                : 'Edit your own home & save your camera preferences'}
            </p>
          </div>
        </div>

        {/* Priority 1: Google OAuth (shown only when configured) */}
        {mode === 'password' && providers.google.enabled && (
          <div className="mb-4 space-y-3">
            <a
              href="/api/auth/google"
              className="w-full py-2.5 px-4 rounded-lg border border-stone-300 bg-white hover:bg-stone-50 text-stone-800 font-medium text-sm flex items-center justify-center gap-2.5 transition shadow-2xs"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                />
                <path
                  fill="#34A853"
                  d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 000 10.76l3.98-3.09z"
                />
                <path
                  fill="#EA4335"
                  d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                />
              </svg>
              Continue with Google
            </a>
            <div className="relative flex items-center justify-center">
              <div className="border-t border-stone-200 w-full" />
              <span className="bg-white px-2.5 text-[11px] uppercase tracking-wider text-stone-400">
                or
              </span>
              <div className="border-t border-stone-200 w-full" />
            </div>
          </div>
        )}

        {/* Password Login Form */}
        {mode === 'password' && (
          <form onSubmit={handlePasswordSubmit} className="space-y-3.5">
            <div>
              <label className="block text-sm font-medium text-stone-700 mb-1" htmlFor="identifier">
                Name or email
              </label>
              <input
                id="identifier"
                type="text"
                autoComplete="username"
                autoFocus
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="menno, joscelyne, tim, chloe, or email"
                className="w-full px-3.5 py-2.5 rounded-lg border border-stone-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-sm font-medium text-stone-700" htmlFor="password">
                  Password
                </label>
                {providers.email.enabled && (
                  <button
                    type="button"
                    onClick={() => switchMode('forgot')}
                    className="text-xs text-emerald-700 hover:underline cursor-pointer"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-stone-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600"
              />
            </div>

            {error && (
              <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-medium text-sm flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <Lock className="w-4 h-4" />
              {loading ? 'Signing in…' : 'Sign in'}
            </button>

            {providers.email.enabled && (
              <button
                type="button"
                onClick={() => switchMode('magic')}
                className="w-full py-2 px-4 rounded-lg border border-stone-200 hover:bg-stone-50 text-stone-700 font-medium text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-emerald-700" />
                Email me a magic sign-in link
              </button>
            )}
          </form>
        )}

        {/* Magic Link Form */}
        {mode === 'magic' && (
          <form onSubmit={handleMagicSubmit} className="space-y-3.5">
            <div>
              <label className="block text-sm font-medium text-stone-700 mb-1" htmlFor="magic-email">
                Account email
              </label>
              <input
                id="magic-email"
                type="email"
                autoFocus
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="you@example.com"
                className="w-full px-3.5 py-2.5 rounded-lg border border-stone-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600"
              />
            </div>

            {error && (
              <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {error}
              </div>
            )}
            {info && (
              <div className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                {info}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-medium text-sm flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <Mail className="w-4 h-4" />
              {loading ? 'Sending…' : 'Send Magic Sign-In Link'}
            </button>

            <button
              type="button"
              onClick={() => switchMode('password')}
              className="w-full text-xs text-stone-500 hover:text-stone-800 flex items-center justify-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to password sign-in
            </button>
          </form>
        )}

        {/* Forgot Password Form */}
        {mode === 'forgot' && (
          <form onSubmit={handleForgotSubmit} className="space-y-3.5">
            <div>
              <label className="block text-sm font-medium text-stone-700 mb-1" htmlFor="forgot-email">
                Account email
              </label>
              <input
                id="forgot-email"
                type="email"
                autoFocus
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="you@example.com"
                className="w-full px-3.5 py-2.5 rounded-lg border border-stone-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600"
              />
            </div>

            {error && (
              <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {error}
              </div>
            )}
            {info && (
              <div className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                {info}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-medium text-sm flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <Mail className="w-4 h-4" />
              {loading ? 'Sending…' : 'Send Password Reset Link'}
            </button>

            <button
              type="button"
              onClick={() => switchMode('password')}
              className="w-full text-xs text-stone-500 hover:text-stone-800 flex items-center justify-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to sign-in
            </button>
          </form>
        )}

        {/* Reset Password with Token Form */}
        {mode === 'reset' && (
          <form onSubmit={handleResetSubmit} className="space-y-3.5">
            <div>
              <label className="block text-sm font-medium text-stone-700 mb-1" htmlFor="reset-new-pw">
                New password (min 8 characters)
              </label>
              <input
                id="reset-new-pw"
                type="password"
                autoComplete="new-password"
                autoFocus
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-stone-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-stone-700 mb-1" htmlFor="reset-confirm-pw">
                Confirm new password
              </label>
              <input
                id="reset-confirm-pw"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-stone-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600"
              />
            </div>

            {error && (
              <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-medium text-sm flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              {loading ? 'Updating…' : 'Set New Password & Sign In'}
            </button>
          </form>
        )}

        <p className="mt-5 text-xs text-stone-400 text-center">
          Visitors can explore &amp; walk through both homes without signing in.
        </p>
      </div>
    </div>
  );
}
