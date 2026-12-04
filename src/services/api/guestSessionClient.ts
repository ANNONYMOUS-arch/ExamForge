import type { GuestSessionBootstrapResponse } from '../../types/domain';
import { resolveApiUrl } from './examApi';

const GUEST_FALLBACK_SESSION_STORAGE_KEY = 'examforge_guest_fallback_token';

interface GuestSessionState {
  sessionId: string | null;
  expiresAt: string | null;
  cookieAuthenticated: boolean;
  guestPersistenceMode: 'session_only' | 'firebase_ready';
  fallbackToken: string | null;
  fallbackExpiresAt: string | null;
}

const state: GuestSessionState = {
  sessionId: null,
  expiresAt: null,
  cookieAuthenticated: false,
  guestPersistenceMode: 'session_only',
  fallbackToken: null,
  fallbackExpiresAt: null,
};

let inflightBootstrapPromise: Promise<GuestSessionBootstrapResponse | null> | null = null;
const sessionExpiredListeners = new Set<(code: string, message: string) => void>();

function readSessionStorageToken(): string | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(GUEST_FALLBACK_SESSION_STORAGE_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

function writeSessionStorageToken(token: string | null): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    if (token && token.trim()) {
      window.sessionStorage.setItem(GUEST_FALLBACK_SESSION_STORAGE_KEY, token.trim());
    } else {
      window.sessionStorage.removeItem(GUEST_FALLBACK_SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors in restricted environments
  }
}

function isCrossOriginApiTarget(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    const resolved = resolveApiUrl('/api/guest/session');
    if (resolved.startsWith('/')) return false;
    const parsed = new URL(resolved, window.location.origin);
    return parsed.origin !== window.location.origin;
  } catch {
    return false;
  }
}

export function getGuestFallbackToken(): string | null {
  if (state.fallbackToken) return state.fallbackToken;
  const stored = readSessionStorageToken();
  if (stored) {
    state.fallbackToken = stored;
  }
  return state.fallbackToken;
}

export function getGuestSessionHeaderMap(): Record<string, string> {
  const token = getGuestFallbackToken();
  if (!token) return {};
  return {
    'X-Guest-Session': token,
  };
}

export function getActiveGuestSessionSnapshot(): Readonly<GuestSessionState> {
  return { ...state };
}

export function updateRotatedGuestFallback(headers: Headers): void {
  const rotated = headers.get('X-Rotated-Guest-Session');
  const expiresAt = headers.get('X-Guest-Session-Expires');
  if (rotated && rotated.trim()) {
    state.fallbackToken = rotated.trim();
    if (expiresAt && expiresAt.trim()) {
      state.fallbackExpiresAt = expiresAt.trim();
    }
    if (!state.cookieAuthenticated || isCrossOriginApiTarget()) {
      writeSessionStorageToken(state.fallbackToken);
    }
  }
}

export function clearGuestSessionFallback(): void {
  state.sessionId = null;
  state.expiresAt = null;
  state.cookieAuthenticated = false;
  state.fallbackToken = null;
  state.fallbackExpiresAt = null;
  writeSessionStorageToken(null);
}

export function subscribeGuestSessionExpired(
  listener: (code: string, message: string) => void,
): () => void {
  sessionExpiredListeners.add(listener);
  return () => {
    sessionExpiredListeners.delete(listener);
  };
}

export function notifyGuestSessionExpired(code: string, message: string): void {
  clearGuestSessionFallback();
  for (const listener of sessionExpiredListeners) {
    try {
      listener(code, message);
    } catch {
      // Ignore subscriber errors
    }
  }
}

function applyBootstrapResponse(data: GuestSessionBootstrapResponse): void {
  state.sessionId = data.sessionId;
  state.expiresAt = data.expiresAt;
  state.cookieAuthenticated = Boolean(data.cookieAuthenticated);
  state.guestPersistenceMode = data.guestPersistenceMode;
  state.fallbackExpiresAt = data.fallbackExpiresAt;

  if (data.cookieAuthenticated) {
    // Primary HttpOnly cookie succeeded; keep fallback only in volatile memory
    state.fallbackToken = data.fallbackToken;
    writeSessionStorageToken(null);
  } else if (data.fallbackToken) {
    // Cross-origin / cookie-restricted fallback: mirror short-lived rotated token to sessionStorage only (never localStorage)
    state.fallbackToken = data.fallbackToken;
    writeSessionStorageToken(data.fallbackToken);
  }
}

export async function bootstrapGuestSession(options?: {
  forceReset?: boolean;
}): Promise<GuestSessionBootstrapResponse | null> {
  const forceReset = Boolean(options?.forceReset);

  if (!forceReset && inflightBootstrapPromise) {
    return inflightBootstrapPromise;
  }

  const run = async (): Promise<GuestSessionBootstrapResponse | null> => {
    const endpoint = forceReset ? '/api/guest/session/reset' : '/api/guest/session';
    const method = forceReset ? 'POST' : 'GET';
    const headers: Record<string, string> = {};
    if (!forceReset) {
      Object.assign(headers, getGuestSessionHeaderMap());
    }

    try {
      const response = await fetch(resolveApiUrl(endpoint), {
        method,
        credentials: 'include',
        headers,
      });

      if (!response.ok) {
        let errCode = '';
        let errMsg = '';
        try {
          const errBody = (await response.json()) as { code?: string; error?: string };
          errCode = errBody.code ?? '';
          errMsg = errBody.error ?? '';
        } catch {
          // ignore
        }

        if (
          response.status === 401 &&
          (errCode === 'GUEST_SESSION_EXPIRED' ||
            errCode === 'GUEST_SESSION_REVOKED' ||
            errCode === 'INVALID_GUEST_SESSION')
        ) {
          clearGuestSessionFallback();
          if (!forceReset) {
            // Re-bootstrap a clean new guest session automatically on next call or notify listener
            notifyGuestSessionExpired(
              errCode,
              errMsg || 'Your demo workspace session expired due to inactivity.',
            );
          }
        }
        return null;
      }

      const data = (await response.json()) as GuestSessionBootstrapResponse;
      applyBootstrapResponse(data);
      return data;
    } catch {
      return null;
    }
  };

  if (forceReset) {
    clearGuestSessionFallback();
    return run();
  }

  inflightBootstrapPromise = run().finally(() => {
    inflightBootstrapPromise = null;
  });
  return inflightBootstrapPromise;
}

export async function revokeGuestSession(): Promise<boolean> {
  try {
    const response = await fetch(resolveApiUrl('/api/guest/session/revoke'), {
      method: 'POST',
      credentials: 'include',
      headers: getGuestSessionHeaderMap(),
    });
    clearGuestSessionFallback();
    return response.ok;
  } catch {
    clearGuestSessionFallback();
    return false;
  }
}
