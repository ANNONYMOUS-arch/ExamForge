import crypto from 'node:crypto';
import {
  getUtcMonthKey,
  SessionUsageLedger,
  sessionUsageLedger,
  type UsageQuotaKind,
} from './costTracker';

export interface ServerMonthlyUsageRecord {
  userId: string;
  monthKey: string;
  generationsUsed: number;
  verificationsUsed: number;
  summariesUsed: number;
  uploadsUsed: number;
  spendUsd: number;
  updatedAt: string;
}

export class UsagePersistenceError extends Error {
  readonly code = 'USAGE_PERSISTENCE_ERROR';
  readonly httpStatus = 503;

  constructor(message: string) {
    super(message);
    this.name = 'UsagePersistenceError';
  }
}

export interface UsageReserveParams {
  userId: string;
  kind: UsageQuotaKind;
  maxMonthlyLimit: number;
  estimatedCostUsd?: number;
  idempotencyKey?: string;
  now?: Date;
}

export type UsageReserveResult =
  | { allowed: true; record: ServerMonthlyUsageRecord; deduplicated?: boolean }
  | { allowed: false; reason: string; record: ServerMonthlyUsageRecord };

export interface UsageCommitParams {
  userId: string;
  monthKey: string;
  kind: UsageQuotaKind;
  idempotencyKey?: string;
  estimatedCostUsd?: number;
  now?: Date;
}

export interface UsageReleaseParams {
  userId: string;
  monthKey: string;
  kind: UsageQuotaKind;
  idempotencyKey?: string;
  estimatedCostUsd?: number;
}

export interface UsageRepository {
  getMonthlyUsage(userId: string, now?: Date): Promise<ServerMonthlyUsageRecord>;
  reserveAndCommit(params: UsageReserveParams): Promise<UsageReserveResult>;
  commitReserved?(params: UsageCommitParams): Promise<ServerMonthlyUsageRecord>;
  releaseCommitted(params: UsageReleaseParams): Promise<void>;
  verifyUsable?(): Promise<boolean>;
  markUnusable?(): void;
}

export interface FirestoreDocRefLike<T = Record<string, unknown>> {
  id: string;
  path: string;
}

export interface FirestoreDocSnapshotLike<T = Record<string, unknown>> {
  exists: boolean;
  data(): T | undefined;
}

export interface FirestoreTransactionLike {
  get<T = Record<string, unknown>>(
    ref: FirestoreDocRefLike<T>,
  ): Promise<FirestoreDocSnapshotLike<T>>;
  set<T = Record<string, unknown>>(
    ref: FirestoreDocRefLike<T>,
    data: T,
    options?: { merge?: boolean },
  ): void;
}

export interface FirestoreUsageClientLike {
  doc(collectionPath: string, docId: string): FirestoreDocRefLike<any>;
  runTransaction<T>(fn: (tx: FirestoreTransactionLike) => Promise<T>): Promise<T>;
  verifyConnection?(): Promise<boolean>;
}

interface FirestoreIdempotencyRecord {
  userId: string;
  monthKey: string;
  kind: UsageQuotaKind;
  status: 'reserved' | 'committed' | 'released';
  estimatedCostUsd: number;
  updatedAt: string;
}

function getKindField(
  kind: UsageQuotaKind,
): 'generationsUsed' | 'verificationsUsed' | 'summariesUsed' | 'uploadsUsed' {
  switch (kind) {
    case 'generation':
      return 'generationsUsed';
    case 'verification':
      return 'verificationsUsed';
    case 'summary':
      return 'summariesUsed';
    case 'upload':
      return 'uploadsUsed';
  }
}

function formatQuotaExceededMessage(kind: UsageQuotaKind, limit: number): string {
  switch (kind) {
    case 'generation':
      return `Monthly exam generation limit reached (${limit} generations/month).`;
    case 'verification':
      return `Monthly answer verification allowance reached (${limit} verifications/month).`;
    case 'summary':
      return `Monthly smart summary limit reached (${limit} summaries/month).`;
    case 'upload':
      return `Monthly PDF upload limit reached (${limit} PDFs/month).`;
  }
}

function sanitizePersistenceErrorMessage(raw: string): string {
  return raw
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 240);
}

function normalizeNonNegativeInt(value: unknown): number {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

function normalizeNonNegativeCost(value: unknown): number {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Number(num.toFixed(6));
}

function normalizeIdempotencyKey(rawKey?: string): string | null {
  if (typeof rawKey !== 'string') return null;
  const trimmed = rawKey.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 128);
}

