import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  FileText,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  UserCheck,
  X,
} from 'lucide-react';
import type { AppRoute, ThemeMode, UserProfile } from '../types/domain';
import { BrandMark } from '../components/ui/BrandMark';
import { ThemeToggle } from '../components/ui/ThemeToggle';
import { getInitials } from '../utils/formatters';

interface AppShellProps {
  currentRoute: AppRoute;
  pageTitle: string;
  pageSubtitle?: string;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onNavigate: (to: AppRoute) => void;
  profile: UserProfile;
  headerAction?: React.ReactNode;
  children: React.ReactNode;
}

interface NavItem {
  route: AppRoute;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}

const WORKSPACE_NAV_ITEMS: NavItem[] = [
  { route: '/dashboard', label: 'Dashboard', Icon: LayoutDashboard },
  { route: '/documents', label: 'PDF Documents', Icon: FileText },
  { route: '/library', label: 'Question Library', Icon: BookOpen },
  { route: '/settings', label: 'Settings', Icon: Settings },
];

export const AppShell: React.FC<AppShellProps> = ({
  currentRoute,
  pageTitle,
  pageSubtitle,
  theme,
  onToggleTheme,
  onNavigate,
  profile,
  headerAction,
  children,
}) => {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        profileMenuRef.current &&
        !profileMenuRef.current.contains(event.target as Node)
      ) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleNavClick = (to: AppRoute) => {
    setMobileNavOpen(false);
    setProfileMenuOpen(false);
    onNavigate(to);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 lg:flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-slate-200 lg:bg-white dark:lg:border-slate-800 dark:lg:bg-slate-900">
        <div className="flex h-16 items-center border-b border-slate-200 px-6 dark:border-slate-800">
          <button
            type="button"
            onClick={() => handleNavClick('/')}
            className="rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            <BrandMark />
          </button>
        </div>

        <nav aria-label="Workspace navigation" className="flex-1 space-y-1 px-3 py-5">
          {WORKSPACE_NAV_ITEMS.map(({ route, label, Icon }) => {
            const active = currentRoute === route;
            return (
              <button
                key={route}
                type="button"
                onClick={() => handleNavClick(route)}
                aria-current={active ? 'page' : undefined}
                className={`flex w-full min-h-10 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 space-y-3 dark:border-slate-800">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            <p className="font-medium text-slate-800 dark:text-slate-200">
              {profile.department}
            </p>
            <p className="mt-0.5 truncate">{profile.universityName}</p>
          </div>
          <button
            type="button"
            onClick={() => handleNavClick('/')}
            className="flex w-full min-h-10 items-center gap-2.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Home className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Landing Overview</span>
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/50"
            aria-hidden="true"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside
            aria-label="Mobile workspace navigation"
            className="relative flex h-full w-72 max-w-[85vw] flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4 dark:border-slate-800">
              <BrandMark />
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation menu"
                className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <nav className="flex-1 space-y-1 px-3 py-4">
              {WORKSPACE_NAV_ITEMS.map(({ route, label, Icon }) => {
                const active = currentRoute === route;
                return (
                  <button
                    key={route}
                    type="button"
                    onClick={() => handleNavClick(route)}
                    aria-current={active ? 'page' : undefined}
                    className={`flex w-full min-h-11 items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                        : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </nav>

            <div className="border-t border-slate-200 p-4 space-y-2 dark:border-slate-800">
              <button
                type="button"
                onClick={() => handleNavClick('/')}
                className="flex w-full min-h-11 items-center gap-2.5 rounded-lg border border-slate-200 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Home className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Landing Overview</span>
              </button>
              <button
                type="button"
                onClick={() => handleNavClick('/login')}
                className="flex w-full min-h-11 items-center gap-2.5 rounded-lg px-3.5 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Authentication Pages</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex h-14 items-center justify-between gap-3 px-4 sm:h-16 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation menu"
                aria-expanded={mobileNavOpen}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 lg:hidden dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 shrink-0"
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </button>
              <div className="min-w-0">
                <h1 className="truncate font-display text-base font-semibold text-slate-900 sm:text-lg dark:text-slate-50">
                  {pageTitle}
                </h1>
                {pageSubtitle && (
                  <p className="hidden truncate text-xs text-slate-500 sm:block dark:text-slate-400">
                    {pageSubtitle}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {headerAction && <div className="hidden sm:block">{headerAction}</div>}
              <ThemeToggle theme={theme} onToggle={onToggleTheme} />

              <div className="relative" ref={profileMenuRef}>
                <button
                  type="button"
                  onClick={() => setProfileMenuOpen((prev) => !prev)}
                  aria-expanded={profileMenuOpen}
                  aria-haspopup="menu"
                  aria-label="Student profile menu"
                  className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-md bg-blue-700 text-xs font-semibold text-white dark:bg-blue-600">
                    {getInitials(profile.fullName)}
                  </span>
                  <span className="hidden max-w-28 truncate md:inline">
                    {profile.fullName}
                  </span>
                  <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden="true" />
                </button>

                {profileMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-2 w-64 rounded-xl border border-slate-200 bg-white p-2 shadow-sm dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="border-b border-slate-200 px-3 py-2.5 dark:border-slate-800">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-50">
                        {profile.fullName}
                      </p>
                      <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                        {profile.universityEmail}
                      </p>
                      <p className="mt-1 text-xs text-blue-700 dark:text-blue-400">
                        Demo Student Preview
                      </p>
                    </div>
                    <div className="py-1">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => handleNavClick('/settings')}
                        className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <UserCheck className="h-4 w-4" aria-hidden="true" />
                        <span>Profile & Settings</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => handleNavClick('/login')}
                        className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <LogOut className="h-4 w-4" aria-hidden="true" />
                        <span>Auth Pages (Sign In)</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {children}
        </main>
      </div>
    </div>
  );
};
