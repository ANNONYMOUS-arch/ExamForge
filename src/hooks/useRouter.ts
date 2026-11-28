import { useCallback, useEffect, useState } from 'react';
import type { AppRoute } from '../types/domain';

const VALID_ROUTES: ReadonlySet<string> = new Set<AppRoute>([
  '/',
  '/login',
  '/register',
  '/forgot-password',
  '/dashboard',
  '/documents',
  '/library',
  '/settings',
]);

function normalizePathname(pathname: string, search: string): AppRoute {
  const params = new URLSearchParams(search);
  if (params.get('autostart') === '1' && pathname === '/') {
    return '/dashboard';
  }
  if (VALID_ROUTES.has(pathname)) {
    return pathname as AppRoute;
  }
  return '/';
}

export function useRouter() {
  const [route, setRoute] = useState<AppRoute>(() =>
    typeof window === 'undefined'
      ? '/'
      : normalizePathname(window.location.pathname, window.location.search),
  );

  useEffect(() => {
    const handlePopState = () => {
      setRoute(normalizePathname(window.location.pathname, window.location.search));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((to: AppRoute) => {
    if (window.location.pathname !== to) {
      window.history.pushState({}, '', to);
    }
    setRoute(to);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  return {
    route,
    navigate,
  };
}