function encodeSafeSegment(raw: string): string {
  if (/^[A-Za-z0-9:_-]+$/.test(raw)) {
    return raw;
  }
  const safePrefix = raw.replace(/[^A-Za-z0-9:_-]/g, '_').slice(0, 64);
  const hash = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 12);
  return `${safePrefix}_${hash}`;
}

export class InMemoryUsageRepository implements UsageRepository {
  private readonly processedKeys = new Map<
    string,
    { status: 'reserved' | 'committed' | 'released'; reservationId?: string }
  >();

  constructor(
    private readonly ledger: SessionUsageLedger = sessionUsageLedger,
    private readonly nowProvider: () => Date = () => new Date(),
  ) {}

  async getMonthlyUsage(userId: string, now?: Date): Promise<ServerMonthlyUsageRecord> {
    const targetNow = now ?? this.nowProvider();
    const snapshot = this.ledger.getUserUsageSnapshot(userId, targetNow);
    return {
      userId,
      monthKey: snapshot.monthKey,
      generationsUsed: snapshot.generationsUsed,
      verificationsUsed: snapshot.verificationsUsed,
      summariesUsed: snapshot.summariesUsed,
      uploadsUsed: snapshot.uploadsUsed,
      spendUsd: this.ledger.getCurrentMonthSpendUsd(targetNow),
      updatedAt: targetNow.toISOString(),
    };
  }

  async reserveAndCommit(params: UsageReserveParams): Promise<UsageReserveResult> {
    const targetNow = params.now ?? this.nowProvider();
    const monthKey = getUtcMonthKey(targetNow);
    const idempotencyKey = normalizeIdempotencyKey(params.idempotencyKey);
    const scopedKey = idempotencyKey
      ? `${params.userId}:${monthKey}:${params.kind}:${idempotencyKey}`
      : null;

    if (scopedKey) {
      const existing = this.processedKeys.get(scopedKey);
      if (existing && (existing.status === 'reserved' || existing.status === 'committed')) {
        return {
          allowed: true,
          deduplicated: true,
          record: await this.getMonthlyUsage(params.userId, targetNow),
        };
      }
    }

    const reservation = this.ledger.reserveQuota(
      params.kind,
      params.userId,
      params.maxMonthlyLimit,
      targetNow,
    );
    if (!reservation.allowed) {
      return {
        allowed: false,
        reason: reservation.reason,
        record: await this.getMonthlyUsage(params.userId, targetNow),
      };
    }

    this.ledger.commitReservation(reservation.reservation.reservationId, {
      requestId: reservation.reservation.reservationId,
      model: 'ledger',
      inputTokens: 0,
      outputTokens: 0,
    });

    if (scopedKey) {
      this.processedKeys.set(scopedKey, {
        status: 'committed',
        reservationId: reservation.reservation.reservationId,
      });
    }

    return {
      allowed: true,
      deduplicated: false,
      record: await this.getMonthlyUsage(params.userId, targetNow),
    };
  }

  async commitReserved(params: UsageCommitParams): Promise<ServerMonthlyUsageRecord> {
    return this.getMonthlyUsage(params.userId, params.now);
  }

  async releaseCommitted(): Promise<void> {
    // InMemoryUsageRepository uses SessionUsageLedger's reserve/release slots directly in geminiService.
  }
}

/**
 * Firestore-backed transactional monthly usage repository.
 * Enforces UTC calendar-month partitioning (`usageRecords/${userId}_${monthKey}`), atomic
 * check-and-increment transactions to block concurrent limit bypasses, per-request idempotency
 * deduplication, and strict error propagation (no silent fallback to session memory).
 */
export class FirestoreUsageRepository implements UsageRepository {
  private readonly collectionPath: string;
  private readonly requestsCollectionPath: string;
  private readonly nowProvider: () => Date;
  private cachedUsable: { value: boolean; checkedAtMs: number } | null = null;
  private pendingVerifyPromise: Promise<boolean> | null = null;

  constructor(
    private readonly firestore: FirestoreUsageClientLike,
    options: {
      collectionPath?: string;
      requestsCollectionPath?: string;
      nowProvider?: () => Date;
    } = {},
  ) {
    this.collectionPath = options.collectionPath ?? 'usageRecords';
    this.requestsCollectionPath = options.requestsCollectionPath ?? 'usageRequests';
    this.nowProvider = options.nowProvider ?? (() => new Date());
  }

