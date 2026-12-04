import { useCallback, useEffect, useState } from 'react';
import { isAuthEnabled, isAuthRoute, resolveRouteWithAuthGate } from '../config/authConfig';
import type { AppRoute } from '../types/domain';
import { buildSummaryPath, parseSummaryIdFromPath } from '../utils/summaryReader';

const VALID_ROUTES: ReadonlySet<string> = new Set<AppRoute>([
  '/',
  '/login',
  '/register',
  '/forgot-password',
  '/dashboard',
  '/documents',
  '/library',
  '/summaries',
  '/settings',
]);

interface RouterLocationState {
  route: AppRoute;
  summaryId: string | null;
  redirectedFromAuth: boolean;
}

function normalizePathname(
  pathname: string,
  search: string,
  authEnabled: boolean,
): RouterLocationState {
  const params = new URLSearchParams(search);
  if (params.get('autostart') === '1' && pathname === '/') {
    return { route: '/dashboard', summaryId: null, redirectedFromAuth: false };
  }
  const summaryId = parseSummaryIdFromPath(pathname);
  if (summaryId) {
    return { route: '/summaries', summaryId, redirectedFromAuth: false };
  }
  const trimmedPath =
    pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  if (VALID_ROUTES.has(trimmedPath)) {
    const gated = resolveRouteWithAuthGate(trimmedPath as AppRoute, authEnabled);
    return {
      route: gated.route,
      summaryId: null,
      redirectedFromAuth: gated.redirectedFromAuth,
    };
  }
  if (!authEnabled && isAuthRoute(trimmedPath)) {
    return { route: '/', summaryId: null, redirectedFromAuth: true };
  }
  return { route: '/', summaryId: null, redirectedFromAuth: false };
}

export function useRouter(authEnabled: boolean = isAuthEnabled()) {
  const [locationState, setLocationState] = useState<RouterLocationState>(() =>
    typeof window === 'undefined'
      ? { route: '/', summaryId: null, redirectedFromAuth: false }
      : normalizePathname(window.location.pathname, window.location.search, authEnabled),
  );

  useEffect(() => {
    if (!authEnabled && typeof window !== 'undefined' && isAuthRoute(window.location.pathname)) {
      window.history.replaceState({}, '', '/');
      setLocationState({ route: '/', summaryId: null, redirectedFromAuth: true });
    }
  }, [authEnabled]);

  useEffect(() => {
    const handlePopState = () => {
      const next = normalizePathname(
        window.location.pathname,
        window.location.search,
        authEnabled,
      );
      if (next.redirectedFromAuth && window.location.pathname !== '/') {
        window.history.replaceState({}, '', '/');
      }
      setLocationState(next);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [authEnabled]);

  const navigate = useCallback(
    (to: AppRoute) => {
      const gated = resolveRouteWithAuthGate(to, authEnabled);
      if (gated.redirectedFromAuth) {
        if (window.location.pathname !== '/') {
          window.history.replaceState({}, '', '/');
        }
        setLocationState({
          route: '/',
          summaryId: null,
          redirectedFromAuth: true,
        });
        window.scrollTo({ top: 0, behavior: 'auto' });
        return;
      }
      if (window.location.pathname !== gated.route) {
        window.history.pushState({}, '', gated.route);
      }
      setLocationState({ route: gated.route, summaryId: null, redirectedFromAuth: false });
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [authEnabled],
  );

  const navigateToSummary = useCallback((summaryId: string | null) => {
    const targetPath = buildSummaryPath(summaryId);
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    setLocationState({ route: '/summaries', summaryId, redirectedFromAuth: false });
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const clearAuthRedirectNotice = useCallback(() => {
    setLocationState((prev) =>
      prev.redirectedFromAuth ? { ...prev, redirectedFromAuth: false } : prev,
    );
  }, []);

  return {
    route: locationState.route,
    summaryId: locationState.summaryId,
    redirectedFromAuth: locationState.redirectedFromAuth,
    clearAuthRedirectNotice,
    navigate,
    navigateToSummary,
  };
}
