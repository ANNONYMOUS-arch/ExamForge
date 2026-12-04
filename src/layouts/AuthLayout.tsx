import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { AppRoute, ThemeMode } from '../types/domain';
import { BrandMark } from '../components/ui/BrandMark';
import { ThemeToggle } from '../components/ui/ThemeToggle';

interface AuthLayoutProps {
  title: string;
  subtitle: string;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onNavigate: (to: AppRoute) => void;
  children: React.ReactNode;
}

export const AuthLayout: React.FC<AuthLayoutProps> = ({
  title,
  subtitle,
  theme,
  onToggleTheme,
  onNavigate,
  children,
}) => {
  const { isFirebaseConfigured, enterGuestMode } = useAuth();

  const handleContinueAsGuest = () => {
    enterGuestMode();
    onNavigate('/dashboard');
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 flex flex-col">
      <header className="border-b border-slate-200 bg-white pt-[env(safe-area-inset-top)] dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 sm:gap-4 px-4 py-3 sm:py-3.5 sm:px-6">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="min-h-11 inline-flex items-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            <BrandMark />
          </button>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="inline-flex min-h-11 sm:min-h-10 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-slate-600 transition-colors hover:text-slate-900 dark:text-slate-300 dark:hover:text-white whitespace-nowrap"
            >
              <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="sm:hidden">Home</span>
              <span className="hidden sm:inline">Back to Home</span>
            </button>
            <ThemeToggle theme={theme} onToggle={onToggleTheme} />
          </div>
        </div>
      </header>

      <main className="flex-1 px-4 py-6 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-10 lg:py-14">
        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-8 sm:gap-10 lg:grid-cols-12 lg:items-start">
          <div className="lg:col-span-5 lg:pt-4">
            <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
              University Student Access
            </p>
            <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-slate-900 text-balance sm:text-3xl dark:text-slate-50">
              {title}
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              {subtitle}
            </p>

            <div className="mt-6 sm:mt-8 border-t border-slate-200 pt-5 sm:pt-6 dark:border-slate-800">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {isFirebaseConfigured
                  ? 'Abdullahi · No Sign-In Required'
                  : 'Abdullahi · Session-Only Demo Workspace'}
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                {isFirebaseConfigured
                  ? 'Want to explore ExamForge before signing in? Open the Abdullahi demo workspace directly to upload PDFs, generate questions, and export summaries.'
                  : 'Firebase Authentication is not configured for this environment yet. You can jump straight into the Abdullahi demo workspace to upload PDFs, generate questions, and export summaries in temporary browser session storage.'}
              </p>
              <button
                type="button"
                onClick={handleContinueAsGuest}
                className="mt-4 inline-flex min-h-11 sm:min-h-10 w-full sm:w-auto items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {isFirebaseConfigured ? 'Continue to Abdullahi' : 'Abdullahi'}
              </button>
            </div>
          </div>

          <div className="lg:col-span-7">
            <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-8 dark:border-slate-800 dark:bg-slate-900">
              {children}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
