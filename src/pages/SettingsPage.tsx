import React, { useEffect, useState } from 'react';
import { CheckCircle2, HelpCircle, LogIn, LogOut, Moon, RotateCcw, Shield, Sun, User } from 'lucide-react';
import {
  AUTH_PAUSED_NOTICE,
  DEMO_WORKSPACE_NAME,
  isAuthEnabled,
} from '../config/authConfig';
import type {
  AppRoute,
  AuthSessionStatus,
  BackendHealthStatus,
  FreeUsageLimits,
  GlobalSpendingPolicy,
  ServerUsageStatusResponse,
  ThemeMode,
  UserProfile,
} from '../types/domain';
import { validateProfileSettings } from '../utils/validation';
import { ContactDetailsList } from '../components/ui/ContactInfo';

interface SettingsPageProps {
  profile: UserProfile;
  onUpdateProfile: (next: UserProfile) => void;
  theme: ThemeMode;
  onSetTheme: (mode: ThemeMode) => void;
  limits: FreeUsageLimits;
  spendingPolicy: GlobalSpendingPolicy;
  backendHealth: BackendHealthStatus | null;
  serverUsage?: ServerUsageStatusResponse | null;
  authStatus?: AuthSessionStatus;
  authEmail?: string | null;
  isFirebaseClientConfigured?: boolean;
  authEnabled?: boolean;
  onLogout?: () => Promise<void> | void;
  onResetGuestSession?: () => Promise<void> | void;
  onNavigate?: (to: AppRoute) => void;
}

type SettingsSection = 'profile' | 'theme' | 'account' | 'support';

