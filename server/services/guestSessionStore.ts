import crypto from 'node:crypto';
import type { CloudPersistenceClientLike } from './cloudPersistenceRepository';

export const GUEST_SESSION_ID_PATTERN = /^guest_[A-Za-z0-9_-]{20,64}$/;
export const DEFAULT_GUEST_SESSIONS_COLLECTION = 'guestSessions';
const FALLBACK_GRACE_MS = 15_000;
const ACTIVITY_REFRESH_THROTTLE_MS = 60_000;

export type GuestSessionStatus = 'active' | 'revoked';

export interface GuestSessionRecord {
  sessionId: string;
  tokenHash: string;
  fallbackTokenId?: string | null;
  fallbackTokenHash?: string | null;
  fallbackExpiresAt?: string | null;
  previousFallbackTokenHash?: string | null;
  previousFallbackGraceUntil?: string | null;
  status: GuestSessionStatus;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  revokedAt?: string | null;
}

export interface IssuedGuestCredentials {
  record: GuestSessionRecord;
  cookieToken: string;
  fallbackToken: string;
  fallbackExpiresAt: string;
}

export interface VerifiedGuestSessionResult {
  valid: boolean;
  reason?: 'missing' | 'malformed' | 'not_found' | 'revoked' | 'expired' | 'invalid_credential';
  record?: GuestSessionRecord;
  rotatedFallback?: {
    fallbackToken: string;
    fallbackExpiresAt: string;
  };
}

