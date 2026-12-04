import type {
  ApiConsumptionRecord,
  SummaryFormat,
  SummaryLength,
  TheoryQuestionFormat,
} from '../../src/types/domain';
import type { ServerSpendingPolicy } from '../config/usageLimits';
import { checkGlobalSpendingCeiling, type QuotaCheckResult, type SpendingCheckResult } from './usagePolicy';

// Conservative token estimation and cost bounds for free-tier / configurable Gemini models.
// Note: Free tier incurs $0 on Gemini free quota when eligible, while paid/metered tracking uses
// conservative reference rates so the configurable spending cap reliably protects budgets.
const REFERENCE_INPUT_RATE_PER_1M_USD = 0.3;
const REFERENCE_OUTPUT_RATE_PER_1M_USD = 2.5;

export function estimateTokenCount(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

export function calculateMaxOutputTokens(targetQuestions: number): number {
  const bounded = Math.max(1, Math.min(20, Math.floor(targetQuestions)));
  // ~350-420 tokens per rich OBJ item + overhead buffer, capped strictly.
  return Math.min(8192, Math.max(1500, bounded * 450));
}

export function calculateTheoryMaxOutputTokens(
  targetQuestions: number,
  format: TheoryQuestionFormat,
): number {
  const bounded = Math.max(1, Math.min(10, Math.floor(targetQuestions)));
  const tokensPerQuestion =
    format === 'short_answer' ? 900 : format === 'mixed' ? 1250 : 1450;
  return Math.min(8192, Math.max(2048, bounded * tokensPerQuestion));
}

export function estimateGeminiCostUsd(
  _model: string,
  inputTokens: number,
  outputTokens: number,
): number {
  const safeInput = Math.max(0, inputTokens);
  const safeOutput = Math.max(0, outputTokens);
  const cost =
    (safeInput / 1_000_000) * REFERENCE_INPUT_RATE_PER_1M_USD +
    (safeOutput / 1_000_000) * REFERENCE_OUTPUT_RATE_PER_1M_USD;
  return Number(cost.toFixed(6));
}

export function estimateProjectedRequestCostUsd(
  totalDocumentChars: number,
  requestedQuestionCount: number,
  model: string,
): number {
  const projectedInputTokens = Math.ceil(totalDocumentChars / 4) + 1200;
  const projectedOutputTokens = requestedQuestionCount * 450;
  return estimateGeminiCostUsd(model, projectedInputTokens, projectedOutputTokens);
}

export function estimateProjectedTheoryRequestCostUsd(
  totalDocumentChars: number,
  requestedQuestionCount: number,
  format: TheoryQuestionFormat,
  model: string,
): number {
  const projectedInputTokens = Math.ceil(totalDocumentChars / 4) + 1600;
  const tokensPerQuestion =
    format === 'short_answer' ? 900 : format === 'mixed' ? 1250 : 1450;
  const projectedOutputTokens = requestedQuestionCount * tokensPerQuestion;
  return estimateGeminiCostUsd(model, projectedInputTokens, projectedOutputTokens);
}

export function calculateVerificationMaxOutputTokens(
  objCount: number,
  theoryCount: number,
  structuredTheoryCount: number = 0,
): number {
  const boundedObj = Math.max(0, Math.min(20, Math.floor(objCount)));
  const boundedTheory = Math.max(0, Math.min(10, Math.floor(theoryCount)));
  const boundedStructured = Math.max(0, Math.min(boundedTheory, Math.floor(structuredTheoryCount)));
  const nonStructuredTheory = boundedTheory - boundedStructured;
  const estimated =
    boundedObj * 450 + nonStructuredTheory * 850 + boundedStructured * 1200 + 500;
  return Math.min(8192, Math.max(1500, estimated));
}

export function estimateProjectedVerificationCostUsd(
  relevantSourceChars: number,
  objCount: number,
  theoryCount: number,
  model: string,
): number {
  const projectedInputTokens =
    Math.ceil(relevantSourceChars / 4) + objCount * 220 + theoryCount * 380 + 900;
  const projectedOutputTokens = objCount * 420 + theoryCount * 800;
  return estimateGeminiCostUsd(model, projectedInputTokens, projectedOutputTokens);
}

export function calculateSummaryMaxOutputTokens(
  length: SummaryLength,
  configuredCap: number = 8000,
): number {
  const safeCap = Math.max(512, Math.min(32_768, Math.floor(configuredCap)));
  const target =
    length === 'short' ? 2000 : length === 'medium' ? 4000 : 8000;
  return Math.min(safeCap, target);
}

export function estimateProjectedSummaryCostUsd(
  totalDocumentChars: number,
  sectionCount: number,
  format: SummaryFormat,
  length: SummaryLength,
  model: string,
): number {
  const boundedSections = Math.max(1, Math.min(50, sectionCount));
  const perSectionOutputTokens =
    length === 'short' ? 650 : length === 'medium' ? 1100 : 1700;
  const consolidationOutputTokens =
    format === 'quick' ? 900 : length === 'detailed' ? 1800 : 1200;
  const projectedInputTokens =
    Math.ceil(totalDocumentChars / 4) + boundedSections * 450 + 1100;
  const projectedOutputTokens =
    boundedSections * perSectionOutputTokens + consolidationOutputTokens;
  return estimateGeminiCostUsd(model, projectedInputTokens, projectedOutputTokens);
}

export function getUtcMonthKey(date: Date = new Date()): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export type UsageQuotaKind = 'generation' | 'verification' | 'summary' | 'upload';

export interface QuotaReservation {
  reservationId: string;
  userId: string;
  monthKey: string;
  kind: UsageQuotaKind;
  remainingAfterReservation: number;
}

export interface UserMonthlyUsageSnapshot {
  userId: string;
  monthKey: string;
  generationsUsed: number;
  generationsPending: number;
  verificationsUsed: number;
  verificationsPending: number;
  summariesUsed: number;
  summariesPending: number;
  uploadsUsed: number;
  uploadsPending: number;
}

interface PendingReservationRecord {
  userId: string;
  monthKey: string;
  kind: UsageQuotaKind;
  released: boolean;
  committed: boolean;
}

/**
 * In-memory session usage & API consumption ledger with UTC calendar-month partitioning
 * and atomic reserve/commit/release slots so concurrent or failing requests never leak quota.
 */
export class SessionUsageLedger {
  private readonly generationsByMonthUser = new Map<string, number>();
  private readonly pendingGenerationsByMonthUser = new Map<string, number>();
  private readonly verificationsByMonthUser = new Map<string, number>();
  private readonly pendingVerificationsByMonthUser = new Map<string, number>();
  private readonly summariesByMonthUser = new Map<string, number>();
  private readonly pendingSummariesByMonthUser = new Map<string, number>();
  private readonly uploadsByMonthUser = new Map<string, number>();
  private readonly pendingUploadsByMonthUser = new Map<string, number>();
  private readonly spendByMonth = new Map<string, number>();
  private readonly reservations = new Map<string, PendingReservationRecord>();
  private readonly consumptionRecords: ApiConsumptionRecord[] = [];
  private readonly nowProvider: () => Date;
  private reservationSeq = 0;

  constructor(nowProvider: () => Date = () => new Date()) {
    this.nowProvider = nowProvider;
  }

  private getKey(userId: string, now?: Date): { monthKey: string; compositeKey: string } {
    const monthKey = getUtcMonthKey(now ?? this.nowProvider());
    return { monthKey, compositeKey: `${monthKey}::${userId}` };
  }

  getUserGenerationCount(userId: string, now?: Date): number {
    const { compositeKey } = this.getKey(userId, now);
    return this.generationsByMonthUser.get(compositeKey) ?? 0;
  }

  getUserVerificationCount(userId: string, now?: Date): number {
    const { compositeKey } = this.getKey(userId, now);
    return this.verificationsByMonthUser.get(compositeKey) ?? 0;
  }

  getUserSummaryCount(userId: string, now?: Date): number {
    const { compositeKey } = this.getKey(userId, now);
    return this.summariesByMonthUser.get(compositeKey) ?? 0;
  }

  getUserUploadCount(userId: string, now?: Date): number {
    const { compositeKey } = this.getKey(userId, now);
    return this.uploadsByMonthUser.get(compositeKey) ?? 0;
  }

  getUserUsageSnapshot(userId: string, now?: Date): UserMonthlyUsageSnapshot {
    const { monthKey, compositeKey } = this.getKey(userId, now);
    return {
      userId,
      monthKey,
      generationsUsed: this.generationsByMonthUser.get(compositeKey) ?? 0,
      generationsPending: this.pendingGenerationsByMonthUser.get(compositeKey) ?? 0,
      verificationsUsed: this.verificationsByMonthUser.get(compositeKey) ?? 0,
      verificationsPending: this.pendingVerificationsByMonthUser.get(compositeKey) ?? 0,
      summariesUsed: this.summariesByMonthUser.get(compositeKey) ?? 0,
      summariesPending: this.pendingSummariesByMonthUser.get(compositeKey) ?? 0,
      uploadsUsed: this.uploadsByMonthUser.get(compositeKey) ?? 0,
      uploadsPending: this.pendingUploadsByMonthUser.get(compositeKey) ?? 0,
    };
  }

  checkUserMonthlyGenerationQuota(
    userId: string,
    maxMonthlyGenerations: number,
    now?: Date,
  ): QuotaCheckResult {
    const { compositeKey } = this.getKey(userId, now);
    const used =
      (this.generationsByMonthUser.get(compositeKey) ?? 0) +
      (this.pendingGenerationsByMonthUser.get(compositeKey) ?? 0);
    if (used >= maxMonthlyGenerations) {
      return {
        allowed: false,
        remaining: 0,
        reason: `Monthly exam generation limit reached (${maxMonthlyGenerations} generations/month).`,
      };
    }
    return {
      allowed: true,
      remaining: maxMonthlyGenerations - used,
    };
  }

  checkUserMonthlyVerificationQuota(
    userId: string,
    maxMonthlyVerifications: number,
    now?: Date,
  ): QuotaCheckResult {
    const { compositeKey } = this.getKey(userId, now);
    const used =
      (this.verificationsByMonthUser.get(compositeKey) ?? 0) +
      (this.pendingVerificationsByMonthUser.get(compositeKey) ?? 0);
    if (used >= maxMonthlyVerifications) {
      return {
        allowed: false,
        remaining: 0,
        reason: `Monthly answer verification allowance reached (${maxMonthlyVerifications} verifications/month).`,
      };
    }
    return {
      allowed: true,
      remaining: maxMonthlyVerifications - used,
    };
  }

  checkUserMonthlySummaryQuota(
    userId: string,
    maxMonthlySummaries: number,
    now?: Date,
  ): QuotaCheckResult {
    const { compositeKey } = this.getKey(userId, now);
    const used =
      (this.summariesByMonthUser.get(compositeKey) ?? 0) +
      (this.pendingSummariesByMonthUser.get(compositeKey) ?? 0);
    if (used >= maxMonthlySummaries) {
      return {
        allowed: false,
        remaining: 0,
        reason: `Monthly smart summary limit reached (${maxMonthlySummaries} summaries/month).`,
      };
    }
    return {
      allowed: true,
      remaining: maxMonthlySummaries - used,
    };
  }

  checkUserMonthlyUploadQuota(
    userId: string,
    maxMonthlyUploads: number,
    now?: Date,
  ): QuotaCheckResult {
    const { compositeKey } = this.getKey(userId, now);
    const used =
      (this.uploadsByMonthUser.get(compositeKey) ?? 0) +
      (this.pendingUploadsByMonthUser.get(compositeKey) ?? 0);
    if (used >= maxMonthlyUploads) {
      return {
        allowed: false,
        remaining: 0,
        reason: `Monthly PDF upload limit reached (${maxMonthlyUploads} PDFs/month).`,
      };
    }
    return {
      allowed: true,
      remaining: maxMonthlyUploads - used,
    };
  }

  private getMapsForKind(kind: UsageQuotaKind): {
    committedMap: Map<string, number>;
    pendingMap: Map<string, number>;
    limitMessage: (limit: number) => string;
  } {
    switch (kind) {
      case 'generation':
        return {
          committedMap: this.generationsByMonthUser,
          pendingMap: this.pendingGenerationsByMonthUser,
          limitMessage: (limit) =>
            `Monthly exam generation limit reached (${limit} generations/month).`,
        };
      case 'verification':
        return {
          committedMap: this.verificationsByMonthUser,
          pendingMap: this.pendingVerificationsByMonthUser,
          limitMessage: (limit) =>
            `Monthly answer verification allowance reached (${limit} verifications/month).`,
        };
      case 'summary':
        return {
          committedMap: this.summariesByMonthUser,
          pendingMap: this.pendingSummariesByMonthUser,
          limitMessage: (limit) =>
            `Monthly smart summary limit reached (${limit} summaries/month).`,
        };
      case 'upload':
        return {
          committedMap: this.uploadsByMonthUser,
          pendingMap: this.pendingUploadsByMonthUser,
          limitMessage: (limit) =>
            `Monthly PDF upload limit reached (${limit} PDFs/month).`,
        };
    }
  }

  /**
   * Synchronously (atomically in single-threaded JS) checks committed + pending counts
   * and acquires a reservation slot before any async Gemini call begins.
   */
  reserveQuota(
    kind: UsageQuotaKind,
    userId: string,
    maxMonthlyLimit: number,
    now?: Date,
  ): { allowed: true; reservation: QuotaReservation } | { allowed: false; reason: string } {
    const { monthKey, compositeKey } = this.getKey(userId, now);
    const { committedMap, pendingMap, limitMessage } = this.getMapsForKind(kind);

    const committed = committedMap.get(compositeKey) ?? 0;
    const pending = pendingMap.get(compositeKey) ?? 0;
    const totalUsed = committed + pending;

    if (totalUsed >= maxMonthlyLimit) {
      return {
        allowed: false,
        reason: limitMessage(maxMonthlyLimit),
      };
    }

    pendingMap.set(compositeKey, pending + 1);
    this.reservationSeq += 1;
    const reservationId = `res-${kind}-${monthKey}-${this.reservationSeq}`;
    this.reservations.set(reservationId, {
      userId,
      monthKey,
      kind,
      released: false,
      committed: false,
    });

    return {
      allowed: true,
      reservation: {
        reservationId,
        userId,
        monthKey,
        kind,
        remainingAfterReservation: Math.max(0, maxMonthlyLimit - (totalUsed + 1)),
      },
    };
  }

  commitReservation(
    reservationId: string,
    usage: {
      requestId: string;
      model: string;
      inputTokens: number;
      outputTokens: number;
    },
  ): ApiConsumptionRecord | null {
    const entry = this.reservations.get(reservationId);
    if (!entry || entry.committed || entry.released) {
      return null;
    }
    entry.committed = true;

    const compositeKey = `${entry.monthKey}::${entry.userId}`;
    const { committedMap, pendingMap } = this.getMapsForKind(entry.kind);

    const pending = pendingMap.get(compositeKey) ?? 0;
    if (pending > 0) {
      pendingMap.set(compositeKey, pending - 1);
    }
    committedMap.set(compositeKey, (committedMap.get(compositeKey) ?? 0) + 1);

    const estimatedCostUsd = estimateGeminiCostUsd(
      usage.model,
      usage.inputTokens,
      usage.outputTokens,
    );
    const record: ApiConsumptionRecord = {
      requestId: usage.requestId,
      userId: entry.userId,
      model: usage.model,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      estimatedCostUsd,
      createdAt: this.nowProvider().toISOString(),
    };
    this.consumptionRecords.push(record);
    this.spendByMonth.set(
      entry.monthKey,
      Number(((this.spendByMonth.get(entry.monthKey) ?? 0) + estimatedCostUsd).toFixed(6)),
    );
    return record;
  }

  releaseReservation(reservationId: string): void {
    const entry = this.reservations.get(reservationId);
    if (!entry || entry.committed || entry.released) {
      return;
    }
    entry.released = true;

    const compositeKey = `${entry.monthKey}::${entry.userId}`;
    const { pendingMap } = this.getMapsForKind(entry.kind);
    const pending = pendingMap.get(compositeKey) ?? 0;
    if (pending > 0) {
      pendingMap.set(compositeKey, pending - 1);
    }
  }

  getCurrentMonthSpendUsd(now?: Date): number {
    const monthKey = getUtcMonthKey(now ?? this.nowProvider());
    return Number((this.spendByMonth.get(monthKey) ?? 0).toFixed(6));
  }

  checkSpendingBeforeRequest(
    projectedCostUsd: number,
    policy: ServerSpendingPolicy,
    now?: Date,
  ): SpendingCheckResult {
    return checkGlobalSpendingCeiling(
      this.getCurrentMonthSpendUsd(now),
      projectedCostUsd,
      policy,
    );
  }

  recordExternalSpend(estimatedCostUsd: number, now?: Date): void {
    const safeCost = Number.isFinite(estimatedCostUsd) && estimatedCostUsd > 0 ? estimatedCostUsd : 0;
    if (safeCost <= 0) return;
    const monthKey = getUtcMonthKey(now ?? this.nowProvider());
    this.spendByMonth.set(
      monthKey,
      Number(((this.spendByMonth.get(monthKey) ?? 0) + safeCost).toFixed(6)),
    );
  }

  private recordDirectSuccess(
    kind: UsageQuotaKind,
    input: {
      requestId: string;
      userId: string;
      model: string;
      inputTokens: number;
      outputTokens: number;
    },
    now?: Date,
  ): ApiConsumptionRecord {
    const { monthKey, compositeKey } = this.getKey(input.userId, now);
    const { committedMap } = this.getMapsForKind(kind);
    const estimatedCostUsd = estimateGeminiCostUsd(
      input.model,
      input.inputTokens,
      input.outputTokens,
    );
    const record: ApiConsumptionRecord = {
      requestId: input.requestId,
      userId: input.userId,
      model: input.model,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      estimatedCostUsd,
      createdAt: (now ?? this.nowProvider()).toISOString(),
    };
    this.consumptionRecords.push(record);
    committedMap.set(compositeKey, (committedMap.get(compositeKey) ?? 0) + 1);
    this.spendByMonth.set(
      monthKey,
      Number(((this.spendByMonth.get(monthKey) ?? 0) + estimatedCostUsd).toFixed(6)),
    );
    return record;
  }

  recordGenerationSuccess(input: {
    requestId: string;
    userId: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
  }): ApiConsumptionRecord {
    return this.recordDirectSuccess('generation', input);
  }

  recordVerificationSuccess(input: {
    requestId: string;
    userId: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
  }): ApiConsumptionRecord {
    return this.recordDirectSuccess('verification', input);
  }

  recordSummarySuccess(input: {
    requestId: string;
    userId: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
  }): ApiConsumptionRecord {
    return this.recordDirectSuccess('summary', input);
  }

  getRecentRecords(): ApiConsumptionRecord[] {
    return [...this.consumptionRecords];
  }
}

export const sessionUsageLedger = new SessionUsageLedger();
