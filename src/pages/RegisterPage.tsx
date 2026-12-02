import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import type { AppRoute, AuthActionResult, ThemeMode } from '../types/domain';
import { AuthLayout } from '../layouts/AuthLayout';
import { validateRegistrationForm } from '../utils/validation';

interface RegisterPageProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  onNavigate: (to: AppRoute) => void;
}

export const RegisterPage: React.FC<RegisterPageProps> = ({
  theme,
  onToggleTheme,
  onNavigate,
}) => {
  const { registerWithEmail, isFirebaseConfigured } = useAuth();
  const [fullName, setFullName] = useState('');
  const [universityEmail, setUniversityEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errors, setErrors] = useState<{
    fullName?: string;
    universityEmail?: string;
    password?: string;
    confirmPassword?: string;
  }>({});
  const [authResponse, setAuthResponse] = useState<AuthActionResult | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setAuthResponse(null);

    const validation = validateRegistrationForm({
      fullName,
      universityEmail,
      password,
      confirmPassword,
    });
    if (!validation.isValid) {
      setErrors(validation.errors);
      return;
    }

    setErrors({});
    setIsSubmitting(true);
    try {
      const result = await registerWithEmail({
        fullName,
        universityEmail,
        password,
      });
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
      title="Create your student account"
      subtitle="Register with your university email to prepare for departmental exam generation and saved practice sets."
      theme={theme}
      onToggleTheme={onToggleTheme}
      onNavigate={onNavigate}
    >
      <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-50">
        Student Registration
      </h2>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
        Complete all required fields below.
      </p>

      {!isFirebaseConfigured && !authResponse && (
        <div
          role="status"
          className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <p className="font-medium">Firebase Authentication Not Configured</p>
          <p className="mt-1 text-xs leading-relaxed">
            Client Firebase credentials are not configured yet. Use &ldquo;Open Beta Workspace&rdquo; to work in guest mode without creating an account.
          </p>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
        <div>
          <label
            htmlFor="register-full-name"
            className="block text-sm font-medium text-slate-700 dark:text-slate-200"
          >
            Full Name
          </label>
          <input
            id="register-full-name"
            type="text"
            autoComplete="name"
            value={fullName}
            onChange={(e) => {
              setFullName(e.target.value);
              setErrors((prev) => ({ ...prev, fullName: undefined }));
            }}
            placeholder="e.g. Amina Bello"
            className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
          />
          {errors.fullName && (
            <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
              {errors.fullName}
            </p>
          )}
        </div>

        <div>
          <label
            htmlFor="register-email"
            className="block text-sm font-medium text-slate-700 dark:text-slate-200"
          >
            University Email
          </label>
          <input
            id="register-email"
            type="email"
            autoComplete="email"
            value={universityEmail}
            onChange={(e) => {
              setUniversityEmail(e.target.value);
              setErrors((prev) => ({ ...prev, universityEmail: undefined }));
            }}
            placeholder="student@university.edu"
            className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
          />
          {errors.universityEmail && (
            <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
              {errors.universityEmail}
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="register-password"
              className="block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Password
            </label>
            <input
              id="register-password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setErrors((prev) => ({ ...prev, password: undefined }));
              }}
              placeholder="8+ chars, letters & digits"
              className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
            />
            {errors.password && (
              <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
                {errors.password}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="register-confirm-password"
              className="block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Confirm Password
            </label>
            <input
              id="register-confirm-password"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                setErrors((prev) => ({ ...prev, confirmPassword: undefined }));
              }}
              placeholder="Re-enter password"
              className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
            />
            {errors.confirmPassword && (
              <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
                {errors.confirmPassword}
              </p>
            )}
          </div>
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
                ? 'Account Created'
                : authResponse.code === 'FIREBASE_NOT_CONNECTED'
                  ? 'Firebase Authentication Not Configured'
                  : 'Registration Failed'}
            </p>
            <p className="mt-1 text-xs leading-relaxed">{authResponse.message}</p>
          </div>
        )}

        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full min-h-11 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-60 dark:bg-blue-600 dark:hover:bg-blue-500"
        >
          {isSubmitting ? 'Creating account...' : 'Register Account'}
        </button>
      </form>

      <div className="mt-6 border-t border-slate-200 pt-5 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-400">
        Already have an account?{' '}
        <button
          type="button"
          onClick={() => onNavigate('/login')}
          className="font-medium text-blue-700 hover:underline dark:text-blue-400"
        >
          Sign in instead
        </button>
      </div>
    </AuthLayout>
  );
};
