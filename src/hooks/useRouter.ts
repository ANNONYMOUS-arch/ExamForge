import { useCallback, useEffect, useState } from 'react';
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
}

function normalizePathname(pathname: string, search: string): RouterLocationState {
  const params = new URLSearchParams(search);
  if (params.get('autostart') === '1' && pathname === '/') {
    return { route: '/dashboard', summaryId: null };
  }
  const summaryId = parseSummaryIdFromPath(pathname);
  if (summaryId) {
    return { route: '/summaries', summaryId };
  }
  if (VALID_ROUTES.has(pathname)) {
    return { route: pathname as AppRoute, summaryId: null };
  }
  return { route: '/', summaryId: null };
}

export function useRouter() {
  const [locationState, setLocationState] = useState<RouterLocationState>(() =>
    typeof window === 'undefined'
      ? { route: '/', summaryId: null }
      : normalizePathname(window.location.pathname, window.location.search),
  );

  useEffect(() => {
    const handlePopState = () => {
      setLocationState(normalizePathname(window.location.pathname, window.location.search));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((to: AppRoute) => {
    if (window.location.pathname !== to) {
      window.history.pushState({}, '', to);
    }
    setLocationState({ route: to, summaryId: null });
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const navigateToSummary = useCallback((summaryId: string | null) => {
    const targetPath = buildSummaryPath(summaryId);
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    setLocationState({ route: '/summaries', summaryId });
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  return {
    route: locationState.route,
    summaryId: locationState.summaryId,
    navigate,
    navigateToSummary,
  };
}
