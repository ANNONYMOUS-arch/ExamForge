import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { getAdminAccessConfig } from '../config/usageLimits';
import {
  createInMemoryCloudPersistenceClient,
  GuestSessionStore,
} from './guestSessionStore';

export const GUEST_COOKIE_NAME = 'ef_guest_session';
export const GUEST_FALLBACK_HEADER = 'x-guest-session';

// Process-scoped fallback secret only for legacy signSessionToken helpers if called directly.
const PROCESS_FALLBACK_SECRET = crypto.randomBytes(32);

export interface ResolvedUserIdentity {
  userId: string;
  isAuthenticated: boolean;
  authMode: 'firebase_bearer' | 'signed_anon_cookie' | 'guest_token';
  sessionId?: string;
  expiresAt?: string;
  fallbackToken?: string;
  fallbackExpiresAt?: string;
  cookieAuthenticated?: boolean;
}

export type FirebaseTokenVerifier = (idToken: string) => Promise<{ uid: string } | null>;

export class IdentityVerificationError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(
    message: string,
    httpStatus = 401,
    code = 'AUTHENTICATION_FAILED',
  ) {
    super(message);
    this.name = 'IdentityVerificationError';
    this.httpStatus = httpStatus;
    this.code = code;
  }
}

let defaultFallbackStore: GuestSessionStore | null = null;
function getDefaultFallbackStore(): GuestSessionStore {
  if (!defaultFallbackStore) {
    defaultFallbackStore = new GuestSessionStore(createInMemoryCloudPersistenceClient());
  }
  return defaultFallbackStore;
}

function getSessionSecret(): Buffer | string {
  const configured = process.env.EXAMFORGE_SESSION_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : PROCESS_FALLBACK_SECRET;
}

export function signSessionToken(sessionId: string): string {
  const mac = crypto
    .createHmac('sha256', getSessionSecret())
    .update(sessionId)
    .digest('base64url');
  return `${sessionId}.${mac}`;
}

export function verifySignedSessionToken(token: string | undefined): string | null {
  if (!token || typeof token !== 'string') return null;
  const dotIdx = token.lastIndexOf('.');
  if (dotIdx <= 0) return null;

  const sessionId = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);
  if (!/^[A-Za-z0-9_-]{12,64}$/.test(sessionId) || !providedSig) {
    return null;
  }

  const expectedToken = signSessionToken(sessionId);
  const expectedSig = expectedToken.slice(expectedToken.lastIndexOf('.') + 1);
  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return null;
  }

  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return null;
  }
  return sessionId;
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function parseAllowedOrigins(
  rawValue: string | Array<string | undefined> | undefined,
): Set<string> {
  const out = new Set<string>();
  if (!rawValue) return out;
  const parts = Array.isArray(rawValue)
    ? rawValue.flatMap((item) => (typeof item === 'string' ? item.split(',') : []))
    : rawValue.split(',');
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed || trimmed === '*' || trimmed === 'MY_APP_URL') continue;
    try {
      out.add(new URL(trimmed).origin);
    } catch {
      // Ignore invalid origin strings
    }
  }
  return out;
}

export function isSameOriginBrowserRequest(
  req: Pick<Request, 'headers'>,
  allowedOrigins?: ReadonlySet<string>,
): boolean {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  if (!origin) return true;
  if (allowedOrigins && allowedOrigins.has(origin)) {
    return true;
  }
  const host =
    (typeof req.headers['x-forwarded-host'] === 'string' && req.headers['x-forwarded-host']) ||
    (typeof req.headers.host === 'string' && req.headers.host) ||
    '';
  if (!host) return false;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host === host;
  } catch {
    return false;
  }
}

function appendSetCookieHeader(
  res: Pick<Response, 'setHeader' | 'getHeader'>,
  cookieValue: string,
): void {
  const existingSetCookie = res.getHeader('Set-Cookie');
  if (Array.isArray(existingSetCookie)) {
    res.setHeader('Set-Cookie', [...existingSetCookie, cookieValue]);
  } else if (typeof existingSetCookie === 'string') {
    res.setHeader('Set-Cookie', [existingSetCookie, cookieValue]);
  } else {
    res.setHeader('Set-Cookie', cookieValue);
  }
}

