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
  now?: Date;
}

export type UsageReserveResult =
  | { allowed: true; record: ServerMonthlyUsageRecord }
  | { allowed: false; reason: string; record: ServerMonthlyUsageRecord };

export interface UsageRepository {
  getMonthlyUsage(userId: string, now?: Date): Promise<ServerMonthlyUsageRecord>;
  reserveAndCommit(params: UsageReserveParams): Promise<UsageReserveResult>;
  releaseCommitted(params: {
    userId: string;
    monthKey: string;
    kind: UsageQuotaKind;
    estimatedCostUsd?: number;
  }): Promise<void>;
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
  doc(collectionPath: string, docId: string): FirestoreDocRefLike<ServerMonthlyUsageRecord>;
  runTransaction<T>(fn: (tx: FirestoreTransactionLike) => Promise<T>): Promise<T>;
}

function getKindField(
  kind: UsageQuotaKind,
): 'generationsUsed' | 'verificationsUsed' | 'summariesUsed' {
  switch (kind) {
    case 'generation':
      return 'generationsUsed';
    case 'verification':
      return 'verificationsUsed';
    case 'summary':
      return 'summariesUsed';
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
  }
}

export class InMemoryUsageRepository implements UsageRepository {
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
      spendUsd: this.ledger.getCurrentMonthSpendUsd(targetNow),
      updatedAt: targetNow.toISOString(),
    };
  }

  async reserveAndCommit(params: UsageReserveParams): Promise<UsageReserveResult> {
    const targetNow = params.now ?? this.nowProvider();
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

    return {
      allowed: true,
      record: await this.getMonthlyUsage(params.userId, targetNow),
    };
  }

  async releaseCommitted(): Promise<void> {
    // InMemoryUsageRepository uses SessionUsageLedger's reserve/release slots directly in geminiService.
  }
}

/**
 * Firestore-backed transactional monthly usage repository (ready for live Firebase Admin/Client SDK wiring).
 * Enforces UTC calendar-month partitioning (`usageRecords/${userId}_${monthKey}`), atomic
 * check-and-increment transactions to block concurrent limit bypasses, and strict error propagation.
 */
export class FirestoreUsageRepository implements UsageRepository {
  private readonly collectionPath: string;
  private readonly nowProvider: () => Date;

  constructor(
    private readonly firestore: FirestoreUsageClientLike,
    options: { collectionPath?: string; nowProvider?: () => Date } = {},
  ) {
    this.collectionPath = options.collectionPath ?? 'usageRecords';
    this.nowProvider = options.nowProvider ?? (() => new Date());
  }

  private buildDocId(userId: string, monthKey: string): string {
    const safeUserId = userId.replace(/[^A-Za-z0-9:_-]/g, '_');
    return `${safeUserId}_${monthKey}`;
  }

  private emptyRecord(userId: string, monthKey: string, now: Date): ServerMonthlyUsageRecord {
    return {
      userId,
      monthKey,
      generationsUsed: 0,
      verificationsUsed: 0,
      summariesUsed: 0,
      spendUsd: 0,
      updatedAt: now.toISOString(),
    };
  }

  async getMonthlyUsage(userId: string, now?: Date): Promise<ServerMonthlyUsageRecord> {
    if (!userId.trim()) {
      throw new UsagePersistenceError('Authenticated userId is required to read monthly usage.');
    }
    const targetNow = now ?? this.nowProvider();
    const monthKey = getUtcMonthKey(targetNow);
    const ref = this.firestore.doc(this.collectionPath, this.buildDocId(userId, monthKey));

    try {
      return await this.firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists || !snap.data()) {
          return this.emptyRecord(userId, monthKey, targetNow);
        }
        const existing = snap.data()!;
        return {
          userId,
          monthKey,
          generationsUsed: Number(existing.generationsUsed ?? 0),
          verificationsUsed: Number(existing.verificationsUsed ?? 0),
          summariesUsed: Number(existing.summariesUsed ?? 0),
          spendUsd: Number(existing.spendUsd ?? 0),
          updatedAt: existing.updatedAt || targetNow.toISOString(),
        };
      });
    } catch (error) {
      if (error instanceof UsagePersistenceError) throw error;
      throw new UsagePersistenceError(
        error instanceof Error
          ? `Unable to load usage ledger from Firestore: ${error.message}`
          : 'Unable to load usage ledger from Firestore.',
      );
    }
  }

  async reserveAndCommit(params: UsageReserveParams): Promise<UsageReserveResult> {
    if (!params.userId.trim()) {
      throw new UsagePersistenceError('Authenticated userId is required to reserve monthly quota.');
    }
    const targetNow = params.now ?? this.nowProvider();
    const monthKey = getUtcMonthKey(targetNow);
    const ref = this.firestore.doc(this.collectionPath, this.buildDocId(params.userId, monthKey));
    const field = getKindField(params.kind);

    try {
      return await this.firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const current =
          snap.exists && snap.data()
            ? {
                userId: params.userId,
                monthKey,
                generationsUsed: Number(snap.data()!.generationsUsed ?? 0),
                verificationsUsed: Number(snap.data()!.verificationsUsed ?? 0),
                summariesUsed: Number(snap.data()!.summariesUsed ?? 0),
                spendUsd: Number(snap.data()!.spendUsd ?? 0),
                updatedAt: snap.data()!.updatedAt || targetNow.toISOString(),
              }
            : this.emptyRecord(params.userId, monthKey, targetNow);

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
          spendUsd: Number(
            (current.spendUsd + Math.max(0, params.estimatedCostUsd ?? 0)).toFixed(6),
          ),
          updatedAt: targetNow.toISOString(),
        };

        tx.set(ref, updated, { merge: true });
        return {
          allowed: true,
          record: updated,
        };
      });
    } catch (error) {
      if (error instanceof UsagePersistenceError) throw error;
      throw new UsagePersistenceError(
        error instanceof Error
          ? `Failed to update Firestore usage quota transactionally: ${error.message}`
          : 'Failed to update Firestore usage quota transactionally.',
      );
    }
  }

  async releaseCommitted(params: {
    userId: string;
    monthKey: string;
    kind: UsageQuotaKind;
    estimatedCostUsd?: number;
  }): Promise<void> {
    const ref = this.firestore.doc(
      this.collectionPath,
      this.buildDocId(params.userId, params.monthKey),
    );
    const field = getKindField(params.kind);
    const now = this.nowProvider();

    try {
      await this.firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists || !snap.data()) return;
        const current = snap.data()!;
        const currentCount = Number(current[field] ?? 0);
        if (currentCount <= 0) return;

        const updated: ServerMonthlyUsageRecord = {
          ...current,
          userId: params.userId,
          monthKey: params.monthKey,
          [field]: Math.max(0, currentCount - 1),
          spendUsd: Number(
            Math.max(0, Number(current.spendUsd ?? 0) - Math.max(0, params.estimatedCostUsd ?? 0)).toFixed(6),
          ),
          updatedAt: now.toISOString(),
        };
        tx.set(ref, updated, { merge: true });
      });
    } catch (error) {
      throw new UsagePersistenceError(
        error instanceof Error
          ? `Failed to release Firestore usage slot after failed request: ${error.message}`
          : 'Failed to release Firestore usage slot after failed request.',
      );
    }
  }
}
