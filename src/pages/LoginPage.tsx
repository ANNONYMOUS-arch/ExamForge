import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import type { AppRoute, AuthActionResult, ThemeMode } from '../types/domain';
import { AuthLayout } from '../layouts/AuthLayout';
import { validateLoginForm } from '../utils/validation';

interface LoginPageProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  onNavigate: (to: AppRoute) => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({
  theme,
  onToggleTheme,
  onNavigate,
}) => {
  const { loginWithEmail, isFirebaseConfigured } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [authResponse, setAuthResponse] = useState<AuthActionResult | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setAuthResponse(null);

    const validation = validateLoginForm({ email, password });
    if (!validation.isValid) {
      setErrors(validation.errors);
      return;
    }

    setErrors({});
    setIsSubmitting(true);
    try {
      const result = await loginWithEmail({ email, password });
      setAuthResponse(result);
      if (result.code === 'OK') {
        onNavigate('/dashboard');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Sign in to ExamForge"
      subtitle="Access your university course PDFs, generated objective and theory sets, and revision library."
      theme={theme}
      onToggleTheme={onToggleTheme}
      onNavigate={onNavigate}
    >
      <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-50">
        Student Sign In
      </h2>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
        Enter your university email and password.
      </p>

      {!isFirebaseConfigured && !authResponse && (
        <div
          role="status"
          className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <p className="font-medium">Firebase Authentication Not Configured</p>
          <p className="mt-1 text-xs leading-relaxed">
            Client Firebase credentials are not configured yet. Use &ldquo;Open Beta Workspace&rdquo; to continue in guest mode without signing in.
          </p>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
        <div>
          <label
            htmlFor="login-email"
            className="block text-sm font-medium text-slate-700 dark:text-slate-200"
          >
            University Email
          </label>
          <input
            id="login-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setErrors((prev) => ({ ...prev, email: undefined }));
            }}
            placeholder="student@university.edu"
            className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
          />
          {errors.email && (
            <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
              {errors.email}
            </p>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="login-password"
              className="block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Password
            </label>
            <button
              type="button"
              onClick={() => onNavigate('/forgot-password')}
              className="inline-flex min-h-9 items-center text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
            >
              Forgot password?
            </button>
          </div>
          <input
            id="login-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setErrors((prev) => ({ ...prev, password: undefined }));
            }}
            placeholder="Minimum 8 characters"
            className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
          />
          {errors.password && (
            <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
              {errors.password}
            </p>
          )}
        </div>

        {authResponse && (
          <div
            role={authResponse.code === 'OK' ? 'status' : 'alert'}
            className={
              authResponse.code === 'OK'
                ? 'rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200'
                : authResponse.code === 'FIREBASE_NOT_CONNECTED'
                  ? 'rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200'
                  : 'rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200'
            }
          >
            <p className="font-medium">
              {authResponse.code === 'OK'
                ? 'Signed In'
                : authResponse.code === 'FIREBASE_NOT_CONNECTED'
                  ? 'Firebase Authentication Not Connected'
                  : 'Sign In Failed'}
            </p>
            <p className="mt-1 text-xs leading-relaxed">{authResponse.message}</p>
          </div>
        )}

        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full min-h-11 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-60 dark:bg-blue-600 dark:hover:bg-blue-500"
        >
          {isSubmitting ? 'Signing in...' : 'Sign In'}
        </button>
      </form>

      <div className="mt-6 border-t border-slate-200 pt-5 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-400">
        Need a student account?{' '}
        <button
          type="button"
          onClick={() => onNavigate('/register')}
          className="font-medium text-blue-700 hover:underline dark:text-blue-400"
        >
          Create an account
        </button>
      </div>
    </AuthLayout>
  );
};