export interface GuestSessionStoreOptions {
  collectionPath?: string;
  ttlMs?: number;
  fallbackTokenTtlMs?: number;
  sessionSecret?: string;
  nowProvider?: () => Date;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function safeHashEqual(expectedHex: string | null | undefined, actualPlain: string): boolean {
  if (!expectedHex || typeof expectedHex !== 'string' || !actualPlain) return false;
  const actualHex = sha256Hex(actualPlain);
  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  const actualBuf = Buffer.from(actualHex, 'utf8');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

function computeOptionalHmac(payload: string, secret: string | null): string | null {
  if (!secret || secret.length < 16) return null;
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

function verifyOptionalHmac(
  payload: string,
  providedMac: string | undefined,
  secret: string | null,
): boolean {
  if (!secret || secret.length < 16) {
    // When EXAMFORGE_SESSION_SECRET is not configured, server-stored SHA-256 token hashes
    // validate possession across Render restarts without process-ephemeral HMAC breaks.
    return !providedMac;
  }
  if (!providedMac) return false;
  const expected = computeOptionalHmac(payload, secret);
  if (!expected) return false;
  const a = Buffer.from(providedMac, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function normalizeConfiguredSessionSecret(raw?: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('MY_') || trimmed.length < 16) {
    return null;
  }
  return trimmed;
}

export function createInMemoryCloudPersistenceClient(): CloudPersistenceClientLike {
  const store = new Map<string, Record<string, unknown>>();

  return {
    doc(fullPath: string) {
      const docId = fullPath.split('/').pop() ?? fullPath;
      return {
        id: docId,
        path: fullPath,
        async get() {
          const val = store.get(fullPath);
          return {
            exists: val !== undefined,
            id: docId,
            data: () => (val ? structuredClone(val) : undefined),
          };
        },
        async set(data, opts) {
          const existing = store.get(fullPath) ?? {};
          store.set(
            fullPath,
            opts?.merge ? { ...existing, ...structuredClone(data) } : structuredClone(data),
          );
        },
        async delete() {
          store.delete(fullPath);
        },
      };
    },
    async listCollection(collectionPath, queryOptions) {
      const prefix = `${collectionPath}/`;
      const matches: Array<{ id: string; data: Record<string, unknown> }> = [];
      for (const [docPath, value] of store.entries()) {
        if (!docPath.startsWith(prefix)) continue;
        const remainder = docPath.slice(prefix.length);
        if (remainder.includes('/')) continue;
        if (queryOptions.equals && queryOptions.equals.length > 0) {
          const allMatch = queryOptions.equals.every((eq) => value[eq.field] === eq.value);
          if (!allMatch) continue;
        }
        matches.push({ id: remainder, data: structuredClone(value) });
      }
      const sortField = queryOptions.orderByField;
      matches.sort((a, b) => {
        const av = String(a.data[sortField] ?? '');
        const bv = String(b.data[sortField] ?? '');
        return queryOptions.orderDirection === 'asc'
          ? av.localeCompare(bv)
          : bv.localeCompare(av);
      });
      const filtered = queryOptions.startAfterValue
        ? matches.filter((m) => {
            const v = String(m.data[sortField] ?? '');
            return queryOptions.orderDirection === 'asc'
              ? v > queryOptions.startAfterValue!
              : v < queryOptions.startAfterValue!;
          })
        : matches;
      return filtered.slice(0, queryOptions.limit);
    },
    async listSubcollection(collectionPath, orderByField) {
      const prefix = `${collectionPath}/`;
      const matches: Array<{ id: string; data: Record<string, unknown> }> = [];
      for (const [docPath, value] of store.entries()) {
        if (!docPath.startsWith(prefix)) continue;
        const remainder = docPath.slice(prefix.length);
        if (remainder.includes('/')) continue;
        matches.push({ id: remainder, data: structuredClone(value) });
      }
      if (orderByField) {
        matches.sort((a, b) => {
          const av = a.data[orderByField];
          const bv = b.data[orderByField];
          if (typeof av === 'number' && typeof bv === 'number') return av - bv;
          return String(av ?? '').localeCompare(String(bv ?? ''));
        });
      }
      return matches;
    },
    async batchWrite(operations) {
      for (const op of operations) {
        if (op.type === 'delete') {
          store.delete(op.path);
        } else if (op.merge) {
          const existing = store.get(op.path) ?? {};
          store.set(op.path, { ...existing, ...structuredClone(op.data) });
        } else {
          store.set(op.path, structuredClone(op.data));
        }
      }
    },
  };
}

/**
 * Cryptographic, Firestore-backed (or in-memory fallback) guest session lifecycle manager.
 * - Generates CSPRNG session IDs (`guest_<24B base64url>`) with 256-bit secret credentials.
 * - Stores only SHA-256 hashes server-side (`guestSessions/{sessionId}`).
 * - Tracks sliding inactivity expiration, supports explicit revocation, and rotates fallback tokens.
 */
export class GuestSessionStore {
  private readonly collectionPath: string;
  private readonly ttlMs: number;
  private readonly fallbackTokenTtlMs: number;
  private readonly sessionSecret: string | null;
  private readonly nowProvider: () => Date;

  constructor(
    private readonly client: CloudPersistenceClientLike,
    options: GuestSessionStoreOptions = {},
  ) {
    this.collectionPath = options.collectionPath ?? DEFAULT_GUEST_SESSIONS_COLLECTION;
    this.ttlMs = Math.max(1_000, options.ttlMs ?? 24 * 60 * 60 * 1000);
    this.fallbackTokenTtlMs = Math.max(
      1_000,
      Math.min(this.ttlMs, options.fallbackTokenTtlMs ?? 6 * 60 * 60 * 1000),
    );
    this.sessionSecret = normalizeConfiguredSessionSecret(options.sessionSecret);
    this.nowProvider = options.nowProvider ?? (() => new Date());
  }

  private sessionDocPath(sessionId: string): string {
    return `${this.collectionPath}/${sessionId}`;
  }

  private formatCookieToken(sessionId: string, secret: string): string {
    const base = `${sessionId}.${secret}`;
    const mac = computeOptionalHmac(base, this.sessionSecret);
    return mac ? `${base}.${mac}` : base;
  }

  private parseCookieToken(rawToken: string): { sessionId: string; secret: string } | null {
    if (typeof rawToken !== 'string') return null;
    const trimmed = rawToken.trim();
    if (!trimmed || trimmed.length > 256) return null;
    const parts = trimmed.split('.');
    if (parts.length !== 2 && parts.length !== 3) return null;
    const [sessionId, secret, mac] = parts;
    if (!GUEST_SESSION_ID_PATTERN.test(sessionId)) return null;
    if (!/^[A-Za-z0-9_-]{20,128}$/.test(secret)) return null;
    if (!verifyOptionalHmac(`${sessionId}.${secret}`, mac, this.sessionSecret)) {
      return null;
    }
    return { sessionId, secret };
  }

  private formatFallbackToken(sessionId: string, tokenId: string, secret: string): string {
    const base = `${sessionId}.${tokenId}.${secret}`;
    const mac = computeOptionalHmac(base, this.sessionSecret);
    return mac ? `${base}.${mac}` : base;
  }

  private parseFallbackToken(
    rawToken: string,
  ): { sessionId: string; tokenId: string; secret: string } | null {
    if (typeof rawToken !== 'string') return null;
    const trimmed = rawToken.trim();
    if (!trimmed || trimmed.length > 320) return null;
    const parts = trimmed.split('.');
    if (parts.length !== 3 && parts.length !== 4) return null;
    const [sessionId, tokenId, secret, mac] = parts;
    if (!GUEST_SESSION_ID_PATTERN.test(sessionId)) return null;
    if (!/^[A-Za-z0-9_-]{8,48}$/.test(tokenId)) return null;
    if (!/^[A-Za-z0-9_-]{20,128}$/.test(secret)) return null;
    if (!verifyOptionalHmac(`${sessionId}.${tokenId}.${secret}`, mac, this.sessionSecret)) {
      return null;
    }
    return { sessionId, tokenId, secret };
  }

  async createSession(): Promise<IssuedGuestCredentials> {
    const now = this.nowProvider();
    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const expiresAt = new Date(nowMs + this.ttlMs).toISOString();
    const fallbackExpiresAt = new Date(nowMs + this.fallbackTokenTtlMs).toISOString();

    const sessionId = `guest_${crypto.randomBytes(24).toString('base64url')}`;
    const cookieSecret = crypto.randomBytes(32).toString('base64url');
    const fallbackTokenId = crypto.randomBytes(12).toString('base64url');
    const fallbackSecret = crypto.randomBytes(32).toString('base64url');

    const record: GuestSessionRecord = {
      sessionId,
      tokenHash: sha256Hex(cookieSecret),
      fallbackTokenId,
      fallbackTokenHash: sha256Hex(`${fallbackTokenId}.${fallbackSecret}`),
      fallbackExpiresAt,
      previousFallbackTokenHash: null,
      previousFallbackGraceUntil: null,
      status: 'active',
      createdAt: nowIso,
      lastActiveAt: nowIso,
      expiresAt,
      revokedAt: null,
    };

    await this.client
      .doc(this.sessionDocPath(sessionId))
      .set(record as unknown as Record<string, unknown>);

    return {
      record,
      cookieToken: this.formatCookieToken(sessionId, cookieSecret),
      fallbackToken: this.formatFallbackToken(sessionId, fallbackTokenId, fallbackSecret),
      fallbackExpiresAt,
    };
  }

  async verifyCookieToken(
    rawCookieToken: string | undefined,
    options: { forceTouch?: boolean } = {},
  ): Promise<VerifiedGuestSessionResult> {
    if (!rawCookieToken) {
      return { valid: false, reason: 'missing' };
    }
    const parsed = this.parseCookieToken(rawCookieToken);
    if (!parsed) {
      return { valid: false, reason: 'malformed' };
    }

    const snap = await this.client.doc(this.sessionDocPath(parsed.sessionId)).get();
    if (!snap.exists) {
      return { valid: false, reason: 'not_found' };
    }
    const record = snap.data() as unknown as GuestSessionRecord | undefined;
    if (!record || record.sessionId !== parsed.sessionId) {
      return { valid: false, reason: 'not_found' };
    }
    if (record.status === 'revoked') {
      return { valid: false, reason: 'revoked', record };
    }

    const now = this.nowProvider();
    const nowMs = now.getTime();
    const expiresMs = Date.parse(record.expiresAt);
    if (!Number.isFinite(expiresMs) || nowMs >= expiresMs) {
      return { valid: false, reason: 'expired', record };
    }

    if (!safeHashEqual(record.tokenHash, parsed.secret)) {
      return { valid: false, reason: 'invalid_credential' };
    }

    const updatedRecord = await this.touchActivity(record, now, options.forceTouch);
    return { valid: true, record: updatedRecord };
  }

  async verifyFallbackToken(
    rawFallbackToken: string | undefined,
    options: { rotate?: boolean; forceTouch?: boolean } = {},
  ): Promise<VerifiedGuestSessionResult> {
    if (!rawFallbackToken) {
      return { valid: false, reason: 'missing' };
    }
    const parsed = this.parseFallbackToken(rawFallbackToken);
    if (!parsed) {
      return { valid: false, reason: 'malformed' };
    }

    const snap = await this.client.doc(this.sessionDocPath(parsed.sessionId)).get();
    if (!snap.exists) {
      return { valid: false, reason: 'not_found' };
    }
    const record = snap.data() as unknown as GuestSessionRecord | undefined;
    if (!record || record.sessionId !== parsed.sessionId) {
      return { valid: false, reason: 'not_found' };
    }
    if (record.status === 'revoked') {
      return { valid: false, reason: 'revoked', record };
    }

    const now = this.nowProvider();
    const nowMs = now.getTime();
    const sessionExpiresMs = Date.parse(record.expiresAt);
    if (!Number.isFinite(sessionExpiresMs) || nowMs >= sessionExpiresMs) {
      return { valid: false, reason: 'expired', record };
    }

    const compositeSecret = `${parsed.tokenId}.${parsed.secret}`;
    const matchesCurrent = safeHashEqual(record.fallbackTokenHash, compositeSecret);
    const graceUntilMs = record.previousFallbackGraceUntil
      ? Date.parse(record.previousFallbackGraceUntil)
      : 0;
    const matchesGrace =
      !matchesCurrent &&
      Number.isFinite(graceUntilMs) &&
      nowMs < graceUntilMs &&
      safeHashEqual(record.previousFallbackTokenHash, compositeSecret);

    if (!matchesCurrent && !matchesGrace) {
      return { valid: false, reason: 'invalid_credential' };
    }

    if (matchesCurrent) {
      const fallbackExpMs = record.fallbackExpiresAt ? Date.parse(record.fallbackExpiresAt) : 0;
      if (!Number.isFinite(fallbackExpMs) || nowMs >= fallbackExpMs) {
        return { valid: false, reason: 'expired', record };
      }
    }

    if (options.rotate) {
      const nextTokenId = crypto.randomBytes(12).toString('base64url');
      const nextSecret = crypto.randomBytes(32).toString('base64url');
      const nextExpiresAt = new Date(nowMs + this.fallbackTokenTtlMs).toISOString();
      const nextSessionExpiresAt = new Date(nowMs + this.ttlMs).toISOString();
      const nextRecord: GuestSessionRecord = {
        ...record,
        previousFallbackTokenHash: record.fallbackTokenHash ?? null,
        previousFallbackGraceUntil: new Date(nowMs + FALLBACK_GRACE_MS).toISOString(),
        fallbackTokenId: nextTokenId,
        fallbackTokenHash: sha256Hex(`${nextTokenId}.${nextSecret}`),
        fallbackExpiresAt: nextExpiresAt,
        lastActiveAt: now.toISOString(),
        expiresAt: nextSessionExpiresAt,
      };
      await this.client
        .doc(this.sessionDocPath(record.sessionId))
        .set(nextRecord as unknown as Record<string, unknown>, { merge: true });
      return {
        valid: true,
        record: nextRecord,
        rotatedFallback: {
          fallbackToken: this.formatFallbackToken(record.sessionId, nextTokenId, nextSecret),
          fallbackExpiresAt: nextExpiresAt,
        },
      };
    }

    const updatedRecord = await this.touchActivity(record, now, options.forceTouch);
    return { valid: true, record: updatedRecord };
  }

  async issueFallbackForSession(sessionId: string): Promise<{
    fallbackToken: string;
    fallbackExpiresAt: string;
    cookieToken?: string;
    record: GuestSessionRecord;
  } | null> {
    if (!GUEST_SESSION_ID_PATTERN.test(sessionId)) return null;
    const snap = await this.client.doc(this.sessionDocPath(sessionId)).get();
    if (!snap.exists) return null;
    const record = snap.data() as unknown as GuestSessionRecord | undefined;
    if (!record || record.status !== 'active') return null;

    const now = this.nowProvider();
    const nowMs = now.getTime();
    if (nowMs >= Date.parse(record.expiresAt)) return null;

    const nextTokenId = crypto.randomBytes(12).toString('base64url');
    const nextSecret = crypto.randomBytes(32).toString('base64url');
    const nextExpiresAt = new Date(nowMs + this.fallbackTokenTtlMs).toISOString();
    const nextSessionExpiresAt = new Date(nowMs + this.ttlMs).toISOString();

    const updated: GuestSessionRecord = {
      ...record,
      previousFallbackTokenHash: record.fallbackTokenHash ?? null,
      previousFallbackGraceUntil: new Date(nowMs + FALLBACK_GRACE_MS).toISOString(),
      fallbackTokenId: nextTokenId,
      fallbackTokenHash: sha256Hex(`${nextTokenId}.${nextSecret}`),
      fallbackExpiresAt: nextExpiresAt,
      lastActiveAt: now.toISOString(),
      expiresAt: nextSessionExpiresAt,
    };

    await this.client
      .doc(this.sessionDocPath(sessionId))
      .set(updated as unknown as Record<string, unknown>, { merge: true });

    return {
      fallbackToken: this.formatFallbackToken(sessionId, nextTokenId, nextSecret),
      fallbackExpiresAt: nextExpiresAt,
      record: updated,
    };
  }

  private async touchActivity(
    record: GuestSessionRecord,
    now: Date,
    forceTouch = false,
  ): Promise<GuestSessionRecord> {
    const nowMs = now.getTime();
    const lastActiveMs = Date.parse(record.lastActiveAt);
    const shouldPersistTouch =
      forceTouch ||
      !Number.isFinite(lastActiveMs) ||
      nowMs - lastActiveMs >= ACTIVITY_REFRESH_THROTTLE_MS;

    if (!shouldPersistTouch) {
      return record;
    }

    const updated: GuestSessionRecord = {
      ...record,
      lastActiveAt: now.toISOString(),
      expiresAt: new Date(nowMs + this.ttlMs).toISOString(),
    };

    await this.client
      .doc(this.sessionDocPath(record.sessionId))
      .set(
        {
          lastActiveAt: updated.lastActiveAt,
          expiresAt: updated.expiresAt,
        },
        { merge: true },
      );

    return updated;
  }

  async revokeSession(sessionId: string): Promise<{ revoked: boolean }> {
    if (!GUEST_SESSION_ID_PATTERN.test(sessionId)) {
      return { revoked: false };
    }
    const ref = this.client.doc(this.sessionDocPath(sessionId));
    const snap = await ref.get();
    if (!snap.exists) {
      return { revoked: false };
    }
    const nowIso = this.nowProvider().toISOString();
    await ref.set(
      {
        status: 'revoked',
        revokedAt: nowIso,
        tokenHash: '',
        fallbackTokenId: null,
        fallbackTokenHash: null,
        fallbackExpiresAt: null,
        previousFallbackTokenHash: null,
        previousFallbackGraceUntil: null,
      },
      { merge: true },
    );
    return { revoked: true };
  }

  async getSessionRecord(sessionId: string): Promise<GuestSessionRecord | null> {
    if (!GUEST_SESSION_ID_PATTERN.test(sessionId)) return null;
    const snap = await this.client.doc(this.sessionDocPath(sessionId)).get();
    if (!snap.exists) return null;
    return (snap.data() as unknown as GuestSessionRecord | undefined) ?? null;
  }

  async listExpiredSessionIds(limit = 50): Promise<string[]> {
    const nowIso = this.nowProvider().toISOString();
    const rows = await this.client.listCollection(this.collectionPath, {
      orderByField: 'expiresAt',
      orderDirection: 'asc',
      limit: Math.max(1, Math.min(limit, 200)),
    });
    const expiredIds: string[] = [];
    for (const row of rows) {
      const expiresAt = typeof row.data.expiresAt === 'string' ? row.data.expiresAt : '';
      const status = row.data.status;
      if (status === 'revoked' || (expiresAt && expiresAt <= nowIso)) {
        if (GUEST_SESSION_ID_PATTERN.test(row.id)) {
          expiredIds.push(row.id);
        }
      }
    }
    return expiredIds;
  }

  async deleteSessionRecord(sessionId: string): Promise<void> {
    if (!GUEST_SESSION_ID_PATTERN.test(sessionId)) return;
    await this.client.doc(this.sessionDocPath(sessionId)).delete();
  }
}