  private assertValidUserId(userId: string): string {
    if (typeof userId !== 'string') {
      throw new UsagePersistenceError('Authenticated userId is required for Firestore usage tracking.');
    }
    const trimmed = userId.trim();
    if (!trimmed || trimmed.length > 256 || trimmed.includes('..') || /[\0\r\n]/.test(trimmed)) {
      throw new UsagePersistenceError('Invalid userId for Firestore usage tracking.');
    }
    return trimmed;
  }

  private buildDocId(userId: string, monthKey: string): string {
    return `${encodeSafeSegment(userId)}_${monthKey}`;
  }

  private buildIdempotencyDocId(userId: string, monthKey: string, idempotencyKey: string): string {
    return `${encodeSafeSegment(userId)}_${monthKey}_${encodeSafeSegment(idempotencyKey)}`;
  }

  private emptyRecord(userId: string, monthKey: string, now: Date): ServerMonthlyUsageRecord {
    return {
      userId,
      monthKey,
      generationsUsed: 0,
      verificationsUsed: 0,
      summariesUsed: 0,
      uploadsUsed: 0,
      spendUsd: 0,
      updatedAt: now.toISOString(),
    };
  }

  private normalizeExistingRecord(
    userId: string,
    monthKey: string,
    data: Partial<ServerMonthlyUsageRecord>,
    fallbackNow: Date,
  ): ServerMonthlyUsageRecord {
    return {
      userId,
      monthKey,
      generationsUsed: normalizeNonNegativeInt(data.generationsUsed),
      verificationsUsed: normalizeNonNegativeInt(data.verificationsUsed),
      summariesUsed: normalizeNonNegativeInt(data.summariesUsed),
      uploadsUsed: normalizeNonNegativeInt(data.uploadsUsed),
      spendUsd: normalizeNonNegativeCost(data.spendUsd),
      updatedAt:
        typeof data.updatedAt === 'string' && data.updatedAt.trim()
          ? data.updatedAt
          : fallbackNow.toISOString(),
    };
  }

  markUnusable(): void {
    this.cachedUsable = { value: false, checkedAtMs: Date.now() };
  }

  async verifyUsable(): Promise<boolean> {
    const nowMs = Date.now();
    if (this.cachedUsable) {
      const ttlMs = this.cachedUsable.value ? 30_000 : 10_000;
      if (nowMs - this.cachedUsable.checkedAtMs < ttlMs) {
        return this.cachedUsable.value;
      }
    }

    if (this.pendingVerifyPromise) {
      return this.pendingVerifyPromise;
    }

    this.pendingVerifyPromise = (async () => {
      try {
        let ok = false;
        if (typeof this.firestore.verifyConnection === 'function') {
          ok = await this.firestore.verifyConnection();
        } else {
          const probeRef = this.firestore.doc(this.collectionPath, 'examforge-healthcheck');
          await this.firestore.runTransaction(async (tx) => {
            await tx.get(probeRef);
            return true;
          });
          ok = true;
        }
        this.cachedUsable = { value: Boolean(ok), checkedAtMs: Date.now() };
        return Boolean(ok);
      } catch {
        this.cachedUsable = { value: false, checkedAtMs: Date.now() };
        return false;
      } finally {
        this.pendingVerifyPromise = null;
      }
    })();

    return this.pendingVerifyPromise;
  }

