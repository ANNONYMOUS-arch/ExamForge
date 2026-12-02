import crypto from 'node:crypto';
import type { Request, Response } from 'express';

const ANON_COOKIE_NAME = 'ef_anon_session';
// Process-scoped fallback secret when EXAMFORGE_SESSION_SECRET is not set (never written to disk)
const PROCESS_FALLBACK_SECRET = crypto.randomBytes(32);

export interface ResolvedUserIdentity {
  userId: string;
  isAuthenticated: boolean;
  authMode: 'firebase_bearer' | 'signed_anon_cookie' | 'ip_bound_anon';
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

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function normalizeClientIp(req: Pick<Request, 'ip' | 'headers'>): string {
  const forwarded = req.headers['x-forwarded-for'];
  const firstForwarded =
    typeof forwarded === 'string'
      ? forwarded.split(',')[0]?.trim()
      : Array.isArray(forwarded)
        ? forwarded[0]?.trim()
        : undefined;
  const raw = firstForwarded || req.ip || 'unknown';
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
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

function isSameOriginBrowserRequest(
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

/**
 * Resolves a server-authoritative user identity without trusting client-supplied `body.userId`.
 * - If a Bearer token is supplied, requires a valid verified Firebase ID token (throws 401 otherwise).
 * - Otherwise binds anonymous/preview requests to an HMAC-signed HttpOnly session cookie (or IP-hashed bucket
 *   if cookies are stripped) so rotating `body.userId` in browser requests cannot bypass usage quotas.
 */
export async function resolveServerUserIdentity(
  req: Pick<Request, 'headers' | 'ip' | 'secure'>,
  res?: Pick<Response, 'setHeader' | 'getHeader'>,
  options: {
    verifyFirebaseToken?: FirebaseTokenVerifier;
    allowedOrigins?: string | Array<string | undefined>;
  } = {},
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

  const cookies = parseCookies(
    typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined,
  );
  const existingSessionId = verifySignedSessionToken(cookies[ANON_COOKIE_NAME]);

  if (existingSessionId) {
    if (!isSameOriginBrowserRequest(req, allowedOriginsSet)) {
      throw new IdentityVerificationError('Cross-origin session request rejected.');
    }
    return {
      userId: `anon:${existingSessionId}`,
      isAuthenticated: false,
      authMode: 'signed_anon_cookie',
    };
  }

  // First request (or client stripping cookies): derive deterministic IP-bound anonymous ID
  // so dropping cookies on every request cannot mint unlimited fresh monthly quotas.
  const ipHash = normalizeClientIp(req);
  const issuedSessionId = `ip_${ipHash}`;

  if (res) {
    const signed = signSessionToken(issuedSessionId);
    const isHttps =
      Boolean(req.secure) || req.headers['x-forwarded-proto'] === 'https';
    const cookieAttrs = isHttps
      ? `${ANON_COOKIE_NAME}=${encodeURIComponent(signed)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=2592000`
      : `${ANON_COOKIE_NAME}=${encodeURIComponent(signed)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`;

    const existingSetCookie = res.getHeader('Set-Cookie');
    if (Array.isArray(existingSetCookie)) {
      res.setHeader('Set-Cookie', [...existingSetCookie, cookieAttrs]);
    } else if (typeof existingSetCookie === 'string') {
      res.setHeader('Set-Cookie', [existingSetCookie, cookieAttrs]);
    } else {
      res.setHeader('Set-Cookie', cookieAttrs);
    }
  }

  return {
    userId: `anon:${issuedSessionId}`,
    isAuthenticated: false,
    authMode: 'ip_bound_anon',
  };
}