function buildGuestCookieAttributes(
  req: Pick<Request, 'headers' | 'secure'>,
  token: string,
  maxAgeSeconds: number,
): string {
  const isHttps =
    Boolean(req.secure) ||
    String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]?.trim() === 'https';
  return isHttps
    ? `${GUEST_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${maxAgeSeconds}`
    : `${GUEST_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

export function clearGuestSessionCookie(
  req: Pick<Request, 'headers' | 'secure'>,
  res: Pick<Response, 'setHeader' | 'getHeader'>,
): void {
  appendSetCookieHeader(res, buildGuestCookieAttributes(req, '', 0));
}

function mapVerificationFailure(
  reason: 'missing' | 'malformed' | 'not_found' | 'revoked' | 'expired' | 'invalid_credential' | undefined,
): IdentityVerificationError {
  switch (reason) {
    case 'revoked':
      return new IdentityVerificationError(
        'This Abdullahi demo workspace session has been revoked. Refresh or start a new demo session to continue.',
        401,
        'GUEST_SESSION_REVOKED',
      );
    case 'expired':
      return new IdentityVerificationError(
        'Your Abdullahi demo workspace session expired after inactivity. Start a fresh demo session to continue.',
        401,
        'GUEST_SESSION_EXPIRED',
      );
    default:
      return new IdentityVerificationError(
        'Invalid or unrecognized guest workspace session credential.',
        401,
        'INVALID_GUEST_SESSION',
      );
  }
}

export interface ResolveIdentityOptions {
  verifyFirebaseToken?: FirebaseTokenVerifier;
  allowedOrigins?: string | Array<string | undefined>;
  guestSessionStore?: GuestSessionStore;
  allowCreateGuestSession?: boolean;
  rotateFallback?: boolean;
  guestCookieTtlSeconds?: number;
}

/**
 * Resolves a server-authoritative user identity without trusting client-supplied `body.userId`
 * or unsigned guest identifiers.
 * - Bearer tokens always require verified Firebase ID tokens (never downgraded to guest).
 * - Guest visitors receive independent CSPRNG session IDs stored server-side via GuestSessionStore
 *   with HttpOnly cookies (`ef_guest_session`) and optional cross-origin signed fallback (`X-Guest-Session`).
 */
export async function resolveServerUserIdentity(
  req: Pick<Request, 'headers' | 'ip' | 'secure'>,
  res?: Pick<Response, 'setHeader' | 'getHeader'>,
  options: ResolveIdentityOptions = {},
): Promise<ResolvedUserIdentity> {
  const allowedOriginsSet = parseAllowedOrigins(
    options.allowedOrigins ?? [process.env.ALLOWED_ORIGIN, process.env.APP_URL],
  );
  const authHeader =
    typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';

  if (/^bearer(?:\s+|$)/i.test(authHeader)) {
    const idToken = authHeader.slice(6).trim();
    if (!idToken) {
      throw new IdentityVerificationError('Invalid or missing Bearer authentication token.');
    }
    if (!options.verifyFirebaseToken) {
      throw new IdentityVerificationError(
        'Bearer authentication token could not be verified because Firebase token verification is not connected.',
      );
    }
    let verified: { uid: string } | null = null;
    try {
      verified = await options.verifyFirebaseToken(idToken);
    } catch (error) {
      if (error instanceof IdentityVerificationError) {
        throw error;
      }
      throw new IdentityVerificationError('Invalid or expired authentication token.');
    }
    if (!verified?.uid) {
      throw new IdentityVerificationError('Invalid or expired authentication token.');
    }
    return {
      userId: verified.uid,
      isAuthenticated: true,
      authMode: 'firebase_bearer',
    };
  }

  if (!isSameOriginBrowserRequest(req, allowedOriginsSet)) {
    throw new IdentityVerificationError('Cross-origin session request rejected.');
  }

  const store = options.guestSessionStore ?? getDefaultFallbackStore();
  const cookies = parseCookies(
    typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined,
  );
  const rawCookieToken = cookies[GUEST_COOKIE_NAME];
  const rawFallbackHeader = req.headers[GUEST_FALLBACK_HEADER];
  const rawFallbackToken =
    typeof rawFallbackHeader === 'string'
      ? rawFallbackHeader.trim()
      : Array.isArray(rawFallbackHeader)
        ? rawFallbackHeader[0]?.trim()
        : undefined;

  if (rawCookieToken) {
    const verifiedCookie = await store.verifyCookieToken(rawCookieToken);
    if (verifiedCookie.valid && verifiedCookie.record) {
      return {
        userId: verifiedCookie.record.sessionId,
        isAuthenticated: false,
        authMode: 'signed_anon_cookie',
        sessionId: verifiedCookie.record.sessionId,
        expiresAt: verifiedCookie.record.expiresAt,
        cookieAuthenticated: true,
      };
    }
    if (!rawFallbackToken) {
      if (res && (verifiedCookie.reason === 'expired' || verifiedCookie.reason === 'revoked')) {
        clearGuestSessionCookie(req, res);
      }
      throw mapVerificationFailure(verifiedCookie.reason);
    }
  }

  if (rawFallbackToken) {
    const verifiedFallback = await store.verifyFallbackToken(rawFallbackToken, {
      rotate: Boolean(options.rotateFallback),
    });
    if (verifiedFallback.valid && verifiedFallback.record) {
      if (res && verifiedFallback.rotatedFallback) {
        res.setHeader('X-Rotated-Guest-Session', verifiedFallback.rotatedFallback.fallbackToken);
        res.setHeader('X-Guest-Session-Expires', verifiedFallback.rotatedFallback.fallbackExpiresAt);
      }
      return {
        userId: verifiedFallback.record.sessionId,
        isAuthenticated: false,
        authMode: 'guest_token',
        sessionId: verifiedFallback.record.sessionId,
        expiresAt: verifiedFallback.record.expiresAt,
        fallbackToken: verifiedFallback.rotatedFallback?.fallbackToken,
        fallbackExpiresAt: verifiedFallback.rotatedFallback?.fallbackExpiresAt,
        cookieAuthenticated: false,
      };
    }
    throw mapVerificationFailure(verifiedFallback.reason);
  }

  if (options.allowCreateGuestSession === false) {
    throw new IdentityVerificationError(
      'An active guest workspace session is required for this operation.',
      401,
      'GUEST_SESSION_REQUIRED',
    );
  }

  const issued = await store.createSession();
  const maxAgeSeconds = Math.max(
    60,
    Math.round(options.guestCookieTtlSeconds ?? 24 * 60 * 60),
  );
  if (res) {
    appendSetCookieHeader(res, buildGuestCookieAttributes(req, issued.cookieToken, maxAgeSeconds));
  }

  return {
    userId: issued.record.sessionId,
    isAuthenticated: false,
    authMode: 'signed_anon_cookie',
    sessionId: issued.record.sessionId,
    expiresAt: issued.record.expiresAt,
    fallbackToken: issued.fallbackToken,
    fallbackExpiresAt: issued.fallbackExpiresAt,
    cookieAuthenticated: false,
  };
}

export async function requireAdminAccess(
  req: Pick<Request, 'headers'>,
  envMap: Record<string, string | undefined> = process.env,
  verifyFirebaseToken?: FirebaseTokenVerifier,
): Promise<{ adminType: 'admin_token' | 'firebase_admin_uid'; actorId: string }> {
  const adminConfig = getAdminAccessConfig(envMap);
  const rawAdminHeader = req.headers['x-admin-token'];
  const providedAdminToken =
    typeof rawAdminHeader === 'string'
      ? rawAdminHeader.trim()
      : Array.isArray(rawAdminHeader)
        ? rawAdminHeader[0]?.trim()
        : '';

  if (providedAdminToken) {
    if (!adminConfig.adminToken) {
      throw new IdentityVerificationError(
        'Administrator privileges are required to access diagnostic or maintenance endpoints.',
        403,
        'ADMIN_ACCESS_REQUIRED',
      );
    }
    const providedBuf = Buffer.from(providedAdminToken, 'utf8');
    const expectedBuf = Buffer.from(adminConfig.adminToken, 'utf8');
    if (
      providedBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      return { adminType: 'admin_token', actorId: 'admin-token' };
    }
    throw new IdentityVerificationError(
      'Invalid administrator token.',
      403,
      'ADMIN_ACCESS_REQUIRED',
    );
  }

  const authHeader =
    typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  if (/^bearer(?:\s+|$)/i.test(authHeader)) {
    const idToken = authHeader.slice(6).trim();
    if (!idToken || !verifyFirebaseToken) {
      throw new IdentityVerificationError(
        'Administrator authentication token could not be verified.',
        401,
        'AUTHENTICATION_FAILED',
      );
    }
    let verified: { uid: string } | null = null;
    try {
      verified = await verifyFirebaseToken(idToken);
    } catch {
      verified = null;
    }
    if (!verified?.uid) {
      throw new IdentityVerificationError(
        'Invalid or expired administrator authentication token.',
        401,
        'AUTHENTICATION_FAILED',
      );
    }
    if (!adminConfig.adminUids.has(verified.uid)) {
      throw new IdentityVerificationError(
        'Your account does not have administrator privileges for this endpoint.',
        403,
        'ADMIN_ACCESS_REQUIRED',
      );
    }
    return { adminType: 'firebase_admin_uid', actorId: verified.uid };
  }

  throw new IdentityVerificationError(
    'Administrator credentials are required to access this endpoint.',
    401,
    'ADMIN_ACCESS_REQUIRED',
  );
}
