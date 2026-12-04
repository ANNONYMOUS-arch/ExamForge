export interface ServerUsageLimits {
  planId: string;
  planName: string;
  maxMonthlyPdfUploads: number;
  maxMonthlyGenerations: number;
  maxMonthlyVerifications: number;
  maxMonthlySummaries: number;
  maxSummarySections: number;
  maxSummaryOutputTokens: number;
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

export class UsageConfigurationError extends Error {
  readonly code = 'INVALID_USAGE_CONFIG';

  constructor(
    public readonly envKey: string,
    message: string,
  ) {
    super(message);
    this.name = 'UsageConfigurationError';
  }
}

export interface UsageLimitsParseOptions {
  env?: Record<string, string | undefined>;
  requireExplicit?: boolean;
}

function parseBoundedEnvInteger(
  env: Record<string, string | undefined>,
  envKey: string,
  bounds: { defaultValue: number; min: number; max: number; requireExplicit?: boolean },
): number {
  const raw = env[envKey];
  if (raw === undefined || raw.trim() === '') {
    if (bounds.requireExplicit) {
      throw new UsageConfigurationError(
        envKey,
        `Missing required configuration environment variable ${envKey}.`,
      );
    }
    return bounds.defaultValue;
  }

  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw new UsageConfigurationError(
      envKey,
      `Invalid integer configuration for ${envKey}: expected an integer between ${bounds.min} and ${bounds.max}.`,
    );
  }

  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < bounds.min || parsed > bounds.max) {
    throw new UsageConfigurationError(
      envKey,
      `Unreasonable configuration for ${envKey}: value must be between ${bounds.min} and ${bounds.max}.`,
    );
  }

  return parsed;
}

function parseBoundedEnvNumber(
  env: Record<string, string | undefined>,
  envKey: string,
  bounds: { defaultValue: number; min: number; max: number; requireExplicit?: boolean },
): number {
  const raw = env[envKey];
  if (raw === undefined || raw.trim() === '') {
    if (bounds.requireExplicit) {
      throw new UsageConfigurationError(
        envKey,
        `Missing required configuration environment variable ${envKey}.`,
      );
    }
    return bounds.defaultValue;
  }

  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed < bounds.min || parsed > bounds.max) {
    throw new UsageConfigurationError(
      envKey,
      `Unreasonable numeric configuration for ${envKey}: value must be between ${bounds.min} and ${bounds.max}.`,
    );
  }

  return parsed;
}

