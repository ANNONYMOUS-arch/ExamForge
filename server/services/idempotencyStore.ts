import crypto from 'node:crypto';
import type { CloudPersistenceClientLike } from './cloudPersistenceRepository';

const DEFAULT_COLLECTION = 'aiIdempotency';
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
const IN_FLIGHT_STALE_MS = 3 * 60 * 1000;
const MAX_CACHED_JSON_BYTES = 800_000;
const MAX_MEMORY_ENTRIES = 500;

interface CachedIdempotencyRecord {
  scopeKey: string;
  userId: string;
  endpoint: string;
  requestFingerprint: string;
  status: 'in_flight' | 'completed';
  responseJson?: string;
  createdAtMs: number;
  updatedAtMs: number;
  expiresAtMs: number;
}

export class IdempotencyConflictError extends Error {
  readonly httpStatus = 409;
  readonly retryable = false;

  constructor(
    public readonly code: 'IDEMPOTENCY_KEY_CONFLICT' | 'DUPLICATE_REQUEST',
    message: string,
  ) {
    super(message);
    this.name = 'IdempotencyConflictError';
  }
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .filter((key) => obj[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`)
    .join(',')}}`;
}

export function computeAiRequestFingerprint(
  endpoint: string,
  rawBody: unknown,
): string {
  let sanitizedBody: unknown = rawBody;
  if (rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)) {
    const clone: Record<string, unknown> = { ...(rawBody as Record<string, unknown>) };
    // Ignore untrusted/ephemeral client fields that the server overrides anyway
    delete clone.userId;
    delete clone.usage;
    delete clone.requestId;
    sanitizedBody = clone;
  }
  return crypto
    .createHash('sha256')
    .update(`${endpoint}\0${stableStringify(sanitizedBody)}`)
    .digest('hex');
}

function encodeScopeDocId(userId: string, endpoint: string, idempotencyKey: string): string {
  return crypto
    .createHash('sha256')
    .update(`${userId}\0${endpoint}\0${idempotencyKey}`)
    .digest('hex');
}

export class AiIdempotencyStore {
  private readonly memoryEntries = new Map<string, CachedIdempotencyRecord>();
  private readonly localLocks = new Set<string>();
  private readonly nowProvider: () => number;
  private readonly ttlMs: number;

  constructor(
    private readonly client?: CloudPersistenceClientLike | null,
    options: { nowProvider?: () => number; ttlMs?: number } = {},
  ) {
    this.nowProvider = options.nowProvider ?? (() => Date.now());
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  }

  private pruneMemory(nowMs: number): void {
    for (const [key, entry] of this.memoryEntries.entries()) {
      if (entry.expiresAtMs <= nowMs) {
        this.memoryEntries.delete(key);
      }
    }
    if (this.memoryEntries.size > MAX_MEMORY_ENTRIES) {
      const oldestKey = this.memoryEntries.keys().next().value;
      if (oldestKey) {
        this.memoryEntries.delete(oldestKey);
      }
    }
  }