  async getMonthlyUsage(userId: string, now?: Date): Promise<ServerMonthlyUsageRecord> {
    const validUserId = this.assertValidUserId(userId);
    const targetNow = now ?? this.nowProvider();
    const monthKey = getUtcMonthKey(targetNow);
    const ref = this.firestore.doc(this.collectionPath, this.buildDocId(validUserId, monthKey));

    try {
      const record = await this.firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists || !snap.data()) {
          return this.emptyRecord(validUserId, monthKey, targetNow);
        }
        return this.normalizeExistingRecord(validUserId, monthKey, snap.data()!, targetNow);
      });
      this.cachedUsable = { value: true, checkedAtMs: Date.now() };
      return record;
    } catch (error) {
      this.markUnusable();
      if (error instanceof UsagePersistenceError) throw error;
      const msg = error instanceof Error ? sanitizePersistenceErrorMessage(error.message) : '';
      throw new UsagePersistenceError(
        msg
          ? `Unable to load usage ledger from Firestore: ${msg}`
          : 'Unable to load usage ledger from Firestore.',
      );
    }
  }

  async reserveAndCommit(params: UsageReserveParams): Promise<UsageReserveResult> {
    const validUserId = this.assertValidUserId(params.userId);
    const targetNow = params.now ?? this.nowProvider();
    const monthKey = getUtcMonthKey(targetNow);
    const usageRef = this.firestore.doc(
      this.collectionPath,
      this.buildDocId(validUserId, monthKey),
    );
    const idempotencyKey = normalizeIdempotencyKey(params.idempotencyKey);
    const reqRef = idempotencyKey
      ? (this.firestore.doc(
          this.requestsCollectionPath,
          this.buildIdempotencyDocId(validUserId, monthKey, idempotencyKey),
        ) as FirestoreDocRefLike<FirestoreIdempotencyRecord>)
      : null;
    const field = getKindField(params.kind);
    const reservedCost = normalizeNonNegativeCost(params.estimatedCostUsd);

    try {
      const result = await this.firestore.runTransaction(async (tx): Promise<UsageReserveResult> => {
        const snap = await tx.get(usageRef);
        const reqSnap = reqRef ? await tx.get<FirestoreIdempotencyRecord>(reqRef) : null;

        const current =
          snap.exists && snap.data()
            ? this.normalizeExistingRecord(validUserId, monthKey, snap.data()!, targetNow)
            : this.emptyRecord(validUserId, monthKey, targetNow);

        if (reqSnap?.exists && reqSnap.data()) {
          const existingReq = reqSnap.data()!;
          if (existingReq.status === 'reserved' || existingReq.status === 'committed') {
            return {
              allowed: true,
              deduplicated: true,
              record: current,
            };
          }
        }

        const currentCount = current[field];
        if (currentCount >= params.maxMonthlyLimit) {
          return {
            allowed: false,
            reason: formatQuotaExceededMessage(params.kind, params.maxMonthlyLimit),
            record: current,
          };
        }

        const updated: ServerMonthlyUsageRecord = {
          ...current,
          [field]: currentCount + 1,
          spendUsd: Number((current.spendUsd + reservedCost).toFixed(6)),
          updatedAt: targetNow.toISOString(),
        };

        tx.set(usageRef, updated, { merge: true });
        if (reqRef) {
          tx.set(
            reqRef,
            {
              userId: validUserId,
              monthKey,
              kind: params.kind,
              status: 'reserved',
              estimatedCostUsd: reservedCost,
              updatedAt: targetNow.toISOString(),
            },
            { merge: true },
          );
        }

        return {
          allowed: true,
          deduplicated: false,
          record: updated,
        };
      });
      this.cachedUsable = { value: true, checkedAtMs: Date.now() };
      return result;
    } catch (error) {
      this.markUnusable();
      if (error instanceof UsagePersistenceError) throw error;
      const msg = error instanceof Error ? sanitizePersistenceErrorMessage(error.message) : '';
      throw new UsagePersistenceError(
        msg
          ? `Failed to update Firestore usage quota transactionally: ${msg}`
          : 'Failed to update Firestore usage quota transactionally.',
      );
    }
  }

  async commitReserved(params: UsageCommitParams): Promise<ServerMonthlyUsageRecord> {
    const validUserId = this.assertValidUserId(params.userId);
    const targetNow = params.now ?? this.nowProvider();
    const usageRef = this.firestore.doc(
      this.collectionPath,
      this.buildDocId(validUserId, params.monthKey),
    );
    const idempotencyKey = normalizeIdempotencyKey(params.idempotencyKey);
    const reqRef = idempotencyKey
      ? (this.firestore.doc(
          this.requestsCollectionPath,
          this.buildIdempotencyDocId(validUserId, params.monthKey, idempotencyKey),
        ) as FirestoreDocRefLike<FirestoreIdempotencyRecord>)
      : null;
    const actualCost = normalizeNonNegativeCost(params.estimatedCostUsd);

    try {
      const record = await this.firestore.runTransaction(async (tx) => {
        const snap = await tx.get(usageRef);
        const reqSnap = reqRef ? await tx.get<FirestoreIdempotencyRecord>(reqRef) : null;

        const current =
          snap.exists && snap.data()
            ? this.normalizeExistingRecord(validUserId, params.monthKey, snap.data()!, targetNow)
            : this.emptyRecord(validUserId, params.monthKey, targetNow);

        if (reqSnap?.exists && reqSnap.data()?.status === 'committed') {
          return current;
        }

        const previouslyReservedCost = normalizeNonNegativeCost(
          reqSnap?.exists ? reqSnap.data()?.estimatedCostUsd : 0,
        );
        const costDelta = Number(Math.max(0, actualCost - previouslyReservedCost).toFixed(6));

        const updated: ServerMonthlyUsageRecord = {
          ...current,
          spendUsd: Number((current.spendUsd + costDelta).toFixed(6)),
          updatedAt: targetNow.toISOString(),
        };

        tx.set(usageRef, updated, { merge: true });
        if (reqRef) {
          tx.set(
            reqRef,
            {
              userId: validUserId,
              monthKey: params.monthKey,
              kind: params.kind,
              status: 'committed',
              estimatedCostUsd: Math.max(actualCost, previouslyReservedCost),
              updatedAt: targetNow.toISOString(),
            },
            { merge: true },
          );
        }

        return updated;
      });
      this.cachedUsable = { value: true, checkedAtMs: Date.now() };
      return record;
    } catch (error) {
      this.markUnusable();
      if (error instanceof UsagePersistenceError) throw error;
      const msg = error instanceof Error ? sanitizePersistenceErrorMessage(error.message) : '';
      throw new UsagePersistenceError(
        msg
          ? `Failed to finalize Firestore usage spend transactionally: ${msg}`
          : 'Failed to finalize Firestore usage spend transactionally.',
      );
    }
  }

  async releaseCommitted(params: UsageReleaseParams): Promise<void> {
    const validUserId = this.assertValidUserId(params.userId);
    const usageRef = this.firestore.doc(
      this.collectionPath,
      this.buildDocId(validUserId, params.monthKey),
    );
    const idempotencyKey = normalizeIdempotencyKey(params.idempotencyKey);
    const reqRef = idempotencyKey
      ? (this.firestore.doc(
          this.requestsCollectionPath,
          this.buildIdempotencyDocId(validUserId, params.monthKey, idempotencyKey),
        ) as FirestoreDocRefLike<FirestoreIdempotencyRecord>)
      : null;
    const field = getKindField(params.kind);
    const now = this.nowProvider();
    const costToSubtract = normalizeNonNegativeCost(params.estimatedCostUsd);

    try {
      await this.firestore.runTransaction(async (tx) => {
        const snap = await tx.get(usageRef);
        const reqSnap = reqRef ? await tx.get<FirestoreIdempotencyRecord>(reqRef) : null;

        if (reqRef && reqSnap?.exists && reqSnap.data()) {
          const reqStatus = reqSnap.data()!.status;
          if (reqStatus !== 'reserved') {
            return;
          }
        }

        if (!snap.exists || !snap.data()) return;
        const current = this.normalizeExistingRecord(validUserId, params.monthKey, snap.data()!, now);
        const currentCount = current[field];
        if (currentCount <= 0) return;

        const reservedCost =
          reqSnap?.exists && reqSnap.data()
            ? normalizeNonNegativeCost(reqSnap.data()!.estimatedCostUsd)
            : costToSubtract;

        const updated: ServerMonthlyUsageRecord = {
          ...current,
          [field]: Math.max(0, currentCount - 1),
          spendUsd: Number(Math.max(0, current.spendUsd - reservedCost).toFixed(6)),
          updatedAt: now.toISOString(),
        };
        tx.set(usageRef, updated, { merge: true });

        if (reqRef) {
          tx.set(
            reqRef,
            {
              userId: validUserId,
              monthKey: params.monthKey,
              kind: params.kind,
              status: 'released',
              estimatedCostUsd: 0,
              updatedAt: now.toISOString(),
            },
            { merge: true },
          );
        }
      });
      this.cachedUsable = { value: true, checkedAtMs: Date.now() };
    } catch (error) {
      this.markUnusable();
      const msg = error instanceof Error ? sanitizePersistenceErrorMessage(error.message) : '';
      throw new UsagePersistenceError(
        msg
          ? `Failed to release Firestore usage slot after failed request: ${msg}`
          : 'Failed to release Firestore usage slot after failed request.',
      );
    }
  }
}
