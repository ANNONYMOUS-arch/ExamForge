import React, { useState } from 'react';
import type { AppRoute, AuthActionResult, ThemeMode } from '../types/domain';
import { AuthLayout } from '../layouts/AuthLayout';
import { firebaseAuthService } from '../services/firebase/authService';
import { validatePasswordRecoveryForm } from '../utils/validation';

interface ForgotPasswordPageProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  onNavigate: (to: AppRoute) => void;
}

export const ForgotPasswordPage: React.FC<ForgotPasswordPageProps> = ({
  theme,
  onToggleTheme,
  onNavigate,
}) => {
  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<{ email?: string }>({});
  const [authResponse, setAuthResponse] = useState<AuthActionResult | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setAuthResponse(null);

    const validation = validatePasswordRecoveryForm({ email });
    if (!validation.isValid) {
      setErrors(validation.errors);
      return;
    }

    setErrors({});
    setIsSubmitting(true);
    try {
      const result = await firebaseAuthService.sendPasswordReset(email);
      setAuthResponse(result);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Reset your password"
      subtitle="Enter the university email address associated with your ExamForge profile."
      theme={theme}
      onToggleTheme={onToggleTheme}
      onNavigate={onNavigate}
    >
      <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-50">
        Password Recovery
      </h2>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
        We will prepare a password reset link once Firebase Authentication is connected.
      </p>

      <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
        <div>
          <label
            htmlFor="recovery-email"
            className="block text-sm font-medium text-slate-700 dark:text-slate-200"
          >
            University Email
          </label>
          <input
            id="recovery-email"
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

        {authResponse && (
          <div
            role="status"
            className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
          >
            <p className="font-medium">Password Recovery Unavailable in Public Beta</p>
            <p className="mt-1 text-xs leading-relaxed">{authResponse.message}</p>
          </div>
        )}

        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full min-h-11 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-60 dark:bg-blue-600 dark:hover:bg-blue-500"
        >
          {isSubmitting ? 'Checking...' : 'Request Reset Link'}
        </button>
      </form>

      <div className="mt-6 border-t border-slate-200 pt-5 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-400">
        Remembered your password?{' '}
        <button
          type="button"
          onClick={() => onNavigate('/login')}
          className="font-medium text-blue-700 hover:underline dark:text-blue-400"
        >
          Return to sign in
        </button>
      </div>
    </AuthLayout>
  );
};
