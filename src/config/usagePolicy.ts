import type { FreeUsageLimits, GlobalSpendingPolicy } from '../types/domain';

export const DEFAULT_FREE_USAGE_LIMITS: FreeUsageLimits = {
  planId: 'student-free-tier',
  planName: 'Student Free Access',
  maxMonthlyPdfUploads: 5,
  maxMonthlyGenerations: 15,
  maxMonthlyVerifications: 100,
  maxMonthlySummaries: 20,
  maxSummarySections: 15,
  maxSummaryOutputTokens: 8000,
  maxUploadFileSizeBytes: 15 * 1024 * 1024,
  maxObjQuestionsPerGeneration: 20,
  maxTheoryQuestionsPerGeneration: 10,
  maxSavedQuestionSets: 10,
  answersAndExplanationsIncluded: true,
  practiceModeIncluded: true,
  pdfExportIncluded: true,
  configurableByAdmin: true,
};

export const DEFAULT_GLOBAL_SPENDING_POLICY: GlobalSpendingPolicy = {
  monthlyCeilingUsd: 50,
  softAlertThresholdRatio: 0.8,
  perUserRequestsPerMinute: 6,
  perUserGenerationsPerDay: 15,
};

export interface PolicyEvaluationResult {
  allowed: boolean;
  reason?: string;
  remaining?: number;
}

export function evaluateUploadAllowance(
  currentMonthlyUploads: number,
  limits: FreeUsageLimits = DEFAULT_FREE_USAGE_LIMITS,
): PolicyEvaluationResult {
  if (currentMonthlyUploads < 0) {
    return { allowed: false, reason: 'Invalid upload count.' };
  }
  if (currentMonthlyUploads >= limits.maxMonthlyPdfUploads) {
    return {
      allowed: false,
      remaining: 0,
      reason: `Monthly limit reached (${limits.maxMonthlyPdfUploads} PDF uploads per month).`,
    };
  }
  return {
    allowed: true,
    remaining: limits.maxMonthlyPdfUploads - currentMonthlyUploads,
  };
}

export function evaluateGenerationAllowance(
  requestedObjCount: number,
  requestedTheoryCount: number,
  limits: FreeUsageLimits = DEFAULT_FREE_USAGE_LIMITS,
): PolicyEvaluationResult {
  if (requestedObjCount < 0 || requestedTheoryCount < 0) {
    return { allowed: false, reason: 'Question counts cannot be negative.' };
  }
  if (requestedObjCount === 0 && requestedTheoryCount === 0) {
    return { allowed: false, reason: 'Select at least one objective or theory question.' };
  }
  if (requestedObjCount > limits.maxObjQuestionsPerGeneration) {
    return {
      allowed: false,
      reason: `Maximum ${limits.maxObjQuestionsPerGeneration} objective questions allowed per generation.`,
    };
  }
  if (requestedTheoryCount > limits.maxTheoryQuestionsPerGeneration) {
    return {
      allowed: false,
      reason: `Maximum ${limits.maxTheoryQuestionsPerGeneration} theory questions allowed per generation.`,
    };
  }
  return { allowed: true };
}

export function evaluateSavedSetAllowance(
  currentSavedCount: number,
  limits: FreeUsageLimits = DEFAULT_FREE_USAGE_LIMITS,
): PolicyEvaluationResult {
  if (currentSavedCount >= limits.maxSavedQuestionSets) {
    return {
      allowed: false,
      remaining: 0,
      reason: `Saved library limit reached (${limits.maxSavedQuestionSets} question sets). Delete an older set to save a new one.`,
    };
  }
  return {
    allowed: true,
    remaining: limits.maxSavedQuestionSets - currentSavedCount,
  };
}
