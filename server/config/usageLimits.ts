export interface ServerUsageLimits {
  planId: string;
  planName: string;
  maxMonthlyPdfUploads: number;
  maxMonthlyGenerations: number;
  maxMonthlyVerifications: number;
  maxUploadFileSizeBytes: number;
  maxObjQuestionsPerGeneration: number;
  maxTheoryQuestionsPerGeneration: number;
  maxSavedQuestionSets: number;
  answersAndExplanationsIncluded: boolean;
  practiceModeIncluded: boolean;
  pdfExportIncluded: boolean;
  configurableByAdmin: boolean;
}

export interface ServerSpendingPolicy {
  monthlyCeilingUsd: number;
  softAlertThresholdRatio: number;
  perUserRequestsPerMinute: number;
  perUserGenerationsPerDay: number;
}

export function getActiveUsageLimits(): ServerUsageLimits {
  const configuredMaxMb = Number(process.env.EXAMFORGE_MAX_PDF_SIZE_MB);
  const maxUploadFileSizeBytes =
    Number.isFinite(configuredMaxMb) && configuredMaxMb > 0
      ? Math.round(configuredMaxMb * 1024 * 1024)
      : 15 * 1024 * 1024;

  const configuredMonthlyGenerations = Number(process.env.EXAMFORGE_MAX_MONTHLY_GENERATIONS);
  const maxMonthlyGenerations =
    Number.isFinite(configuredMonthlyGenerations) && configuredMonthlyGenerations > 0
      ? Math.floor(configuredMonthlyGenerations)
      : 15;

  const configuredMonthlyVerifications = Number(
    process.env.EXAMFORGE_MAX_MONTHLY_VERIFICATIONS,
  );
  const maxMonthlyVerifications =
    Number.isFinite(configuredMonthlyVerifications) && configuredMonthlyVerifications > 0
      ? Math.floor(configuredMonthlyVerifications)
      : 20;

  const configuredMaxTheory = Number(process.env.EXAMFORGE_MAX_THEORY_PER_GENERATION);
  const maxTheoryQuestionsPerGeneration =
    Number.isFinite(configuredMaxTheory) && configuredMaxTheory > 0
      ? Math.floor(configuredMaxTheory)
      : 10;

  return {
    planId: 'student-free-tier',
    planName: 'Student Free Access',
    maxMonthlyPdfUploads: 5,
    maxMonthlyGenerations,
    maxMonthlyVerifications,
    maxUploadFileSizeBytes,
    maxObjQuestionsPerGeneration: 20,
    maxTheoryQuestionsPerGeneration,
    maxSavedQuestionSets: 10,
    answersAndExplanationsIncluded: true,
    practiceModeIncluded: true,
    pdfExportIncluded: true,
    configurableByAdmin: true,
  };
}

export function getGlobalSpendingPolicy(): ServerSpendingPolicy {
  const parsedCeiling = Number(process.env.EXAMFORGE_GLOBAL_MONTHLY_SPEND_CAP_USD);
  const monthlyCeilingUsd =
    Number.isFinite(parsedCeiling) && parsedCeiling > 0 ? parsedCeiling : 50;

  return {
    monthlyCeilingUsd,
    softAlertThresholdRatio: 0.8,
    perUserRequestsPerMinute: 6,
    perUserGenerationsPerDay: 15,
  };
}