export const SettingsPage: React.FC<SettingsPageProps> = ({
  profile,
  onUpdateProfile,
  theme,
  onSetTheme,
  limits,
  spendingPolicy,
  backendHealth,
  serverUsage,
  authStatus = 'guest',
  authEmail,
  isFirebaseClientConfigured = false,
  authEnabled = isAuthEnabled(),
  onLogout,
  onResetGuestSession,
  onNavigate,
}) => {
  const [activeSection, setActiveSection] = useState<SettingsSection>('profile');

  const [fullName, setFullName] = useState(profile.fullName);
  const [universityName, setUniversityName] = useState(profile.universityName);
  const [faculty, setFaculty] = useState(profile.faculty);
  const [department, setDepartment] = useState(profile.department);
  const [level, setLevel] = useState(profile.level);
  const [errors, setErrors] = useState<{
    fullName?: string;
    universityName?: string;
    faculty?: string;
    department?: string;
  }>({});
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [isResettingGuest, setIsResettingGuest] = useState(false);

  useEffect(() => {
    setFullName(profile.fullName);
    setUniversityName(profile.universityName);
    setFaculty(profile.faculty);
    setDepartment(profile.department);
    setLevel(profile.level);
    setErrors({});
    setSavedFeedback(false);
  }, [profile.id, profile.fullName, profile.universityName, profile.faculty, profile.department, profile.level]);

  const isAuthenticated = authStatus === 'authenticated';
  const displayedEmail = (isAuthenticated ? authEmail : null) || profile.universityEmail;

  const handleSignOut = async () => {
    if (!onLogout) return;
    setIsSigningOut(true);
    try {
      await onLogout();
    } finally {
      setIsSigningOut(false);
    }
  };

  const handleResetGuest = async () => {
    if (!onResetGuestSession || isResettingGuest) return;
    setIsResettingGuest(true);
    try {
      await onResetGuestSession();
    } finally {
      setIsResettingGuest(false);
    }
  };

  const handleProfileSave = (event: React.FormEvent) => {
    event.preventDefault();
    setSavedFeedback(false);

    const validation = validateProfileSettings({
      fullName,
      universityName,
      faculty,
      department,
    });

    if (!validation.isValid) {
      setErrors(validation.errors);
      return;
    }

    setErrors({});
    onUpdateProfile({
      ...profile,
      fullName: fullName.trim(),
      universityName: universityName.trim(),
      faculty: faculty.trim(),
      department: department.trim(),
      level: level.trim() || profile.level,
    });
    setSavedFeedback(true);
  };

  const navButtons: Array<{
    id: SettingsSection;
    label: string;
    Icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'profile', label: 'Profile Settings', Icon: User },
    { id: 'theme', label: 'Theme Preferences', Icon: Sun },
    { id: 'account', label: 'Account & Free Limits', Icon: Shield },
    { id: 'support', label: 'Help & Support', Icon: HelpCircle },
  ];

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Settings Section Navigation */}
      <nav
        aria-label="Settings sections"
        className="grid grid-cols-2 gap-2 lg:col-span-4 lg:flex lg:flex-col lg:gap-1.5 lg:self-start"
      >
        {navButtons.map(({ id, label, Icon }) => {
          const active = activeSection === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveSection(id)}
              aria-current={active ? 'page' : undefined}
              className={`flex min-h-11 sm:min-h-10 items-center gap-2 rounded-lg border px-2.5 sm:px-3 py-2 text-left text-xs leading-snug sm:text-sm font-medium transition-colors lg:border-transparent ${
                active
                  ? 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/60 dark:text-blue-300'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 lg:bg-transparent dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white lg:dark:bg-transparent'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Active Settings Panel */}
      <div className="lg:col-span-8">
        {activeSection === 'profile' && (
          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-50">
              Profile Settings
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Update your academic department and profile details for this temporary browser session.
            </p>

            <form onSubmit={handleProfileSave} noValidate className="mt-6 space-y-4">
              <div>
                <label
                  htmlFor="settings-full-name"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  Full Name
                </label>
                <input
                  id="settings-full-name"
                  type="text"
                  value={fullName}
                  onChange={(e) => {
                    setFullName(e.target.value);
                    setErrors((prev) => ({ ...prev, fullName: undefined }));
                    setSavedFeedback(false);
                  }}
                  className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-base sm:text-sm text-slate-900 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
                />
                {errors.fullName && (
                  <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors.fullName}</p>
                )}
              </div>

              <div>
                <label
                  htmlFor="settings-university"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  University / Institution
                </label>
                <input
                  id="settings-university"
                  type="text"
                  value={universityName}
                  onChange={(e) => {
                    setUniversityName(e.target.value);
                    setErrors((prev) => ({ ...prev, universityName: undefined }));
                    setSavedFeedback(false);
                  }}
                  className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-base sm:text-sm text-slate-900 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
                />
                {errors.universityName && (
                  <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                    {errors.universityName}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="settings-faculty"
                    className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                  >
                    Faculty
                  </label>
                  <input
                    id="settings-faculty"
                    type="text"
                    value={faculty}
                    onChange={(e) => {
                      setFaculty(e.target.value);
                      setErrors((prev) => ({ ...prev, faculty: undefined }));
                      setSavedFeedback(false);
                    }}
                    className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-base sm:text-sm text-slate-900 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
                  />
                  {errors.faculty && (
                    <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors.faculty}</p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="settings-department"
                    className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                  >
                    Department
                  </label>
                  <input
                    id="settings-department"
                    type="text"
                    value={department}
                    onChange={(e) => {
                      setDepartment(e.target.value);
                      setErrors((prev) => ({ ...prev, department: undefined }));
                      setSavedFeedback(false);
                    }}
                    className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-base sm:text-sm text-slate-900 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
                  />
                  {errors.department && (
                    <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                      {errors.department}
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label
                  htmlFor="settings-level"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  Academic Level
                </label>
                <select
                  id="settings-level"
                  value={level}
                  onChange={(e) => {
                    setLevel(e.target.value);
                    setSavedFeedback(false);
                  }}
                  className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-base sm:text-sm text-slate-900 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
                >
                  <option value="100 Level">100 Level</option>
                  <option value="200 Level">200 Level</option>
                  <option value="300 Level">300 Level</option>
                  <option value="400 Level">400 Level</option>
                  <option value="500 Level">500 Level</option>
                  <option value="Postgraduate">Postgraduate</option>
                </select>
              </div>

              {savedFeedback && (
                <div
                  role="status"
                  className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Profile preview updated for this session.</span>
                </div>
              )}

              <div className="pt-2">
                <button
                  type="submit"
                  className="min-h-11 sm:min-h-10 w-full sm:w-auto rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  Save Profile Changes
                </button>
              </div>
            </form>
          </section>
        )}

        {activeSection === 'theme' && (
          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-50">
              Theme Preferences
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              ExamForge defaults to light mode for academic reading clarity and provides a full dark mode for low-light revision.
            </p>

            <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => onSetTheme('light')}
                aria-pressed={theme === 'light'}
                className={`flex flex-col items-start rounded-xl border p-4 text-left transition-colors ${
                  theme === 'light'
                    ? 'border-blue-700 bg-blue-50/70 dark:border-blue-400 dark:bg-blue-950/40'
                    : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:hover:bg-slate-800/60'
                }`}
              >
                <div className="flex w-full items-center justify-between">
                  <Sun className="h-5 w-5 text-amber-500" aria-hidden="true" />
                  <span className="text-xs font-medium text-blue-700 dark:text-blue-400">
                    {theme === 'light' ? 'Active' : 'Select'}
                  </span>
                </div>
                <p className="mt-3 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Light Mode (Default)
                </p>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Crisp neutral paper surface optimized for daytime study.
                </p>
              </button>

              <button
                type="button"
                onClick={() => onSetTheme('dark')}
                aria-pressed={theme === 'dark'}
                className={`flex flex-col items-start rounded-xl border p-4 text-left transition-colors ${
                  theme === 'dark'
                    ? 'border-blue-700 bg-blue-50/70 dark:border-blue-400 dark:bg-blue-950/40'
                    : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:hover:bg-slate-800/60'
                }`}
              >
                <div className="flex w-full items-center justify-between">
                  <Moon className="h-5 w-5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                  <span className="text-xs font-medium text-blue-700 dark:text-blue-400">
                    {theme === 'dark' ? 'Active' : 'Select'}
                  </span>
                </div>
                <p className="mt-3 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Dark Mode
                </p>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Reduced-glare deep slate canvas for evening exam revision.
                </p>
              </button>
            </div>
          </section>
        )}

        {activeSection === 'account' && (
          <section className="space-y-6">
            <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-50">
                Account &amp; Integration Status
              </h2>
              <dl className="mt-4 divide-y divide-slate-200 text-sm dark:divide-slate-800">
                <div className="flex flex-col gap-1 py-3 sm:flex-row sm:justify-between sm:gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Account Mode</dt>
                  <dd
                    className={`font-medium ${
                      isAuthenticated
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {isAuthenticated
                      ? 'Authenticated Account'
                      : `${DEMO_WORKSPACE_NAME} (Private Demo Session)`}
                  </dd>
                </div>
                <div className="flex flex-col gap-1 py-3 sm:flex-row sm:justify-between sm:gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">
                    {isAuthenticated ? 'Account Email' : 'Demo Workspace Email'}
                  </dt>
                  <dd className="font-medium text-slate-900 break-all sm:break-normal dark:text-slate-100">
                    {displayedEmail || 'Not set'}
                  </dd>
                </div>
                <div className="flex flex-col gap-1 py-3 sm:flex-row sm:justify-between sm:gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Firebase Authentication</dt>
                  <dd
                    className={`font-medium ${
                      isAuthenticated || (isFirebaseClientConfigured && backendHealth?.firebaseAdminConfigured)
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {isAuthenticated
                      ? 'Signed In (Firebase Auth)'
                      : !authEnabled
                        ? 'Temporarily Paused (Demo Workspace Active)'
                        : isFirebaseClientConfigured
                          ? backendHealth?.firebaseAdminConfigured
                            ? 'Configured (Using Demo Workspace)'
                            : 'Client Configured (Demo Workspace Active)'
                          : backendHealth?.firebaseAdminConfigured
                            ? 'Server Configured (Client Pending)'
                            : 'Not active yet (Demo Workspace)'}
                  </dd>
                </div>
                <div className="flex flex-col gap-1 py-3 sm:flex-row sm:justify-between sm:gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Server-Side Gemini AI</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100">
                    {backendHealth?.geminiConfigured
                      ? `Connected (${backendHealth.geminiModel ?? 'gemini-4-hydrogen'})`
                      : `API key missing on server (${backendHealth?.geminiModel ?? 'gemini-4-hydrogen'})`}
                  </dd>
                </div>
                <div className="flex flex-col gap-1 py-3 sm:flex-row sm:justify-between sm:gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Persistence &amp; Cloud Sync</dt>
                  <dd
                    className={`font-medium ${
                      serverUsage?.persistenceMode === 'firebase_ready' ||
                      backendHealth?.persistenceMode === 'firebase_ready'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {isAuthenticated &&
                    (serverUsage?.persistenceMode === 'firebase_ready' ||
                      backendHealth?.persistenceMode === 'firebase_ready')
                      ? `Cloud Persistence Active (Firestore) · ${serverUsage?.monthKey ?? 'UTC month'}`
                      : !isAuthenticated &&
                          (serverUsage?.persistenceMode === 'firebase_ready' ||
                            backendHealth?.persistenceMode === 'firebase_ready')
                        ? `Private Guest Session (Isolated Persistence · 24h TTL) · ${serverUsage?.monthKey ?? 'UTC month'}`
                        : `Private Guest Session (Active Server Session · 24h TTL) · ${serverUsage?.monthKey ?? 'UTC month'}`}
                  </dd>
                </div>
              </dl>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isAuthenticated
                    ? serverUsage?.persistenceMode === 'firebase_ready' ||
                      backendHealth?.persistenceMode === 'firebase_ready'
                      ? 'Extracted PDF text, question sets, verifications, and summaries sync privately to Firestore (raw binary PDFs remain browser-session-only). Signing out clears private in-memory state.'
                      : 'Signing out clears private session records from memory and returns to the sign-in screen.'
                    : !authEnabled
                      ? `${AUTH_PAUSED_NOTICE} Your documents, question sets, and summaries are isolated to this private guest session and expire after 24 hours of inactivity.`
                      : `${DEMO_WORKSPACE_NAME} demo workspace stores your uploads and generated sets privately in your active guest session.`}
                </p>
                <div className="flex flex-wrap items-center gap-2.5">
                  {isAuthenticated && onLogout ? (
                    <button
                      type="button"
                      onClick={handleSignOut}
                      disabled={isSigningOut}
                      className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-medium text-red-700 transition-colors hover:bg-red-50 disabled:opacity-60 dark:border-red-900/60 dark:bg-slate-950 dark:text-red-400 dark:hover:bg-red-950/40 whitespace-nowrap"
                    >
                      <LogOut className="h-4 w-4" aria-hidden="true" />
                      <span>{isSigningOut ? 'Signing Out...' : 'Sign Out'}</span>
                    </button>
                  ) : (
                    <>
                      {!isAuthenticated && onResetGuestSession && (
                        <button
                          type="button"
                          onClick={handleResetGuest}
                          disabled={isResettingGuest}
                          className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          <RotateCcw className="h-4 w-4" aria-hidden="true" />
                          <span>{isResettingGuest ? 'Resetting Session...' : 'Reset Demo Session'}</span>
                        </button>
                      )}
                      {authEnabled && onNavigate && (
                        <button
                          type="button"
                          onClick={() => onNavigate('/login')}
                          className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          <LogIn className="h-4 w-4" aria-hidden="true" />
                          <span>Sign In / Create Account</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-50">
                Configured Free Student Limits ({limits.planName})
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                These thresholds are defined in server policy configuration and reset monthly in UTC.
              </p>
              <dl className="mt-4 divide-y divide-slate-200 text-sm dark:divide-slate-800">
                <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <dt className="text-slate-600 dark:text-slate-300">Monthly PDF uploads</dt>
                  <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    {serverUsage && typeof serverUsage.usage.uploadsUsed === 'number'
                      ? `${serverUsage.usage.uploadsUsed} / ${limits.maxMonthlyPdfUploads} used · ${serverUsage.usage.uploadsRemaining ?? Math.max(0, limits.maxMonthlyPdfUploads - serverUsage.usage.uploadsUsed)} left`
                      : `${limits.maxMonthlyPdfUploads} / month`}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <dt className="text-slate-600 dark:text-slate-300">Monthly AI generations</dt>
                  <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    {serverUsage
                      ? `${serverUsage.usage.generationsUsed} / ${limits.maxMonthlyGenerations} used · ${serverUsage.usage.generationsRemaining} left`
                      : `${limits.maxMonthlyGenerations} / month`}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <dt className="text-slate-600 dark:text-slate-300">Monthly AI verifications</dt>
                  <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    {serverUsage
                      ? `${serverUsage.usage.verificationsUsed} / ${limits.maxMonthlyVerifications} used · ${serverUsage.usage.verificationsRemaining} left`
                      : `${limits.maxMonthlyVerifications} / month`}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <dt className="text-slate-600 dark:text-slate-300">Monthly smart summaries</dt>
                  <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    {serverUsage
                      ? `${serverUsage.usage.summariesUsed} / ${limits.maxMonthlySummaries} used · ${serverUsage.usage.summariesRemaining} left`
                      : `${limits.maxMonthlySummaries} / month`}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <dt className="text-slate-600 dark:text-slate-300">Max sections per summary</dt>
                  <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    {limits.maxSummarySections} max
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <dt className="text-slate-600 dark:text-slate-300">Max summary output tokens</dt>
                  <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    {limits.maxSummaryOutputTokens.toLocaleString()} tokens
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <dt className="text-slate-600 dark:text-slate-300">OBJ questions per generation</dt>
                  <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    {limits.maxObjQuestionsPerGeneration} max
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <dt className="text-slate-600 dark:text-slate-300">Theory questions per generation</dt>
                  <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    {limits.maxTheoryQuestionsPerGeneration} max
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <dt className="text-slate-600 dark:text-slate-300">Saved question sets</dt>
                  <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    {limits.maxSavedQuestionSets} max
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <dt className="text-slate-600 dark:text-slate-300">Server rate limit</dt>
                  <dd className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    {spendingPolicy.perUserRequestsPerMinute} req / min
                  </dd>
                </div>
              </dl>
            </div>
          </section>
        )}

        {activeSection === 'support' && (
          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-50">
              Help & Support
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Guidance for university students using the {DEMO_WORKSPACE_NAME} demo workspace on ExamForge.
            </p>

            <div className="mt-6 space-y-5 border-t border-slate-200 pt-5 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  What is active in the {DEMO_WORKSPACE_NAME} demo workspace?
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                  Students can upload text-based course PDFs, extract page-by-page text, generate grounded Objective (A–D) and Theory &amp; Essay questions, verify answers against extracted pages, and build downloadable Smart PDF Summaries across five study formats.
                </p>
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  How is my study data stored right now?
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                  {isAuthenticated &&
                  (serverUsage?.persistenceMode === 'firebase_ready' ||
                    backendHealth?.persistenceMode === 'firebase_ready')
                    ? 'Your signed-in account stores document metadata, chunked extracted PDF text, OBJ & Theory question sets, verification results, and Smart PDF Summaries privately in Firestore across sessions and devices. Original binary PDF files stay browser-session-only.'
                    : `In the ${DEMO_WORKSPACE_NAME} demo workspace, each visitor receives a cryptographically unique, private guest session backed by server-enforced isolation and a 24-hour inactivity expiration. Your extracted text, question sets, verifications, and summaries persist across page refreshes without interfering with other visitors, while demo preview items stay read-only and excluded from your limits.`}
                </p>
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Supported Academic Departments
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                  ExamForge supports text-based course PDFs across Engineering, Computer Science, Law, Economics, Medical Sciences, and Humanities.
                </p>
              </div>
              <div className="border-t border-slate-200 pt-5 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Contact Support
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                  Need assistance with ExamForge or institutional access? Reach out directly via phone or email.
                </p>
                <ContactDetailsList variant="directory" className="mt-3" />
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