export function getActiveUsageLimits(
  options: UsageLimitsParseOptions = {},
): ServerUsageLimits {
  const env = options.env ?? process.env;
  const requireExplicit = options.requireExplicit ?? false;

  const maxPdfMb = parseBoundedEnvNumber(env, 'EXAMFORGE_MAX_PDF_SIZE_MB', {
    defaultValue: 15,
    min: 1,
    max: 100,
    requireExplicit: false,
  });
  const maxUploadFileSizeBytes = Math.round(maxPdfMb * 1024 * 1024);

  const maxMonthlyGenerations = parseBoundedEnvInteger(
    env,
    'EXAMFORGE_MAX_MONTHLY_GENERATIONS',
    {
      defaultValue: 15,
      min: 1,
      max: 10_000,
      requireExplicit: false,
    },
  );

  const maxMonthlyVerifications = parseBoundedEnvInteger(
    env,
    'EXAMFORGE_MAX_MONTHLY_VERIFICATIONS',
    {
      defaultValue: 100,
      min: 1,
      max: 10_000,
      requireExplicit,
    },
  );

  const maxMonthlySummaries = parseBoundedEnvInteger(
    env,
    'EXAMFORGE_MAX_MONTHLY_SUMMARIES',
    {
      defaultValue: 20,
      min: 1,
      max: 5_000,
      requireExplicit,
    },
  );

  const maxSummarySections = parseBoundedEnvInteger(
    env,
    'EXAMFORGE_MAX_SUMMARY_SECTIONS',
    {
      defaultValue: 15,
      min: 1,
      max: 50,
      requireExplicit,
    },
  );

  const maxSummaryOutputTokens = parseBoundedEnvInteger(
    env,
    'EXAMFORGE_MAX_SUMMARY_OUTPUT_TOKENS',
    {
      defaultValue: 8000,
      min: 512,
      max: 32_768,
      requireExplicit,
    },
  );

  const maxTheoryQuestionsPerGeneration = parseBoundedEnvInteger(
    env,
    'EXAMFORGE_MAX_THEORY_PER_GENERATION',
    {
      defaultValue: 10,
      min: 1,
      max: 25,
      requireExplicit: false,
    },
  );

  const maxMonthlyPdfUploads = parseBoundedEnvInteger(
    env,
    'EXAMFORGE_MAX_MONTHLY_PDF_UPLOADS',
    {
      defaultValue: 5,
      min: 1,
      max: 1_000,
      requireExplicit: false,
    },
  );

  const maxSavedQuestionSets = parseBoundedEnvInteger(
    env,
    'EXAMFORGE_MAX_SAVED_QUESTION_SETS',
    {
      defaultValue: 10,
      min: 1,
      max: 1_000,
      requireExplicit: false,
    },
  );

  return {
    planId: 'student-free-tier',
    planName: 'Student Free Access',
    maxMonthlyPdfUploads,
    maxMonthlyGenerations,
    maxMonthlyVerifications,
    maxMonthlySummaries,
    maxSummarySections,
    maxSummaryOutputTokens,
    maxUploadFileSizeBytes,
    maxObjQuestionsPerGeneration: 20,
    maxTheoryQuestionsPerGeneration,
    maxSavedQuestionSets,
    answersAndExplanationsIncluded: true,
    practiceModeIncluded: true,
    pdfExportIncluded: true,
    configurableByAdmin: true,
  };
}

export function getGlobalSpendingPolicy(
  env: Record<string, string | undefined> = process.env,
): ServerSpendingPolicy {
  let monthlyCeilingUsd = 50;
  try {
    monthlyCeilingUsd = parseBoundedEnvNumber(
      env,
      'EXAMFORGE_GLOBAL_MONTHLY_SPEND_CAP_USD',
      {
        defaultValue: 50,
        min: 0.01,
        max: 100_000,
      },
    );
  } catch {
    // Host runtime may inject an unconfigured placeholder or non-numeric string;
    // fall back safely to the $50 ceiling without weakening strict limit validation.
    monthlyCeilingUsd = 50;
  }

  return {
    monthlyCeilingUsd,
    softAlertThresholdRatio: 0.8,
    perUserRequestsPerMinute: 6,
    perUserGenerationsPerDay: 15,
  };
}

export interface GuestSessionPolicy {
  ttlHours: number;
  ttlMs: number;
  fallbackTokenTtlMs: number;
  cleanupBatchSize: number;
}

export function getGuestSessionPolicy(
  env: Record<string, string | undefined> = process.env,
): GuestSessionPolicy {
  const ttlHours = parseBoundedEnvNumber(env, 'EXAMFORGE_GUEST_SESSION_TTL_HOURS', {
    defaultValue: 24,
    min: 0.01,
    max: 720,
    requireExplicit: false,
  });
  const ttlMs = Math.max(1_000, Math.round(ttlHours * 60 * 60 * 1000));
  return {
    ttlHours,
    ttlMs,
    fallbackTokenTtlMs: Math.min(ttlMs, 6 * 60 * 60 * 1000),
    cleanupBatchSize: 50,
  };
}

export interface AdminAccessConfig {
  adminUids: Set<string>;
  adminToken: string | null;
}

export function getAdminAccessConfig(
  env: Record<string, string | undefined> = process.env,
): AdminAccessConfig {
  const rawUids = env.EXAMFORGE_ADMIN_UIDS ?? '';
  const adminUids = new Set(
    rawUids
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );
  const rawToken = env.EXAMFORGE_ADMIN_TOKEN?.trim() ?? '';
  const adminToken =
    rawToken && !rawToken.startsWith('MY_') && rawToken.length >= 16 ? rawToken : null;

  return {
    adminUids,
    adminToken,
  };
}

