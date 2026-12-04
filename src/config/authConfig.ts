import type { AppRoute } from '../types/domain';

/**
 * Centralized temporary switch controlling user registration and login availability.
 *
 * Set `AUTH_ENABLED = true` (or configure `VITE_AUTH_ENABLED=true` at build time)
 * to restore the full Firebase Sign Up, Login, and Password Recovery experience.
 */
export const AUTH_ENABLED = false;

export const AUTH_PAUSED_NOTICE =
  'Account registration and login are temporarily unavailable. You can continue using ExamForge through the demo workspace.';

export const DEMO_WORKSPACE_NAME = 'Abdullahi';

export const AUTH_ROUTES: ReadonlySet<AppRoute> = new Set<AppRoute>([
  '/login',
  '/register',
  '/forgot-password',
]);

export function isAuthEnabled(
  env: Record<string, string | undefined> =
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {},
): boolean {
  const raw = env.VITE_AUTH_ENABLED ?? env.AUTH_ENABLED;
  if (typeof raw === 'string') {
    const normalized = raw.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0') return false;
  }
  return AUTH_ENABLED;
}

export function isAuthRoute(route: string): boolean {
  const normalized = route.length > 1 && route.endsWith('/') ? route.slice(0, -1) : route;
  return AUTH_ROUTES.has(normalized as AppRoute);
}

export function resolveRouteWithAuthGate(
  route: AppRoute,
  authEnabled: boolean = isAuthEnabled(),
): { route: AppRoute; redirectedFromAuth: boolean } {
  if (!authEnabled && isAuthRoute(route)) {
    return { route: '/', redirectedFromAuth: true };
  }
  return { route, redirectedFromAuth: false };
}