  async execute<T>(params: {
    userId: string;
    endpoint: string;
    idempotencyKey?: string;
    requestBody: unknown;
    work: () => Promise<T>;
  }): Promise<{ value: T; replayed: boolean }> {
    const rawKey = params.idempotencyKey?.trim();
    if (!rawKey) {
      return { value: await params.work(), replayed: false };
    }

    const nowMs = this.nowProvider();
    this.pruneMemory(nowMs);
    const scopeId = encodeScopeDocId(params.userId, params.endpoint, rawKey);
    const fingerprint = computeAiRequestFingerprint(params.endpoint, params.requestBody);

    // 1. Check in-process single-flight lock immediately
    if (this.localLocks.has(scopeId)) {
      throw new IdempotencyConflictError(
        'DUPLICATE_REQUEST',
        'A request with this Idempotency-Key is already in progress. Please wait for it to finish.',
      );
    }

    // 2. Check in-memory completed cache
    const memEntry = this.memoryEntries.get(scopeId);
    if (memEntry && memEntry.expiresAtMs > nowMs) {
      if (memEntry.requestFingerprint !== fingerprint) {
        throw new IdempotencyConflictError(
          'IDEMPOTENCY_KEY_CONFLICT',
          'Idempotency-Key was already used with different request parameters.',
        );
      }
      if (memEntry.status === 'completed' && memEntry.responseJson) {
        return { value: JSON.parse(memEntry.responseJson) as T, replayed: true };
      }
    }

    // 3. Check persistent Firestore idempotency record when configured
    if (this.client) {
      try {
        const snap = await this.client.doc(`${DEFAULT_COLLECTION}/${scopeId}`).get();
        if (snap.exists) {
          const data = snap.data() as unknown as Partial<CachedIdempotencyRecord> | undefined;
          if (data && typeof data.expiresAtMs === 'number' && data.expiresAtMs > nowMs) {
            if (data.requestFingerprint !== fingerprint) {
              throw new IdempotencyConflictError(
                'IDEMPOTENCY_KEY_CONFLICT',
                'Idempotency-Key was already used with different request parameters.',
              );
            }
            if (data.status === 'completed' && typeof data.responseJson === 'string') {
              this.memoryEntries.set(scopeId, data as CachedIdempotencyRecord);
              return { value: JSON.parse(data.responseJson) as T, replayed: true };
            }
            if (
              data.status === 'in_flight' &&
              typeof data.updatedAtMs === 'number' &&
              nowMs - data.updatedAtMs < IN_FLIGHT_STALE_MS
            ) {
              throw new IdempotencyConflictError(
                'DUPLICATE_REQUEST',
                'A request with this Idempotency-Key is already running.',
              );
            }
          }
        }
      } catch (err) {
        if (err instanceof IdempotencyConflictError) {
          throw err;
        }
        // Best-effort Firestore idempotency read failure should not crash valid requests when in-memory lock is clear
      }
    }

    this.localLocks.add(scopeId);
    const inFlightRecord: CachedIdempotencyRecord = {
      scopeKey: scopeId,
      userId: params.userId,
      endpoint: params.endpoint,
      requestFingerprint: fingerprint,
      status: 'in_flight',
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      expiresAtMs: nowMs + this.ttlMs,
    };

    if (this.client) {
      try {
        await this.client
          .doc(`${DEFAULT_COLLECTION}/${scopeId}`)
          .set(inFlightRecord as unknown as Record<string, unknown>);
      } catch {
        // Non-fatal
      }
    }

    try {
      const value = await params.work();
      const finishedMs = this.nowProvider();
      const serialized = JSON.stringify(value);
      const completedRecord: CachedIdempotencyRecord = {
        scopeKey: scopeId,
        userId: params.userId,
        endpoint: params.endpoint,
        requestFingerprint: fingerprint,
        status: 'completed',
        responseJson: serialized,
        createdAtMs: nowMs,
        updatedAtMs: finishedMs,
        expiresAtMs: finishedMs + this.ttlMs,
      };

      if (Buffer.byteLength(serialized, 'utf8') <= MAX_CACHED_JSON_BYTES) {
        this.memoryEntries.set(scopeId, completedRecord);
        if (this.client) {
          try {
            await this.client
              .doc(`${DEFAULT_COLLECTION}/${scopeId}`)
              .set(completedRecord as unknown as Record<string, unknown>);
          } catch {
            // Non-fatal
          }
        }
      }

      return { value, replayed: false };
    } catch (error) {
      if (this.client) {
        try {
          await this.client.doc(`${DEFAULT_COLLECTION}/${scopeId}`).delete();
        } catch {
          // Non-fatal cleanup
        }
      }
      throw error;
    } finally {
      this.localLocks.delete(scopeId);
    }
  }
}
