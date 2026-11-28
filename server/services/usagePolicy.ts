import type { ServerSpendingPolicy, ServerUsageLimits } from '../config/usageLimits';

export interface QuotaCheckResult {
  allowed: boolean;
  reason?: string;
  remaining?: number;
}

export interface SpendingCheckResult {
  allowed: boolean;
  warningTriggered: boolean;
  remainingBudgetUsd: number;
  reason?: string;
}

export function checkMonthlyUploadQuota(
  currentMonthlyUploads: number,
  limits: ServerUsageLimits,
): QuotaCheckResult {
  if (currentMonthlyUploads < 0) {
    return { allowed: false, reason: 'Monthly upload count cannot be negative.' };
  }
  if (currentMonthlyUploads >= limits.maxMonthlyPdfUploads) {
    return {
      allowed: false,
      remaining: 0,
      reason: `Monthly PDF upload limit reached (${limits.maxMonthlyPdfUploads}/month).`,
    };
  }
  return {
    allowed: true,
    remaining: limits.maxMonthlyPdfUploads - currentMonthlyUploads,
  };
}

export function checkGenerationLimits(
  requestedObjCount: number,
  requestedTheoryCount: number,
  limits: ServerUsageLimits,
): QuotaCheckResult {
  if (requestedObjCount < 0 || requestedTheoryCount < 0) {
    return { allowed: false, reason: 'Question counts must be zero or positive.' };
  }
  if (requestedObjCount === 0 && requestedTheoryCount === 0) {
    return { allowed: false, reason: 'At least one question must be requested.' };
  }
  if (requestedObjCount > limits.maxObjQuestionsPerGeneration) {
    return {
      allowed: false,
      reason: `Objective question request exceeds limit of ${limits.maxObjQuestionsPerGeneration}.`,
    };
  }
  if (requestedTheoryCount > limits.maxTheoryQuestionsPerGeneration) {
    return {
      allowed: false,
      reason: `Theory question request exceeds limit of ${limits.maxTheoryQuestionsPerGeneration}.`,
    };
  }
  return { allowed: true };
}

export function checkGlobalSpendingCeiling(
  currentMonthSpendUsd: number,
  estimatedRequestCostUsd: number,
  policy: ServerSpendingPolicy,
): SpendingCheckResult {
  const projected = currentMonthSpendUsd + estimatedRequestCostUsd;
  const remainingBudgetUsd = Math.max(0, policy.monthlyCeilingUsd - currentMonthSpendUsd);
  const warningTriggered =
    projected >= policy.monthlyCeilingUsd * policy.softAlertThresholdRatio;

  if (projected > policy.monthlyCeilingUsd) {
    return {
      allowed: false,
      warningTriggered: true,
      remainingBudgetUsd,
      reason: 'Global monthly spending ceiling reached.',
    };
  }

  return {
    allowed: true,
    warningTriggered,
    remainingBudgetUsd: Math.max(0, policy.monthlyCeilingUsd - projected),
  };
}
