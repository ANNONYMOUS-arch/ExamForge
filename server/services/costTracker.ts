import type { ApiConsumptionRecord, TheoryQuestionFormat } from '../../src/types/domain';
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
): number {
  const boundedObj = Math.max(0, Math.min(20, Math.floor(objCount)));
  const boundedTheory = Math.max(0, Math.min(10, Math.floor(theoryCount)));
  const estimated = boundedObj * 450 + boundedTheory * 850 + 500;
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

/**
 * In-memory session usage & API consumption ledger.
 * Prepared to swap cleanly to Firestore-backed counters without changing caller interfaces.
 */
export class SessionUsageLedger {
  private readonly generationsByUser = new Map<string, number>();
  private readonly verificationsByUser = new Map<string, number>();
  private readonly consumptionRecords: ApiConsumptionRecord[] = [];

  getUserGenerationCount(userId: string): number {
    return this.generationsByUser.get(userId) ?? 0;
  }

  getUserVerificationCount(userId: string): number {
    return this.verificationsByUser.get(userId) ?? 0;
  }

  checkUserMonthlyGenerationQuota(
    userId: string,
    maxMonthlyGenerations: number,
  ): QuotaCheckResult {
    const used = this.getUserGenerationCount(userId);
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
  ): QuotaCheckResult {
    const used = this.getUserVerificationCount(userId);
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

  getCurrentMonthSpendUsd(): number {
    const total = this.consumptionRecords.reduce((sum, rec) => sum + rec.estimatedCostUsd, 0);
    return Number(total.toFixed(6));
  }

  checkSpendingBeforeRequest(
    projectedCostUsd: number,
    policy: ServerSpendingPolicy,
  ): SpendingCheckResult {
    return checkGlobalSpendingCeiling(
      this.getCurrentMonthSpendUsd(),
      projectedCostUsd,
      policy,
    );
  }

  recordGenerationSuccess(input: {
    requestId: string;
    userId: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
  }): ApiConsumptionRecord {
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
      createdAt: new Date().toISOString(),
    };
    this.consumptionRecords.push(record);
    this.generationsByUser.set(input.userId, this.getUserGenerationCount(input.userId) + 1);
    return record;
  }

  recordVerificationSuccess(input: {
    requestId: string;
    userId: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
  }): ApiConsumptionRecord {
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
      createdAt: new Date().toISOString(),
    };
    this.consumptionRecords.push(record);
    this.verificationsByUser.set(input.userId, this.getUserVerificationCount(input.userId) + 1);
    return record;
  }

  getRecentRecords(): ApiConsumptionRecord[] {
    return [...this.consumptionRecords];
  }
}

export const sessionUsageLedger = new SessionUsageLedger();
