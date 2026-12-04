import { GoogleGenAI, Type } from '@google/genai';
import crypto from 'node:crypto';
import type {
  ExamGenerationMetadata,
  ExamGenerationRequestPayload,
  ObjectiveQuestion,
  ProcessedSectionSummary,
  QuestionSet,
  QuestionVerificationRecord,
  SummaryConsolidationOutput,
  SummaryFormat,
  SummaryGenerationMetadata,
  SummaryGenerationResponse,
  SummaryLength,
  SummaryPipelineProgressEvent,
  SummaryRecord,
  SummarySectionDescriptor,
  SummarySectionOutput,
  TheoryGenerationMetadata,
  TheoryGenerationRequestPayload,
  TheoryQuestion,
  VerificationQuestionResult,
  VerificationRequestPayload,
  VerificationResponse,
} from '../../src/types/domain';
import { formatSummaryFormatLabel } from '../../src/utils/summaryStructure';
import {
  getActiveUsageLimits,
  getGlobalSpendingPolicy,
  type ServerSpendingPolicy,
  type ServerUsageLimits,
} from '../config/usageLimits';
import {
  calculateMaxOutputTokens,
  calculateSummaryMaxOutputTokens,
  calculateTheoryMaxOutputTokens,
  calculateVerificationMaxOutputTokens,
  estimateGeminiCostUsd,
  estimateProjectedRequestCostUsd,
  estimateProjectedSummaryCostUsd,
  estimateProjectedTheoryRequestCostUsd,
  estimateProjectedVerificationCostUsd,
  estimateTokenCount,
  SessionUsageLedger,
  sessionUsageLedger,
  type UsageQuotaKind,
} from './costTracker';
import { checkGlobalSpendingCeiling } from './usagePolicy';
import type {
  ServerMonthlyUsageRecord,
  UsageRepository,
} from './usageRepository';
import {
  allocateQuestionTargets,
  deduplicateObjectiveQuestions,
  planGenerationChunks,
  validateAndNormalizeModelPayload,
  validateObjGenerationRequest,
  type PlannedGenerationChunk,
} from './examValidation';
import {
  allocateTheoryQuestionTargets,
  deduplicateTheoryQuestions,
  validateAndNormalizeTheoryPayload,
  validateTheoryGenerationRequest,
} from './theoryValidation';
import {
  buildVerificationBatches,
  buildVerificationFailureRecord,
  selectVerificationTargets,
  validateAndNormalizeVerificationPayload,
  validateVerificationRequest,
  type VerificationBatch,
} from './verificationValidation';
import {
  analyzeDocumentStructureForSummary,
  buildDeterministicFallbackConsolidation,
  validateAndFinalizeSummary,
  validateAndNormalizeConsolidationPayload,
  validateAndNormalizeSectionSummaryPayload,
  validateSummaryGenerationRequest,
} from './summaryValidation';
import {
  executeWithGeminiRetry,
  extractUpstreamErrorInfo,
  hashIdentifierForDiagnostics,
  type GeminiDiagnosticLogger,
} from './geminiResilience';

export const DEFAULT_EXAM_GENERATION_MODEL = 'gemini-4-hydrogen';

export const ALLOWED_FREE_TIER_MODELS: ReadonlySet<string> = new Set([
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.1-flash-lite',
]);

export function getConfiguredGeminiModel(): string {
  const configured = process.env.EXAMFORGE_GEMINI_MODEL?.trim();
  return configured && configured.length > 0 ? configured : DEFAULT_EXAM_GENERATION_MODEL;
}

/**
 * Resolves the Gemini model for a request without ever silently switching models.
 * If an explicit `requestedModel` override is supplied, it must be an explicitly
 * allowlisted free-tier text model; otherwise the configured server model is used.
 */
export function resolveServerGeminiModel(requestedModel?: unknown): string {
  if (requestedModel === undefined || requestedModel === null) {
    return getConfiguredGeminiModel();
  }
  if (typeof requestedModel !== 'string') {
    throw new GeminiServiceError(
      'VALIDATION_ERROR',
      'Optional model parameter must be a valid model identifier string.',
      400,
    );
  }
  const trimmed = requestedModel.trim();
  if (!trimmed) {
    return getConfiguredGeminiModel();
  }
  if (!ALLOWED_FREE_TIER_MODELS.has(trimmed)) {
    throw new GeminiServiceError(
      'VALIDATION_ERROR',
      `Model "${trimmed}" is not permitted. Only configured or free-tier allowlisted models (${Array.from(ALLOWED_FREE_TIER_MODELS).join(', ')}) may be selected.`,
      400,
    );
  }
  return trimmed;
}

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

export class GeminiServiceError extends Error {
  constructor(
    public readonly code:
      | 'MISSING_API_KEY'
      | 'VALIDATION_ERROR'
      | 'QUOTA_EXCEEDED'
      | 'SPENDING_CEILING_REACHED'
      | 'RATE_LIMITED'
      | 'DUPLICATE_REQUEST'
      | 'TIMEOUT'
      | 'API_ERROR'
      | 'INVALID_RESPONSE'
      | 'INSUFFICIENT_SOURCE_CONTENT',
    message: string,
    public readonly httpStatus: number,
  ) {
    super(message);
    this.name = 'GeminiServiceError';
  }
}

export function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new GeminiServiceError(
      'MISSING_API_KEY',
      'Server GEMINI_API_KEY is not configured. Add a valid key in environment secrets to enable question generation.',
      503,
    );
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface GeminiModelInfoSummary {
  id: string;
  name: string;
  displayName?: string;
  supportedActions: string[];
  inputTokenLimit?: number;
  outputTokenLimit?: number;
}

export interface GeminiModelCheckEntry {
  modelId: string;
  accessible: boolean;
  name?: string;
  displayName?: string;
  supportedActions?: string[];
  statusCode?: number;
  error?: string;
}

export interface GeminiModelInspectionResult {
  apiKeyConfigured: boolean;
  configuredModel: string;
  recommendedDefaultModel: string;
  listedModels: GeminiModelInfoSummary[];
  modelChecks: GeminiModelCheckEntry[];
  listError?: string;
}

export async function inspectGeminiModels(): Promise<GeminiModelInspectionResult> {
  const configuredModel = getConfiguredGeminiModel();
  const client = createGeminiClient();
  const candidates = Array.from(
    new Set([configuredModel, DEFAULT_EXAM_GENERATION_MODEL, 'gemini-3.1-flash-lite']),
  );

  const listedModels: GeminiModelInfoSummary[] = [];
  let listError: string | undefined;

  try {
    const pager = await client.models.list({ config: { pageSize: 50 } });
    for await (const model of pager) {
      const rawName = model.name ?? '';
      const id = rawName.startsWith('models/') ? rawName.slice('models/'.length) : rawName;
      listedModels.push({
        id,
        name: rawName,
        displayName: model.displayName,
        supportedActions: Array.isArray(model.supportedActions) ? model.supportedActions : [],
        inputTokenLimit: model.inputTokenLimit,
        outputTokenLimit: model.outputTokenLimit,
      });
      if (listedModels.length >= 100) break;
    }
  } catch (err) {
    const info = extractUpstreamErrorInfo(err);
    listError = info.readableMessage;
  }

  const modelChecks = await Promise.all(
    candidates.map(async (modelId): Promise<GeminiModelCheckEntry> => {
      try {
        const info = await client.models.get({ model: modelId });
        return {
          modelId,
          accessible: true,
          name: info.name,
          displayName: info.displayName,
          supportedActions: Array.isArray(info.supportedActions) ? info.supportedActions : [],
        };
      } catch (err) {
        const info = extractUpstreamErrorInfo(err);
        return {
          modelId,
          accessible: false,
          statusCode: info.statusCode,
          error: info.readableMessage,
        };
      }
    }),
  );

  return {
    apiKeyConfigured: isGeminiConfigured(),
    configuredModel,
    recommendedDefaultModel: DEFAULT_EXAM_GENERATION_MODEL,
    listedModels,
    modelChecks,
    ...(listError ? { listError } : {}),
  };
}

export const OBJ_GENERATION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    topics: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    questions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          prompt: { type: Type.STRING },
          options: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                key: { type: Type.STRING },
                text: { type: Type.STRING },
              },
              required: ['key', 'text'],
            },
          },
          correctAnswer: { type: Type.STRING },
          explanation: { type: Type.STRING },
          topic: { type: Type.STRING },
          difficulty: { type: Type.STRING },
          sourcePageNumber: { type: Type.INTEGER },
          sourceExcerpt: { type: Type.STRING },
        },
        required: [
          'prompt',
          'options',
          'correctAnswer',
          'explanation',
          'topic',
          'difficulty',
          'sourcePageNumber',
          'sourceExcerpt',
        ],
      },
    },
  },
  required: ['topics', 'questions'],
};

function createTheoryQuestionItemSchema(
  format: TheoryGenerationRequestPayload['config']['format'] = 'mixed',
) {
  const allowedQuestionTypes =
    format === 'mixed' ? ['short_answer', 'structured', 'essay'] : [format];
  const requiredFields = [
    'questionType',
    'prompt',
    'difficulty',
    'topic',
    'marks',
    'modelAnswer',
    'keyPoints',
    'markingGuide',
    'sourcePageNumbers',
    'sourceExcerpt',
    'supportStatus',
  ];
  if (format === 'structured') {
    requiredFields.push('subsections');
  }

  return {
    type: Type.OBJECT,
    properties: {
      questionType: {
        type: Type.STRING,
        format: 'enum',
        enum: allowedQuestionTypes,
      },
      prompt: { type: Type.STRING },
      difficulty: {
        type: Type.STRING,
        format: 'enum',
        enum: ['Easy', 'Medium', 'Hard'],
      },
      topic: { type: Type.STRING },
      marks: { type: Type.INTEGER },
      modelAnswer: { type: Type.STRING },
      keyPoints: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
      markingGuide: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            criterion: { type: Type.STRING },
            marks: { type: Type.INTEGER },
          },
          required: ['criterion', 'marks'],
        },
      },
      subsections: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            label: { type: Type.STRING },
            prompt: { type: Type.STRING },
            marks: { type: Type.INTEGER },
            modelAnswer: { type: Type.STRING },
            keyPoints: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: ['label', 'prompt', 'marks', 'modelAnswer', 'keyPoints'],
        },
      },
      sourcePageNumbers: {
        type: Type.ARRAY,
        items: { type: Type.INTEGER },
      },
      sourceExcerpt: { type: Type.STRING },
      supportStatus: {
        type: Type.STRING,
        format: 'enum',
        enum: ['fully_supported', 'needs_review'],
      },
      groundingWarning: { type: Type.STRING },
    },
    required: requiredFields,
  };
}

export function buildTheoryResponseSchema(
  format: TheoryGenerationRequestPayload['config']['format'] = 'mixed',
) {
  return {
    type: Type.OBJECT,
    properties: {
      topics: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
      insufficientContentWarning: { type: Type.STRING },
      questions: {
        type: Type.ARRAY,
        items: createTheoryQuestionItemSchema(format),
      },
    },
    required: ['topics', 'questions'],
  };
}

export const THEORY_GENERATION_RESPONSE_SCHEMA = buildTheoryResponseSchema('mixed');

export interface GeminiChunkCallParams {
  model: string;
  systemInstruction: string;
  contents: string;
  maxOutputTokens: number;
  signal?: AbortSignal;
}

export interface GeminiChunkCallOutput {
  text: string;
  inputTokens?: number;
  outputTokens?: number;
}

export type GeminiChunkInvoker = (
  params: GeminiChunkCallParams,
) => Promise<GeminiChunkCallOutput>;

export interface TheoryValidationDiagnosticEvent {
  timestamp: string;
  requestId: string;
  operation: 'theory';
  model: string;
  userIdHash: string;
  chunkIndex: number;
  acceptedCount: number;
  rejectedCount: number;
  rejectionReasons: string[];
}

export type TheoryValidationDiagnosticLogger = (
  event: TheoryValidationDiagnosticEvent,
) => void;

export interface GenerateObjExamOptions {
  verifiedUserId?: string;
  model?: string;
  timeoutMs?: number;
  overallTimeoutMs?: number;
  interCallDelayMs?: number;
  maxChunkChars?: number;
  limits?: ServerUsageLimits;
  spendingPolicy?: ServerSpendingPolicy;
  usageLedger?: SessionUsageLedger;
  usageRepository?: UsageRepository;
  idempotencyKey?: string;
  invoker?: GeminiChunkInvoker;
  inFlightLocks?: Set<string>;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  retryMaxDelayMs?: number;
  onDiagnostic?: GeminiDiagnosticLogger;
  onValidationDiagnostic?: TheoryValidationDiagnosticLogger;
  nowProvider?: () => Date;
}

const activeObjLocks = new Set<string>();
const activeTheoryLocks = new Set<string>();

function applyVerifiedUserId(rawBody: unknown, verifiedUserId?: string): unknown {
  if (!verifiedUserId || !rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return rawBody;
  }
  return {
    ...(rawBody as Record<string, unknown>),
    userId: verifiedUserId,
  };
}

export interface GenerateObjExamResult {
  questionSet: QuestionSet;
  metadata: ExamGenerationMetadata;
  usage: {
    sessionGenerationsUsed: number;
    maxMonthlyGenerations: number;
    remainingMonthlyGenerations: number;
    sessionSpendUsd: number;
    globalMonthlyCeilingUsd: number;
    usageTrackingConnected: boolean;
  };
}

export interface GenerateTheoryExamResult {
  questionSet: QuestionSet;
  metadata: TheoryGenerationMetadata;
  usage: {
    sessionGenerationsUsed: number;
    maxMonthlyGenerations: number;
    remainingMonthlyGenerations: number;
    sessionSpendUsd: number;
    globalMonthlyCeilingUsd: number;
    usageTrackingConnected: boolean;
  };
}

function buildSystemInstruction(payload: ExamGenerationRequestPayload): string {
  const { config, documentTitle, courseCode, courseName } = payload;
  return [
    'You are ExamForge, a strict university examination author.',
    `Course: ${courseCode} — ${courseName}. Document: "${documentTitle}".`,
    'CRITICAL GROUNDING RULES:',
    '1. Generate ONLY objective multiple-choice (OBJ) questions strictly grounded in the provided document excerpt.',
    '2. NEVER use outside general knowledge or invent facts not explicitly stated in the provided pages.',
    '3. Every question MUST cite the exact integer sourcePageNumber shown in the [PAGE N] marker where the fact appears, plus a concise verbatim or closely paraphrased sourceExcerpt from that page.',
    '4. If a section lacks enough factual substance for the requested count, return fewer questions rather than fabricating unsupported questions.',
    '5. Each question must have exactly 4 distinct options labeled A, B, C, and D, with one unambiguous correctAnswer (A, B, C, or D), a clear academic explanation grounded in the text, a concise topic label, and difficulty (Easy, Medium, or Hard).',
    `6. Requested target difficulty: ${config.difficulty}. Requested cognitive style: ${config.questionStyle}.`,
    '7. Do not repeat or rephrase any previously covered question prompts supplied in the prompt.',
  ].join('\n');
}

function buildChunkPrompt(
  chunk: PlannedGenerationChunk,
  targetCount: number,
  previouslyCoveredPrompts: string[],
): string {
  const pageBlocks = chunk.pages
    .filter((p) => p.hasExtractableText && p.text.trim().length > 0)
    .map((p) => `[PAGE ${p.pageNumber}]\n${p.text.trim()}`)
    .join('\n\n---\n\n');

  const priorSection =
    previouslyCoveredPrompts.length > 0
      ? `\nALREADY COVERED QUESTIONS (DO NOT REPEAT OR PARAPHRASE):\n${previouslyCoveredPrompts
          .slice(-20)
          .map((p, i) => `${i + 1}. ${p}`)
          .join('\n')}\n`
      : '';

  return [
    `Generate up to ${targetCount} distinct university-level objective questions from Document Section ${chunk.chunkIndex + 1} (Pages ${chunk.startPage}–${chunk.endPage}).`,
    'Identify key topics covered in this section and return strictly valid JSON matching the schema.',
    priorSection,
    'SOURCE PAGES:',
    pageBlocks,
  ]
    .filter(Boolean)
    .join('\n\n');
}

function createDefaultGeminiInvoker(
  responseSchema: unknown = OBJ_GENERATION_RESPONSE_SCHEMA,
  existingClient?: GoogleGenAI,
): GeminiChunkInvoker {
  const client = existingClient ?? createGeminiClient();
  return async ({ model, systemInstruction, contents, maxOutputTokens, signal }) => {
    const response = await client.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema,
        maxOutputTokens,
        ...(signal ? { abortSignal: signal } : {}),
      },
    });

    const text = response.text ?? '';
    const usage = response.usageMetadata;
    return {
      text,
      inputTokens:
        typeof usage?.promptTokenCount === 'number' ? usage.promptTokenCount : undefined,
      outputTokens:
        typeof usage?.candidatesTokenCount === 'number'
          ? usage.candidatesTokenCount
          : undefined,
    };
  };
}

function classifyUpstreamGeminiError(error: unknown): GeminiServiceError {
  if (error instanceof GeminiServiceError) return error;

  const info = extractUpstreamErrorInfo(error);
  const lower = `${info.readableMessage} ${info.upstreamStatus ?? ''}`.toLowerCase();

  if (
    info.statusCode === 429 ||
    lower.includes('rate limit') ||
    lower.includes('quota') ||
    lower.includes('resource_exhausted')
  ) {
    return new GeminiServiceError(
      'RATE_LIMITED',
      'Gemini API rate limit or quota reached. Please wait briefly and try again.',
      429,
    );
  }

  if (
    info.statusCode === 504 ||
    (error && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === 'TIMEOUT') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('aborted')
  ) {
    return new GeminiServiceError(
      'TIMEOUT',
      'The Gemini request timed out before completing. Please retry or try a shorter section.',
      504,
    );
  }

  if (
    info.statusCode === 401 ||
    info.statusCode === 403 ||
    lower.includes('api key') ||
    lower.includes('unauthorized') ||
    lower.includes('permission')
  ) {
    return new GeminiServiceError(
      'API_ERROR',
      'Server Gemini API credentials were rejected. Verify GEMINI_API_KEY configuration.',
      502,
    );
  }

  if (info.statusCode === 404 || info.upstreamStatus === 'NOT_FOUND') {
    return new GeminiServiceError(
      'API_ERROR',
      `Configured Gemini model was not found or is unavailable on the API endpoint (${info.readableMessage}).`,
      404,
    );
  }

  if (info.statusCode === 400 || info.statusCode === 422 || lower.includes('invalid argument')) {
    return new GeminiServiceError(
      'VALIDATION_ERROR',
      `Gemini rejected the request payload (${info.readableMessage}).`,
      400,
    );
  }

  if (
    info.statusCode === 503 ||
    info.upstreamStatus === 'UNAVAILABLE' ||
    lower.includes('high demand') ||
    lower.includes('unavailable') ||
    lower.includes('overloaded')
  ) {
    return new GeminiServiceError(
      'API_ERROR',
      'The Gemini AI service is temporarily experiencing high demand. Please wait a moment and try again.',
      503,
    );
  }

  if (info.statusCode === 500 || info.statusCode === 502) {
    return new GeminiServiceError(
      'API_ERROR',
      'The Gemini AI service encountered a temporary upstream error. Please retry shortly.',
      502,
    );
  }

  return new GeminiServiceError(
    'API_ERROR',
    `Gemini request failed: ${info.readableMessage}`,
    502,
  );
}

interface AcquiredQuotaSlot {
  mode: 'repository' | 'ledger';
  monthKey: string;
  deduplicated: boolean;
  initialRecord?: ServerMonthlyUsageRecord;
  commit: (usage: {
    requestId: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
  }) => Promise<ServerMonthlyUsageRecord | null>;
  release: () => Promise<void>;
}

function getMonthlyCountFromRecord(record: ServerMonthlyUsageRecord, kind: UsageQuotaKind): number {
  switch (kind) {
    case 'generation':
      return record.generationsUsed;
    case 'verification':
      return record.verificationsUsed;
    case 'summary':
      return record.summariesUsed;
    case 'upload':
      return record.uploadsUsed;
  }
}

function formatQuotaLimitError(kind: UsageQuotaKind, maxMonthlyLimit: number): string {
  switch (kind) {
    case 'generation':
      return `Monthly exam generation limit reached (${maxMonthlyLimit} generations/month).`;
    case 'verification':
      return `Monthly answer verification allowance reached (${maxMonthlyLimit} verifications/month).`;
    case 'summary':
      return `Monthly smart summary limit reached (${maxMonthlyLimit} summaries/month).`;
    case 'upload':
      return `Monthly PDF upload limit reached (${maxMonthlyLimit} PDFs/month).`;
  }
}

async function checkQuotaBeforeProceeding(params: {
  kind: UsageQuotaKind;
  userId: string;
  maxMonthlyLimit: number;
  ledger: SessionUsageLedger;
  usageRepository?: UsageRepository;
  now?: Date;
}): Promise<ServerMonthlyUsageRecord | null> {
  if (params.usageRepository) {
    const record = await params.usageRepository.getMonthlyUsage(params.userId, params.now);
    const currentCount = getMonthlyCountFromRecord(record, params.kind);
    if (currentCount >= params.maxMonthlyLimit) {
      throw new GeminiServiceError(
        'QUOTA_EXCEEDED',
        formatQuotaLimitError(params.kind, params.maxMonthlyLimit),
        429,
      );
    }
    return record;
  }

  const check =
    params.kind === 'generation'
      ? params.ledger.checkUserMonthlyGenerationQuota(
          params.userId,
          params.maxMonthlyLimit,
          params.now,
        )
      : params.kind === 'verification'
        ? params.ledger.checkUserMonthlyVerificationQuota(
            params.userId,
            params.maxMonthlyLimit,
            params.now,
          )
        : params.kind === 'upload'
          ? params.ledger.checkUserMonthlyUploadQuota(
              params.userId,
              params.maxMonthlyLimit,
              params.now,
            )
          : params.ledger.checkUserMonthlySummaryQuota(
              params.userId,
              params.maxMonthlyLimit,
              params.now,
            );

  if (!check.allowed) {
    throw new GeminiServiceError('QUOTA_EXCEEDED', check.reason ?? 'Monthly quota reached.', 429);
  }
  return null;
}

async function reserveQuotaSlot(params: {
  kind: UsageQuotaKind;
  userId: string;
  maxMonthlyLimit: number;
  ledger: SessionUsageLedger;
  usageRepository?: UsageRepository;
  idempotencyKey?: string;
  now?: Date;
}): Promise<AcquiredQuotaSlot> {
  if (params.usageRepository) {
    const repo = params.usageRepository;
    const reserveResult = await repo.reserveAndCommit({
      userId: params.userId,
      kind: params.kind,
      maxMonthlyLimit: params.maxMonthlyLimit,
      estimatedCostUsd: 0,
      idempotencyKey: params.idempotencyKey,
      now: params.now,
    });
    if (!reserveResult.allowed) {
      throw new GeminiServiceError('QUOTA_EXCEEDED', reserveResult.reason, 429);
    }

    let committed = false;
    let released = false;
    const monthKey = reserveResult.record.monthKey;
    const deduplicated = Boolean(reserveResult.deduplicated);

    return {
      mode: 'repository',
      monthKey,
      deduplicated,
      initialRecord: reserveResult.record,
      commit: async (usage) => {
        if (committed) return reserveResult.record;
        const actualCostUsd = estimateGeminiCostUsd(
          usage.model,
          usage.inputTokens,
          usage.outputTokens,
        );
        const finalRecord = repo.commitReserved
          ? await repo.commitReserved({
              userId: params.userId,
              monthKey,
              kind: params.kind,
              idempotencyKey: params.idempotencyKey,
              estimatedCostUsd: actualCostUsd,
              now: params.now,
            })
          : reserveResult.record;
        committed = true;
        if (!deduplicated) {
          params.ledger.recordExternalSpend(actualCostUsd, params.now);
        }
        return finalRecord;
      },
      release: async () => {
        if (committed || released) return;
        released = true;
        await repo.releaseCommitted({
          userId: params.userId,
          monthKey,
          kind: params.kind,
          idempotencyKey: params.idempotencyKey,
          estimatedCostUsd: 0,
        });
      },
    };
  }

  const reservationResult = params.ledger.reserveQuota(
    params.kind,
    params.userId,
    params.maxMonthlyLimit,
    params.now,
  );
  if (!reservationResult.allowed) {
    throw new GeminiServiceError('QUOTA_EXCEEDED', reservationResult.reason, 429);
  }
  const reservation = reservationResult.reservation;

  return {
    mode: 'ledger',
    monthKey: reservation.monthKey,
    deduplicated: false,
    commit: async (usage) => {
      params.ledger.commitReservation(reservation.reservationId, usage);
      return null;
    },
    release: async () => {
      params.ledger.releaseReservation(reservation.reservationId);
    },
  };
}

export async function generateObjQuestionsWithGemini(
  rawBody: unknown,
  options: GenerateObjExamOptions = {},
): Promise<GenerateObjExamResult> {
  const startedAt = Date.now();
  const limits = options.limits ?? getActiveUsageLimits();
  const spendingPolicy = options.spendingPolicy ?? getGlobalSpendingPolicy();
  const ledger = options.usageLedger ?? sessionUsageLedger;
  const usageRepository = options.usageRepository;
  const now = options.nowProvider?.();
  const model = options.model?.trim() || getConfiguredGeminiModel();
  const timeoutMs = options.timeoutMs ?? 40_000;
  const overallTimeoutMs = options.overallTimeoutMs;
  const deadlineMs =
    overallTimeoutMs !== undefined
      ? startedAt + Math.max(50, overallTimeoutMs)
      : options.timeoutMs === undefined
        ? startedAt + 65_000
        : undefined;
  const lockSet = options.inFlightLocks ?? activeObjLocks;
  const requestId = crypto.randomUUID();
  const idempotencyKey = options.idempotencyKey ?? requestId;

  // 1. Validate request payload (authoritative server userId overrides any client-supplied userId)
  const validation = validateObjGenerationRequest(
    applyVerifiedUserId(rawBody, options.verifiedUserId),
    limits,
  );
  if (!validation.valid || !validation.normalized) {
    throw new GeminiServiceError(
      'VALIDATION_ERROR',
      validation.error ?? 'Invalid exam generation request.',
      400,
    );
  }
  const payload = validation.normalized;

  // 2. Prevent duplicate concurrent OBJ generation for the same user + document + config
  const lockKey = `${payload.userId}:${payload.documentId}:obj:${payload.config.questionCount}:${payload.config.difficulty}:${payload.config.questionStyle}`;
  if (lockSet.has(lockKey)) {
    throw new GeminiServiceError(
      'DUPLICATE_REQUEST',
      'Objective question generation is already in progress for this document. Please wait for it to finish.',
      409,
    );
  }
  lockSet.add(lockKey);

  try {
    // 3. Plan bounded document chunks using existing Phase 2 pages / sectionPlan
    const chunks = planGenerationChunks(
      payload.pages,
      payload.sectionPlan,
      options.maxChunkChars,
    );
    const totalDocChars = chunks.reduce((sum, c) => sum + c.characterCount, 0);

    // 4. Read persisted usage if Firestore-backed and enforce spending ceiling BEFORE reserving quota
    const existingRecord = usageRepository
      ? await usageRepository.getMonthlyUsage(payload.userId, now)
      : null;
    const projectedCostUsd = estimateProjectedRequestCostUsd(
      totalDocChars,
      payload.config.questionCount,
      model,
    );
    const currentObservedSpend = Math.max(
      ledger.getCurrentMonthSpendUsd(now),
      existingRecord?.spendUsd ?? 0,
    );
    const spendingCheck = checkGlobalSpendingCeiling(
      currentObservedSpend,
      projectedCostUsd,
      spendingPolicy,
    );
    if (!spendingCheck.allowed) {
      throw new GeminiServiceError(
        'SPENDING_CEILING_REACHED',
        spendingCheck.reason ?? 'Global monthly spending ceiling reached.',
        429,
      );
    }

    // 5. Prepare invoker BEFORE reserving quota so missing API keys fail cleanly without consuming quota
    const invokeChunk = options.invoker ?? createDefaultGeminiInvoker();

    // 6. Atomically reserve monthly generation quota slot (released on any failure)
    const quotaSlot = await reserveQuotaSlot({
      kind: 'generation',
      userId: payload.userId,
      maxMonthlyLimit: limits.maxMonthlyGenerations,
      ledger,
      usageRepository,
      idempotencyKey,
      now,
    });

    let primaryError: unknown = null;
    try {
      const pageTextByNumber = new Map<number, string>();
      for (const page of payload.pages) {
        pageTextByNumber.set(page.pageNumber, page.text);
      }

      const targetsByChunk = allocateQuestionTargets(chunks, payload.config.questionCount);
      const systemInstruction = buildSystemInstruction(payload);

      const collectedQuestions: ObjectiveQuestion[] = [];
      const allTopics = new Set<string>();
      const sectionsProcessed: ProcessedSectionSummary[] = [];

      let totalInputTokens = 0;
      let totalOutputTokens = 0;
      let totalRejectedCount = 0;
      let chunksProcessedCount = 0;

      const interCallDelayMs =
        options.interCallDelayMs ?? (options.invoker ? 0 : 250);

      for (const chunk of chunks) {
        if (!chunk.hasExtractableText) {
          sectionsProcessed.push({
            chunkIndex: chunk.chunkIndex,
            startPage: chunk.startPage,
            endPage: chunk.endPage,
            pageNumbers: chunk.pageNumbers,
            status: 'skipped_no_text',
            questionsAccepted: 0,
            topicsIdentified: [],
          });
          continue;
        }

        const baseTarget = targetsByChunk.get(chunk.chunkIndex) ?? 0;
        if (baseTarget <= 0) {
          continue;
        }

        if (deadlineMs !== undefined && Date.now() >= deadlineMs - 50) {
          throw new GeminiServiceError(
            'TIMEOUT',
            'Objective question generation exceeded the overall request deadline. Please retry or select fewer questions.',
            504,
          );
        }

        if (
          chunksProcessedCount > 0 &&
          interCallDelayMs > 0 &&
          (deadlineMs === undefined || deadlineMs - Date.now() > interCallDelayMs + 4_000)
        ) {
          await new Promise((resolve) => setTimeout(resolve, interCallDelayMs));
        }

        const requestTarget = Math.min(
          limits.maxObjQuestionsPerGeneration,
          baseTarget,
        );
        const contents = buildChunkPrompt(
          chunk,
          requestTarget,
          collectedQuestions.map((q) => q.prompt),
        );
        const maxOutputTokens = calculateMaxOutputTokens(requestTarget);

        let chunkOutput: GeminiChunkCallOutput;
        try {
          const retried = await executeWithGeminiRetry(
            ({ signal }) =>
              invokeChunk({
                model,
                systemInstruction,
                contents,
                maxOutputTokens,
                signal,
              }),
            {
              maxRetries: options.maxRetries,
              baseDelayMs: options.retryBaseDelayMs,
              maxDelayMs: options.retryMaxDelayMs,
              timeoutMs,
              deadlineMs,
              requestId,
              operation: 'obj',
              model,
              userId: payload.userId,
              onDiagnostic: options.onDiagnostic,
            },
          );
          chunkOutput = retried.result;
        } catch (err) {
          throw classifyUpstreamGeminiError(err);
        }

        const chunkInputTokens =
          chunkOutput.inputTokens ?? estimateTokenCount(`${systemInstruction}\n${contents}`);
        const chunkOutputTokens =
          chunkOutput.outputTokens ?? estimateTokenCount(chunkOutput.text);

        totalInputTokens += chunkInputTokens;
        totalOutputTokens += chunkOutputTokens;
        chunksProcessedCount += 1;

        let validatedChunk;
        try {
          validatedChunk = validateAndNormalizeModelPayload({
            rawText: chunkOutput.text,
            chunkPageNumbers: chunk.pageNumbers,
            pageTextByNumber,
            documentId: payload.documentId,
            documentTitle: payload.documentTitle,
            idPrefix: `gen-${Date.now()}-c${chunk.chunkIndex}`,
          });
        } catch (parseErr) {
          const msg =
            parseErr instanceof Error
              ? parseErr.message
              : 'Malformed Gemini response structure.';
          throw new GeminiServiceError('INVALID_RESPONSE', msg, 502);
        }

        totalRejectedCount += validatedChunk.rejectedCount;
        for (const topic of validatedChunk.topics) {
          allTopics.add(topic);
        }
        collectedQuestions.push(...validatedChunk.accepted);

        sectionsProcessed.push({
          chunkIndex: chunk.chunkIndex,
          startPage: chunk.startPage,
          endPage: chunk.endPage,
          pageNumbers: chunk.pageNumbers,
          status: 'processed',
          questionsAccepted: validatedChunk.accepted.length,
          topicsIdentified: validatedChunk.topics,
        });
      }

      // 7. Deduplicate across chunks and trim to requested count
      const dedupResult = deduplicateObjectiveQuestions(collectedQuestions);
      const finalQuestions = dedupResult.unique.slice(0, payload.config.questionCount);

      if (finalQuestions.length === 0) {
        throw new GeminiServiceError(
          'INVALID_RESPONSE',
          'No valid, page-grounded objective questions could be verified from the model output. Please retry or check that your PDF contains clear explanatory text.',
          502,
        );
      }

      // 8. Commit quota reservation ONLY after verified success
      const committedRecord = await quotaSlot.commit({
        requestId,
        model,
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
      });

      const durationMs = Math.max(1, Date.now() - startedAt);
      const metadata: ExamGenerationMetadata = {
        model,
        difficulty: payload.config.difficulty,
        questionStyle: payload.config.questionStyle,
        requestedCount: payload.config.questionCount,
        generatedCount: finalQuestions.length,
        chunksPlanned: chunks.length,
        chunksProcessed: chunksProcessedCount,
        sectionsProcessed,
        topicsIdentified: Array.from(allTopics),
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        estimatedCostUsd: estimateGeminiCostUsd(model, totalInputTokens, totalOutputTokens),
        rejectedCount: totalRejectedCount,
        deduplicatedCount: dedupResult.removedCount,
        durationMs,
      };

      const todayIso = new Date().toISOString().slice(0, 10);
      const questionSet: QuestionSet = {
        id: `qs-${requestId.slice(0, 8)}`,
        ownerId: payload.userId,
        name: `${payload.courseCode} OBJ Practice (${finalQuestions.length}Q · ${payload.config.difficulty})`,
        documentId: payload.documentId,
        sourceDocumentName: payload.documentTitle,
        courseCode: payload.courseCode,
        courseName: payload.courseName,
        objCount: finalQuestions.length,
        theoryCount: 0,
        dateGenerated: todayIso,
        isDemonstrationData: false,
        persistenceStatus: 'session_only',
        generationMetadata: metadata,
        objectiveQuestions: finalQuestions,
        theoryQuestions: [],
      };

      const sessionGenerationsUsed = committedRecord
        ? committedRecord.generationsUsed
        : ledger.getUserGenerationCount(payload.userId, now);
      const sessionSpendUsd = committedRecord
        ? committedRecord.spendUsd
        : ledger.getCurrentMonthSpendUsd(now);

      return {
        questionSet,
        metadata,
        usage: {
          sessionGenerationsUsed,
          maxMonthlyGenerations: limits.maxMonthlyGenerations,
          remainingMonthlyGenerations: Math.max(
            0,
            limits.maxMonthlyGenerations - sessionGenerationsUsed,
          ),
          sessionSpendUsd,
          globalMonthlyCeilingUsd: spendingPolicy.monthlyCeilingUsd,
          usageTrackingConnected: Boolean(usageRepository),
        },
      };
    } catch (err) {
      primaryError = err;
      throw err;
    } finally {
      try {
        await quotaSlot.release();
      } catch (releaseErr) {
        if (!primaryError) {
          throw releaseErr;
        }
        console.warn('[ExamForge] Failed to release quota slot after generation error.');
      }
    }
  } finally {
    lockSet.delete(lockKey);
  }
}

function sanitizeValidationReason(reason: string): string {
  return reason
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 180);
}

function defaultTheoryValidationDiagnosticLogger(
  event: TheoryValidationDiagnosticEvent,
): void {
  console.warn(
    JSON.stringify({
      service: 'examforge-gemini',
      event: 'theory_validation_rejections',
      ...event,
    }),
  );
}

function summarizeTheoryRejectionCategories(reasons: string[]): string[] {
  const categories = new Set<string>();
  for (const reason of reasons) {
    const lower = reason.toLowerCase();
    if (lower.includes('sourcepagenumbers') || lower.includes('page reference')) {
      categories.add('invalid or out-of-section [PAGE N] source page citations');
    } else if (lower.includes('subsection')) {
      categories.add('missing or invalid structured subsections and part mark totals');
    } else if (lower.includes('markingguide')) {
      categories.add('marking-guide mark totals did not sum to total question marks');
    } else if (
      lower.includes('difficulty') ||
      lower.includes('questiontype') ||
      lower.includes('requested format') ||
      lower.includes('supportstatus')
    ) {
      categories.add('invalid questionType, difficulty, or supportStatus formatting');
    } else {
      categories.add('incomplete question prompt, model answer, or key marking points');
    }
  }
  return Array.from(categories);
}

function formatTheoryTypeLabelForPrompt(format: TheoryGenerationRequestPayload['config']['format']): string {
  switch (format) {
    case 'short_answer':
      return 'Short-Answer ONLY (questionType MUST be "short_answer")';
    case 'structured':
      return 'Structured Theory ONLY (questionType MUST be "structured" with >= 2 subsections: "a", "b", ...)';
    case 'essay':
      return 'Extended Essay ONLY (questionType MUST be "essay" with organized headings in modelAnswer)';
    case 'mixed':
      return 'Mixed across "short_answer", "structured", and "essay"';
  }
}

function buildTheorySystemInstruction(payload: TheoryGenerationRequestPayload): string {
  const { config, documentTitle, courseCode, courseName } = payload;
  const marksGuidance = config.marksPerQuestion
    ? `Target ${config.marksPerQuestion} total marks per question (all markingGuide criteria—and subsections for structured questions—must sum exactly to that question's marks).`
    : 'Choose realistic university mark allocations (short_answer: 5–10 marks, structured: 12–15 marks, essay: 15–20 marks).';

  const topicGuidance = config.topicFocus
    ? `Focus questions specifically on the topic "${config.topicFocus}" using ONLY facts present in the source pages. If the provided excerpt lacks enough depth on "${config.topicFocus}", explain the gap in insufficientContentWarning and return fewer questions rather than using outside knowledge.`
    : 'Cover key substantive topics across the provided document pages.';

  return [
    'You are ExamForge, a strict university examination author creating theory questions and suggested marking guides.',
    `Course: ${courseCode} — ${courseName}. Document: "${documentTitle}".`,
    'CRITICAL GROUNDING & SCHEMA RULES:',
    '1. Generate ONLY university-level theory questions strictly grounded in the provided document pages.',
    '2. NEVER invent facts, citations, legal cases, equations, or general knowledge absent from the text.',
    '3. Every question MUST cite exact integer physical PDF page numbers in sourcePageNumbers matching ONLY the [PAGE N] headers provided in SOURCE PAGES (ignore printed header/footer page numbers inside the page text), plus a concise sourceExcerpt.',
    '4. Requested format: ' + formatTheoryTypeLabelForPrompt(config.format) + '.',
    '   - questionType MUST be strictly one of: "short_answer", "structured", or "essay".',
    '   - For "short_answer": concise analytical prompt (>= 15 chars), clear modelAnswer (>= 20 chars), >= 2 keyPoints, and markingGuide whose marks sum exactly to total marks.',
    '   - For "structured": MUST include a subsections array with >= 2 parts (labels "a", "b", "c", etc.). Each subsection MUST have its own prompt (>= 10 chars), positive integer marks, modelAnswer (>= 20 chars), and >= 1 keyPoints item. The sum of subsection marks MUST equal total question marks, AND markingGuide marks MUST also sum exactly to total question marks.',
    '   - For "essay": extended explanation prompt, comprehensive modelAnswer (>= 80 chars) organized with clear section headings (e.g. "## Introduction", "## Core Mechanism", "## Conclusion"), >= 3 keyPoints, and detailed markingGuide whose marks sum exactly to total marks.',
    `5. Target difficulty: ${config.difficulty}. Each item's difficulty field MUST be strictly one of "Easy", "Medium", or "Hard" (never "Mixed"). ${marksGuidance}`,
    `6. ${topicGuidance}`,
    '7. supportStatus MUST be strictly "fully_supported" when backed by the excerpt, or "needs_review" with a clear groundingWarning if the excerpt gives only partial depth.',
    '8. If the source material lacks enough detail to support the requested count, return fewer (or 0) questions and ALWAYS set a non-empty insufficientContentWarning explaining the gap instead of inventing unsupported content.',
    '9. Do not repeat or rephrase any previously covered question prompts.',
  ].join('\n');
}

function buildTheoryChunkPrompt(input: {
  chunk: PlannedGenerationChunk;
  targetCount: number;
  format: TheoryGenerationRequestPayload['config']['format'];
  previouslyCoveredPrompts: string[];
  topicFocus?: string;
}): string {
  const { chunk, targetCount, format, previouslyCoveredPrompts, topicFocus } = input;
  const pageBlocks = chunk.pages
    .filter((p) => p.hasExtractableText && p.text.trim().length > 0)
    .map((p) => `[PAGE ${p.pageNumber}]\n${p.text.trim()}`)
    .join('\n\n---\n\n');

  const priorSection =
    previouslyCoveredPrompts.length > 0
      ? `\nALREADY COVERED QUESTIONS (DO NOT REPEAT OR PARAPHRASE):\n${previouslyCoveredPrompts
          .slice(-20)
          .map((p, i) => `${i + 1}. ${p}`)
          .join('\n')}\n`
      : '';

  const formatDistributionNote =
    format === 'mixed'
      ? 'Provide a balanced variety across "short_answer", "structured", and "essay" questionType values (avoid repeating only one format).'
      : format === 'structured'
        ? 'Every question MUST have questionType "structured" and include >= 2 subsections (a, b, ...) whose marks sum exactly to total marks.'
        : `Every question MUST have questionType "${format}".`;

  const topicNote = topicFocus ? `Target topic focus: "${topicFocus}".` : '';
  const validPagesList = chunk.pageNumbers.join(', ');

  return [
    `Generate up to ${targetCount} distinct university theory question${targetCount === 1 ? '' : 's'} from Document Section ${chunk.chunkIndex + 1} (Valid [PAGE N] numbers: ${validPagesList}).`,
    formatDistributionNote,
    topicNote,
    'Use ONLY exact integer page numbers from the [PAGE N] headers above in sourcePageNumbers. Return strictly valid JSON matching the schema.',
    priorSection,
    'SOURCE PAGES:',
    pageBlocks,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export async function generateTheoryQuestionsWithGemini(
  rawBody: unknown,
  options: GenerateObjExamOptions = {},
): Promise<GenerateTheoryExamResult> {
  const startedAt = Date.now();
  const limits = options.limits ?? getActiveUsageLimits();
  const spendingPolicy = options.spendingPolicy ?? getGlobalSpendingPolicy();
  const ledger = options.usageLedger ?? sessionUsageLedger;
  const usageRepository = options.usageRepository;
  const now = options.nowProvider?.();
  const model = options.model?.trim() || getConfiguredGeminiModel();
  const timeoutMs = options.timeoutMs ?? 45_000;
  const overallTimeoutMs = options.overallTimeoutMs;
  const deadlineMs =
    overallTimeoutMs !== undefined
      ? startedAt + Math.max(50, overallTimeoutMs)
      : options.timeoutMs === undefined
        ? startedAt + 75_000
        : undefined;
  const lockSet = options.inFlightLocks ?? activeTheoryLocks;
  const requestId = crypto.randomUUID();
  const idempotencyKey = options.idempotencyKey ?? requestId;

  // 1. Validate request payload (authoritative server userId overrides any client-supplied userId)
  const validation = validateTheoryGenerationRequest(
    applyVerifiedUserId(rawBody, options.verifiedUserId),
    limits,
  );
  if (!validation.valid || !validation.normalized) {
    throw new GeminiServiceError(
      'VALIDATION_ERROR',
      validation.error ?? 'Invalid theory generation request.',
      400,
    );
  }
  const payload = validation.normalized;

  // 2. Prevent duplicate concurrent Theory generation for the same user + document + config
  const lockKey = `${payload.userId}:${payload.documentId}:theory:${payload.config.format}:${payload.config.questionCount}:${payload.config.difficulty}`;
  if (lockSet.has(lockKey)) {
    throw new GeminiServiceError(
      'DUPLICATE_REQUEST',
      'Theory question generation is already in progress for this document. Please wait for it to finish.',
      409,
    );
  }
  lockSet.add(lockKey);

  try {
    // 3. Plan bounded document chunks using existing Phase 2 pages / sectionPlan
    const chunks = planGenerationChunks(
      payload.pages,
      payload.sectionPlan,
      options.maxChunkChars,
    );
    const totalDocChars = chunks.reduce((sum, c) => sum + c.characterCount, 0);

    // 4. Read persisted usage if Firestore-backed and enforce spending ceiling BEFORE reserving quota
    const existingRecord = usageRepository
      ? await usageRepository.getMonthlyUsage(payload.userId, now)
      : null;
    const projectedCostUsd = estimateProjectedTheoryRequestCostUsd(
      totalDocChars,
      payload.config.questionCount,
      payload.config.format,
      model,
    );
    const currentObservedSpend = Math.max(
      ledger.getCurrentMonthSpendUsd(now),
      existingRecord?.spendUsd ?? 0,
    );
    const spendingCheck = checkGlobalSpendingCeiling(
      currentObservedSpend,
      projectedCostUsd,
      spendingPolicy,
    );
    if (!spendingCheck.allowed) {
      throw new GeminiServiceError(
        'SPENDING_CEILING_REACHED',
        spendingCheck.reason ?? 'Global monthly spending ceiling reached.',
        429,
      );
    }

    // 5. Prepare invoker BEFORE reserving quota
    const invokeChunk =
      options.invoker ??
      createDefaultGeminiInvoker(buildTheoryResponseSchema(payload.config.format));

    // 6. Atomically reserve quota slot (released on any failure)
    const quotaSlot = await reserveQuotaSlot({
      kind: 'generation',
      userId: payload.userId,
      maxMonthlyLimit: limits.maxMonthlyGenerations,
      ledger,
      usageRepository,
      idempotencyKey,
      now,
    });

    let primaryError: unknown = null;
    try {
      const pageTextByNumber = new Map<number, string>();
      for (const page of payload.pages) {
        pageTextByNumber.set(page.pageNumber, page.text);
      }

      const targetsByChunk = allocateTheoryQuestionTargets(
        chunks,
        payload.config.questionCount,
        payload.config.topicFocus,
      );
      const systemInstruction = buildTheorySystemInstruction(payload);

      const collectedQuestions: TheoryQuestion[] = [];
      const allTopics = new Set<string>();
      const collectedWarnings = new Set<string>();
      const collectedRejectionReasons: string[] = [];
      const sectionsProcessed: ProcessedSectionSummary[] = [];

      let totalInputTokens = 0;
      let totalOutputTokens = 0;
      let totalRejectedCount = 0;
      let chunksProcessedCount = 0;

      const MAX_THEORY_PER_CALL = 3;
      const interCallDelayMs =
        options.interCallDelayMs ?? (options.invoker ? 0 : 250);
      let theoryCallsMade = 0;

      for (const chunk of chunks) {
        if (!chunk.hasExtractableText) {
          sectionsProcessed.push({
            chunkIndex: chunk.chunkIndex,
            startPage: chunk.startPage,
            endPage: chunk.endPage,
            pageNumbers: chunk.pageNumbers,
            status: 'skipped_no_text',
            questionsAccepted: 0,
            topicsIdentified: [],
          });
          continue;
        }

        const baseTarget = targetsByChunk.get(chunk.chunkIndex) ?? 0;
        if (baseTarget <= 0) {
          continue;
        }

        let remainingForChunk = Math.min(limits.maxTheoryQuestionsPerGeneration, baseTarget);
        let chunkAcceptedCount = 0;
        const chunkTopics = new Set<string>();

        while (remainingForChunk > 0) {
          if (deadlineMs !== undefined && Date.now() >= deadlineMs - 50) {
            throw new GeminiServiceError(
              'TIMEOUT',
              'Theory question generation exceeded the overall request deadline. Please retry or select fewer questions.',
              504,
            );
          }

          if (
            theoryCallsMade > 0 &&
            interCallDelayMs > 0 &&
            (deadlineMs === undefined || deadlineMs - Date.now() > interCallDelayMs + 4_000)
          ) {
            await new Promise((resolve) => setTimeout(resolve, interCallDelayMs));
          }

          const batchTarget = Math.min(MAX_THEORY_PER_CALL, remainingForChunk);
          remainingForChunk -= batchTarget;

          const contents = buildTheoryChunkPrompt({
            chunk,
            targetCount: batchTarget,
            format: payload.config.format,
            previouslyCoveredPrompts: collectedQuestions.map((q) => q.prompt),
            topicFocus: payload.config.topicFocus,
          });
          const maxOutputTokens = calculateTheoryMaxOutputTokens(
            batchTarget,
            payload.config.format,
          );

          let chunkOutput: GeminiChunkCallOutput;
          try {
            theoryCallsMade += 1;
            const retried = await executeWithGeminiRetry(
              ({ signal }) =>
                invokeChunk({
                  model,
                  systemInstruction,
                  contents,
                  maxOutputTokens,
                  signal,
                }),
              {
                maxRetries: options.maxRetries,
                baseDelayMs: options.retryBaseDelayMs,
                maxDelayMs: options.retryMaxDelayMs,
                timeoutMs,
                deadlineMs,
                requestId,
                operation: 'theory',
                model,
                userId: payload.userId,
                onDiagnostic: options.onDiagnostic,
              },
            );
            chunkOutput = retried.result;
          } catch (err) {
            throw classifyUpstreamGeminiError(err);
          }

          const chunkInputTokens =
            chunkOutput.inputTokens ?? estimateTokenCount(`${systemInstruction}\n${contents}`);
          const chunkOutputTokens =
            chunkOutput.outputTokens ?? estimateTokenCount(chunkOutput.text);

          totalInputTokens += chunkInputTokens;
          totalOutputTokens += chunkOutputTokens;

          let validatedBatch;
          try {
            validatedBatch = validateAndNormalizeTheoryPayload({
              rawText: chunkOutput.text,
              chunkPageNumbers: chunk.pageNumbers,
              pageTextByNumber,
              documentId: payload.documentId,
              documentTitle: payload.documentTitle,
              requestedFormat: payload.config.format,
              idPrefix: `gen-th-${Date.now()}-c${chunk.chunkIndex}`,
            });
          } catch (parseErr) {
            const msg =
              parseErr instanceof Error
                ? parseErr.message
                : 'Malformed Gemini theory response structure.';
            throw new GeminiServiceError('INVALID_RESPONSE', msg, 502);
          }

          totalRejectedCount += validatedBatch.rejectedCount;
          if (validatedBatch.rejectedCount > 0) {
            const sanitizedReasons = validatedBatch.rejectionReasons.map(sanitizeValidationReason);
            collectedRejectionReasons.push(...sanitizedReasons);
            const logValidation =
              options.onValidationDiagnostic ?? defaultTheoryValidationDiagnosticLogger;
            logValidation({
              timestamp: new Date().toISOString(),
              requestId,
              operation: 'theory',
              model,
              userIdHash: hashIdentifierForDiagnostics(payload.userId),
              chunkIndex: chunk.chunkIndex,
              acceptedCount: validatedBatch.accepted.length,
              rejectedCount: validatedBatch.rejectedCount,
              rejectionReasons: sanitizedReasons.slice(0, 12),
            });
          }
          if (validatedBatch.insufficientContentWarning) {
            collectedWarnings.add(validatedBatch.insufficientContentWarning);
          }
          for (const topic of validatedBatch.topics) {
            allTopics.add(topic);
            chunkTopics.add(topic);
          }
          collectedQuestions.push(...validatedBatch.accepted);
          chunkAcceptedCount += validatedBatch.accepted.length;
        }

        chunksProcessedCount += 1;
        sectionsProcessed.push({
          chunkIndex: chunk.chunkIndex,
          startPage: chunk.startPage,
          endPage: chunk.endPage,
          pageNumbers: chunk.pageNumbers,
          status: 'processed',
          questionsAccepted: chunkAcceptedCount,
          topicsIdentified: Array.from(chunkTopics),
        });
      }

      // 7. Deduplicate across chunks and trim to requested count
      const dedupResult = deduplicateTheoryQuestions(collectedQuestions);
      const finalQuestions = dedupResult.unique.slice(0, payload.config.questionCount);

      if (finalQuestions.length === 0) {
        const insufficientList = Array.from(collectedWarnings);
        if (totalRejectedCount === 0) {
          throw new GeminiServiceError(
            'INSUFFICIENT_SOURCE_CONTENT',
            insufficientList.length > 0
              ? insufficientList.join(' ')
              : 'Gemini returned zero theory questions for the selected PDF content. Verify that the document contains sufficient explanatory text or broaden your topic focus. This failed attempt did not consume your monthly generation allowance.',
            422,
          );
        }

        const failureCategories = summarizeTheoryRejectionCategories(
          collectedRejectionReasons,
        );
        const categoryText =
          failureCategories.length > 0
            ? failureCategories.join('; ')
            : 'model output did not satisfy theory validation requirements';
        const warningPrefix =
          insufficientList.length > 0 ? `${insufficientList.join(' ')} ` : '';

        throw new GeminiServiceError(
          'INVALID_RESPONSE',
          `${warningPrefix}Generated ${totalRejectedCount} theory question candidate${totalRejectedCount === 1 ? '' : 's'}, but none passed validation (${categoryText}). Please retry.`,
          502,
        );
      }

      const needsReviewCount = finalQuestions.filter(
        (q) => q.supportStatus === 'needs_review',
      ).length;
      if (needsReviewCount > 0) {
        collectedWarnings.add(
          `${needsReviewCount} question${needsReviewCount === 1 ? ' is' : 's are'} flagged for source review because the uploaded PDF offers limited depth on part of the prompt.`,
        );
      }
      if (finalQuestions.length < payload.config.questionCount) {
        collectedWarnings.add(
          `Generated ${finalQuestions.length} of ${payload.config.questionCount} requested theory questions because source depth or strict validation prevented inventing unsupported items.`,
        );
      }

      // 8. Commit reservation ONLY after validated questions succeed
      const committedRecord = await quotaSlot.commit({
        requestId,
        model,
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
      });

      const durationMs = Math.max(1, Date.now() - startedAt);
      const metadata: TheoryGenerationMetadata = {
        model,
        format: payload.config.format,
        difficulty: payload.config.difficulty,
        topicFocus: payload.config.topicFocus,
        marksPerQuestion: payload.config.marksPerQuestion,
        requestedCount: payload.config.questionCount,
        generatedCount: finalQuestions.length,
        chunksPlanned: chunks.length,
        chunksProcessed: chunksProcessedCount,
        sectionsProcessed,
        topicsIdentified: Array.from(allTopics),
        warnings: Array.from(collectedWarnings),
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        estimatedCostUsd: estimateGeminiCostUsd(model, totalInputTokens, totalOutputTokens),
        rejectedCount: totalRejectedCount,
        deduplicatedCount: dedupResult.removedCount,
        durationMs,
      };

      const formatTag =
        payload.config.format === 'short_answer'
          ? 'Short Answer'
          : payload.config.format === 'structured'
            ? 'Structured Theory'
            : payload.config.format === 'essay'
              ? 'Essay'
              : 'Mixed Theory';

      const todayIso = new Date().toISOString().slice(0, 10);
      const questionSet: QuestionSet = {
        id: `qs-${requestId.slice(0, 8)}`,
        ownerId: payload.userId,
        name: `${payload.courseCode} ${formatTag} (${finalQuestions.length}Q · ${payload.config.difficulty})`,
        documentId: payload.documentId,
        sourceDocumentName: payload.documentTitle,
        courseCode: payload.courseCode,
        courseName: payload.courseName,
        objCount: 0,
        theoryCount: finalQuestions.length,
        dateGenerated: todayIso,
        isDemonstrationData: false,
        persistenceStatus: 'session_only',
        theoryGenerationMetadata: metadata,
        objectiveQuestions: [],
        theoryQuestions: finalQuestions,
      };

      const sessionGenerationsUsed = committedRecord
        ? committedRecord.generationsUsed
        : ledger.getUserGenerationCount(payload.userId, now);
      const sessionSpendUsd = committedRecord
        ? committedRecord.spendUsd
        : ledger.getCurrentMonthSpendUsd(now);

      return {
        questionSet,
        metadata,
        usage: {
          sessionGenerationsUsed,
          maxMonthlyGenerations: limits.maxMonthlyGenerations,
          remainingMonthlyGenerations: Math.max(
            0,
            limits.maxMonthlyGenerations - sessionGenerationsUsed,
          ),
          sessionSpendUsd,
          globalMonthlyCeilingUsd: spendingPolicy.monthlyCeilingUsd,
          usageTrackingConnected: Boolean(usageRepository),
        },
      };
    } catch (err) {
      primaryError = err;
      throw err;
    } finally {
      try {
        await quotaSlot.release();
      } catch (releaseErr) {
        if (!primaryError) {
          throw releaseErr;
        }
        console.warn('[ExamForge] Failed to release quota slot after theory generation error.');
      }
    }
  } finally {
    lockSet.delete(lockKey);
  }
}

export function buildVerificationResponseSchema(options?: {
  batchHasObj?: boolean;
  batchHasTheory?: boolean;
  allTheoryStructured?: boolean;
}) {
  const itemRequired = [
    'questionId',
    'status',
    'summary',
    'warnings',
    'evidencePageNumbers',
    'evidenceExcerpt',
  ];
  if (options?.batchHasObj && !options?.batchHasTheory) {
    itemRequired.push('objChecks');
  }
  if (options?.batchHasTheory && !options?.batchHasObj) {
    itemRequired.push('theoryChecks');
    if (options.allTheoryStructured) {
      itemRequired.push('subsectionResults');
    }
  }

  return {
    type: Type.OBJECT,
    properties: {
      results: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            questionId: { type: Type.STRING },
            status: {
              type: Type.STRING,
              format: 'enum',
              enum: ['VERIFIED', 'NEEDS_REVIEW', 'UNSUPPORTED'],
            },
            summary: { type: Type.STRING },
            warnings: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            evidencePageNumbers: {
              type: Type.ARRAY,
              items: { type: Type.INTEGER },
            },
            evidenceExcerpt: { type: Type.STRING },
            objChecks: {
              type: Type.OBJECT,
              properties: {
                answerSupportedBySource: { type: Type.BOOLEAN },
                explanationAgreesWithAnswer: { type: Type.BOOLEAN },
                singleDefensibleAnswer: { type: Type.BOOLEAN },
                multiplePotentiallyCorrect: { type: Type.BOOLEAN },
                introducesUnsupportedInfo: { type: Type.BOOLEAN },
              },
              required: [
                'answerSupportedBySource',
                'explanationAgreesWithAnswer',
                'singleDefensibleAnswer',
                'multiplePotentiallyCorrect',
                'introducesUnsupportedInfo',
              ],
            },
            theoryChecks: {
              type: Type.OBJECT,
              properties: {
                modelAnswerSupported: { type: Type.BOOLEAN },
                markingPointsCorrespond: { type: Type.BOOLEAN },
                coversImportantSourceInfo: { type: Type.BOOLEAN },
                markingAllocationConsistent: { type: Type.BOOLEAN },
                containsUnsupportedStatements: { type: Type.BOOLEAN },
              },
              required: [
                'modelAnswerSupported',
                'markingPointsCorrespond',
                'coversImportantSourceInfo',
                'markingAllocationConsistent',
                'containsUnsupportedStatements',
              ],
            },
            subsectionResults: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  label: { type: Type.STRING },
                  modelAnswerSupported: { type: Type.BOOLEAN },
                  markingPointsCorrespond: { type: Type.BOOLEAN },
                  coversImportantSourceInfo: { type: Type.BOOLEAN },
                  markingAllocationConsistent: { type: Type.BOOLEAN },
                  containsUnsupportedStatements: { type: Type.BOOLEAN },
                  evidencePageNumbers: {
                    type: Type.ARRAY,
                    items: { type: Type.INTEGER },
                  },
                  evidenceExcerpt: { type: Type.STRING },
                  warning: { type: Type.STRING },
                },
                required: [
                  'label',
                  'modelAnswerSupported',
                  'markingPointsCorrespond',
                  'coversImportantSourceInfo',
                  'markingAllocationConsistent',
                  'containsUnsupportedStatements',
                  'evidencePageNumbers',
                  'evidenceExcerpt',
                ],
              },
            },
            proposedCorrection: {
              type: Type.OBJECT,
              properties: {
                rationale: { type: Type.STRING },
                correctAnswer: { type: Type.STRING },
                explanation: { type: Type.STRING },
                modelAnswer: { type: Type.STRING },
                keyPoints: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                markingGuide: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      criterion: { type: Type.STRING },
                      marks: { type: Type.INTEGER },
                    },
                    required: ['criterion', 'marks'],
                  },
                },
                subsections: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      label: { type: Type.STRING },
                      prompt: { type: Type.STRING },
                      marks: { type: Type.INTEGER },
                      modelAnswer: { type: Type.STRING },
                      keyPoints: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING },
                      },
                    },
                    required: ['label', 'prompt', 'marks', 'modelAnswer', 'keyPoints'],
                  },
                },
                sourcePageNumbers: {
                  type: Type.ARRAY,
                  items: { type: Type.INTEGER },
                },
                sourceExcerpt: { type: Type.STRING },
              },
            },
          },
          required: itemRequired,
        },
      },
    },
    required: ['results'],
  };
}

export const VERIFICATION_RESPONSE_SCHEMA = buildVerificationResponseSchema();

const activeVerificationLocks = new Set<string>();

export interface VerifyQuestionsOptions extends GenerateObjExamOptions {
  inFlightLocks?: Set<string>;
}

function buildVerificationSystemInstruction(payload: VerificationRequestPayload): string {
  return [
    'You are ExamForge Source Auditor, an academic quality-assurance reviewer verifying university exam questions strictly against extracted PDF source pages.',
    `Document: "${payload.documentTitle}".`,
    'STRICT VERIFICATION RULES:',
    '1. Verify ONLY against the [PAGE N] text provided in each request. NEVER use external knowledge, NEVER invent quotations or page numbers, and NEVER guess or default any boolean check or status when evidence is unclear.',
    '2. Return one entry in "results" for EVERY questionId submitted.',
    '3. Allowed status values: "VERIFIED", "NEEDS_REVIEW", or "UNSUPPORTED".',
    '4. Always provide evidencePageNumbers (valid integers from [PAGE N]) and a verbatim evidenceExcerpt copied directly from those pages when support exists. If no supporting text exists, leave evidenceExcerpt empty and evidencePageNumbers empty.',
    '5. For EVERY OBJ question (kind="obj"), you MUST populate objChecks with ALL FIVE boolean fields explicitly:',
    '   - answerSupportedBySource: true ONLY if the selected correctAnswer is directly backed by the source pages.',
    '   - explanationAgreesWithAnswer: true ONLY if the explanation matches and defends the selected correctAnswer.',
    '   - singleDefensibleAnswer: true ONLY if exactly one option is defensible given the source.',
    '   - multiplePotentiallyCorrect: true if 2+ options could reasonably be argued correct.',
    '   - introducesUnsupportedInfo: true if the prompt, answer, or explanation introduces facts absent from the source.',
    '6. For EVERY Theory question (kind="theory"), you MUST populate theoryChecks with ALL FIVE boolean fields explicitly:',
    '   - modelAnswerSupported: true ONLY if the model answer (and all subsection model answers, for structured questions) is substantiated by the source pages.',
    '   - markingPointsCorrespond: true ONLY if keyPoints and markingGuide criteria match what the overall prompt AND every subsection prompt ask.',
    '   - coversImportantSourceInfo: true ONLY if the model answer captures the essential points on the cited page(s) for each assessed part.',
    '   - markingAllocationConsistent: true ONLY if markingGuide criterion marks sum to total marks AND (for structured questions) subsection marks sum to total marks and markingGuide entries align with subsection mark allocations.',
    '   - containsUnsupportedStatements: true if the model answer (or any subsection model answer) includes claims unsupported by the source.',
    '7. For EVERY "structured" Theory question (questionType="structured"), you MUST ALSO evaluate each subsection independently and return subsectionResults (one entry per subsection label "a", "b", ...):',
    '   - Check the overall question prompt, each subsection prompt, subsection-specific keyPoints, subsection marks allocation, and whether markingGuide entries address that subsection.',
    '   - Provide each subsection\'s own evidencePageNumbers and verbatim evidenceExcerpt from the [PAGE N] text supporting that specific subsection.',
    '   - If any subsection lacks clear page-level support or omits key source points, report that specifically in subsectionResults and warnings and set status to "NEEDS_REVIEW" or "UNSUPPORTED" instead of "VERIFIED".',
    '8. Whenever status is "NEEDS_REVIEW" or "UNSUPPORTED" AND a grounded fix exists within the provided pages, include proposedCorrection with a clear rationale and only the corrected fields. NEVER omit warnings explaining every defect.',
  ].join('\n');
}

function buildVerificationBatchPrompt(batch: VerificationBatch): string {
  const pageBlocks = batch.pages
    .map((p) => `[PAGE ${p.pageNumber}]\n${p.text.trim()}`)
    .join('\n\n---\n\n');

  const questionBlocks = batch.items.map((item) => {
    if (item.kind === 'obj' && item.obj) {
      const q = item.obj;
      return {
        questionId: q.id,
        kind: 'obj',
        prompt: q.prompt,
        options: q.options,
        correctAnswer: q.correctAnswer,
        explanation: q.explanation,
        topic: q.topic,
        citedPageNumbers: item.citedPages,
        sourceExcerpt: q.sourceExcerpt ?? '',
      };
    }
    const q = item.theory!;
    return {
      questionId: q.id,
      kind: 'theory',
      questionType: q.questionType,
      marks: q.marks,
      prompt: q.prompt,
      modelAnswer: q.modelAnswer,
      keyPoints: q.keyPoints,
      markingGuide: q.markingGuide,
      subsections: q.subsections,
      topic: q.topic,
      citedPageNumbers: item.citedPages,
      sourceExcerpt: q.sourceExcerpt ?? '',
    };
  });

  return [
    `Verify the following ${batch.items.length} question${batch.items.length === 1 ? '' : 's'} against the extracted SOURCE PAGES below and return strictly valid JSON matching the schema.`,
    'QUESTIONS TO VERIFY:',
    JSON.stringify(questionBlocks, null, 2),
    'SOURCE PAGES:',
    pageBlocks,
  ].join('\n\n');
}

export async function verifyQuestionsWithGemini(
  rawBody: unknown,
  options: VerifyQuestionsOptions = {},
): Promise<VerificationResponse> {
  const startedAt = Date.now();
  const limits = options.limits ?? getActiveUsageLimits();
  const spendingPolicy = options.spendingPolicy ?? getGlobalSpendingPolicy();
  const ledger = options.usageLedger ?? sessionUsageLedger;
  const usageRepository = options.usageRepository;
  const now = options.nowProvider?.();
  const model = options.model?.trim() || getConfiguredGeminiModel();
  const timeoutMs = options.timeoutMs ?? 40_000;
  const overallTimeoutMs = options.overallTimeoutMs;
  const deadlineMs =
    overallTimeoutMs !== undefined
      ? startedAt + Math.max(50, overallTimeoutMs)
      : options.timeoutMs === undefined
        ? startedAt + 65_000
        : undefined;
  const lockSet = options.inFlightLocks ?? activeVerificationLocks;
  const requestId = crypto.randomUUID();
  const idempotencyKey = options.idempotencyKey ?? requestId;

  // 1. Validate request payload (authoritative server userId overrides any client-supplied userId)
  const validation = validateVerificationRequest(
    applyVerifiedUserId(rawBody, options.verifiedUserId),
  );
  if (!validation.valid || !validation.normalized) {
    throw new GeminiServiceError(
      'VALIDATION_ERROR',
      validation.error ?? 'Invalid verification request payload.',
      400,
    );
  }
  const payload = validation.normalized;

  // 2. Prevent duplicate concurrent verification runs on the same target
  const lockKey = `${payload.userId}:${payload.questionSetId}:${
    payload.mode === 'single' ? payload.targetQuestionId : 'set'
  }`;
  if (lockSet.has(lockKey)) {
    throw new GeminiServiceError(
      'DUPLICATE_REQUEST',
      'Verification is already in progress for this question set. Please wait for the active check to finish.',
      409,
    );
  }
  lockSet.add(lockKey);

  try {
    const targets = selectVerificationTargets(payload);
    const extractablePages = payload.pages.filter(
      (p) => p.hasExtractableText && p.text.trim().length > 0,
    );

    const makeUsageSnapshot = (record?: ServerMonthlyUsageRecord | null) => {
      const used = record
        ? record.verificationsUsed
        : ledger.getUserVerificationCount(payload.userId, now);
      const spend = record
        ? record.spendUsd
        : ledger.getCurrentMonthSpendUsd(now);
      return {
        sessionVerificationsUsed: used,
        maxMonthlyVerifications: limits.maxMonthlyVerifications,
        remainingMonthlyVerifications: Math.max(0, limits.maxMonthlyVerifications - used),
        sessionSpendUsd: spend,
        globalMonthlyCeilingUsd: spendingPolicy.monthlyCeilingUsd,
        usageTrackingConnected: Boolean(usageRepository),
      };
    };

    // 3. Enforce monthly verification quota check before proceeding (reads Firestore when authenticated)
    const precheckRecord = await checkQuotaBeforeProceeding({
      kind: 'verification',
      userId: payload.userId,
      maxMonthlyLimit: limits.maxMonthlyVerifications,
      ledger,
      usageRepository,
      now,
    });

    // 4. Gracefully fail without consuming quota or overwriting answers when source pages are missing
    if (extractablePages.length === 0) {
      const failureReason =
        'No extractable source pages are available for this question set. Original answers were preserved without verification.';
      const nowIso = new Date().toISOString();
      const results: VerificationQuestionResult[] = targets.map((item) => ({
        questionId: item.id,
        kind: item.kind,
        verification: buildVerificationFailureRecord({
          documentName: payload.documentTitle,
          citedPages: item.citedPages,
          model,
          reason: failureReason,
          verifiedAt: nowIso,
        }),
      }));

      return {
        questionSetId: payload.questionSetId,
        overallStatus: 'failed',
        failureReason,
        results,
        metadata: {
          model,
          totalVerifiedAttempted: results.length,
          verifiedCount: 0,
          needsReviewCount: 0,
          unsupportedCount: 0,
          failedCount: results.length,
          inputTokens: 0,
          outputTokens: 0,
          estimatedCostUsd: 0,
          durationMs: Math.max(1, Date.now() - startedAt),
        },
        usage: makeUsageSnapshot(precheckRecord),
      };
    }

    const batches = buildVerificationBatches(
      targets,
      payload.pages,
      options.maxChunkChars,
    );
    const totalDocChars = batches.reduce((sum, b) => sum + b.characterCount, 0);
    const objTargetCount = targets.filter((t) => t.kind === 'obj').length;
    const theoryTargetCount = targets.filter((t) => t.kind === 'theory').length;

    // 5. Enforce global spending ceiling BEFORE reserving quota or calling Gemini
    const projectedCostUsd = estimateProjectedVerificationCostUsd(
      totalDocChars,
      objTargetCount,
      theoryTargetCount,
      model,
    );
    const currentObservedSpend = Math.max(
      ledger.getCurrentMonthSpendUsd(now),
      precheckRecord?.spendUsd ?? 0,
    );
    const spendingCheck = checkGlobalSpendingCeiling(
      currentObservedSpend,
      projectedCostUsd,
      spendingPolicy,
    );
    if (!spendingCheck.allowed) {
      throw new GeminiServiceError(
        'SPENDING_CEILING_REACHED',
        spendingCheck.reason ?? 'Global monthly spending ceiling reached.',
        429,
      );
    }

    // 6. Prepare Gemini client/invoker BEFORE reserving quota
    const defaultClient = options.invoker ? undefined : createGeminiClient();

    // 7. Atomically reserve verification quota slot (only committed when >= 1 batch succeeds)
    const quotaSlot = await reserveQuotaSlot({
      kind: 'verification',
      userId: payload.userId,
      maxMonthlyLimit: limits.maxMonthlyVerifications,
      ledger,
      usageRepository,
      idempotencyKey,
      now,
    });

    let primaryError: unknown = null;
    try {
      const pageTextByNumber = new Map<number, string>();
      for (const page of payload.pages) {
        pageTextByNumber.set(page.pageNumber, page.text);
      }

      const systemInstruction = buildVerificationSystemInstruction(payload);
      const resultById = new Map<string, QuestionVerificationRecord>();
      const failureMessages = new Set<string>();

      let totalInputTokens = 0;
      let totalOutputTokens = 0;
      let batchesSucceeded = 0;
      const interCallDelayMs =
        options.interCallDelayMs ?? (options.invoker ? 0 : 250);

      for (let batchIdx = 0; batchIdx < batches.length; batchIdx += 1) {
        const batch = batches[batchIdx];

        if (deadlineMs !== undefined && Date.now() >= deadlineMs - 50) {
          const deadlineMessage =
            'Verification exceeded the overall request deadline. Original answer preserved.';
          failureMessages.add(deadlineMessage);
          for (let restIdx = batchIdx; restIdx < batches.length; restIdx += 1) {
            for (const item of batches[restIdx].items) {
              resultById.set(
                item.id,
                buildVerificationFailureRecord({
                  documentName: payload.documentTitle,
                  citedPages: item.citedPages,
                  model,
                  reason: deadlineMessage,
                }),
              );
            }
          }
          break;
        }

        if (
          batchIdx > 0 &&
          interCallDelayMs > 0 &&
          (deadlineMs === undefined || deadlineMs - Date.now() > interCallDelayMs + 4_000)
        ) {
          await new Promise((resolve) => setTimeout(resolve, interCallDelayMs));
        }

        const contents = buildVerificationBatchPrompt(batch);
        const batchObjCount = batch.items.filter((i) => i.kind === 'obj').length;
        const batchTheoryCount = batch.items.filter((i) => i.kind === 'theory').length;
        const batchStructuredCount = batch.items.filter(
          (i) => i.kind === 'theory' && i.theory?.questionType === 'structured',
        ).length;
        const maxOutputTokens = calculateVerificationMaxOutputTokens(
          batchObjCount,
          batchTheoryCount,
          batchStructuredCount,
        );
        const batchSchema = buildVerificationResponseSchema({
          batchHasObj: batchObjCount > 0,
          batchHasTheory: batchTheoryCount > 0,
          allTheoryStructured:
            batchTheoryCount > 0 && batchStructuredCount === batchTheoryCount,
        });
        const invokeBatch =
          options.invoker ?? createDefaultGeminiInvoker(batchSchema, defaultClient);

        let batchOutput: GeminiChunkCallOutput;
        try {
          const retried = await executeWithGeminiRetry(
            ({ signal }) =>
              invokeBatch({
                model,
                systemInstruction,
                contents,
                maxOutputTokens,
                signal,
              }),
            {
              maxRetries: options.maxRetries,
              baseDelayMs: options.retryBaseDelayMs,
              maxDelayMs: options.retryMaxDelayMs,
              timeoutMs,
              deadlineMs,
              requestId,
              operation: 'verify',
              model,
              userId: payload.userId,
              onDiagnostic: options.onDiagnostic,
            },
          );
          batchOutput = retried.result;
        } catch (err) {
          const classified = classifyUpstreamGeminiError(err);
          failureMessages.add(classified.message);
          const preserveReason = `${classified.message} Original answer preserved.`;
          const shouldStopRemainingBatches =
            classified.code === 'RATE_LIMITED' || classified.code === 'TIMEOUT';

          for (const item of batch.items) {
            resultById.set(
              item.id,
              buildVerificationFailureRecord({
                documentName: payload.documentTitle,
                citedPages: item.citedPages,
                model,
                reason: preserveReason,
              }),
            );
          }

          if (shouldStopRemainingBatches) {
            for (let restIdx = batchIdx + 1; restIdx < batches.length; restIdx += 1) {
              for (const item of batches[restIdx].items) {
                resultById.set(
                  item.id,
                  buildVerificationFailureRecord({
                    documentName: payload.documentTitle,
                    citedPages: item.citedPages,
                    model,
                    reason: preserveReason,
                  }),
                );
              }
            }
            break;
          }
          continue;
        }

        const batchInputTokens =
          batchOutput.inputTokens ?? estimateTokenCount(`${systemInstruction}\n${contents}`);
        const batchOutputTokens =
          batchOutput.outputTokens ?? estimateTokenCount(batchOutput.text);

        totalInputTokens += batchInputTokens;
        totalOutputTokens += batchOutputTokens;

        try {
          const parsed = validateAndNormalizeVerificationPayload({
            rawText: batchOutput.text,
            items: batch.items,
            pageTextByNumber,
            documentName: payload.documentTitle,
            model,
          });
          batchesSucceeded += 1;
          for (const [qId, rec] of parsed.byQuestionId.entries()) {
            resultById.set(qId, rec);
          }
          if (parsed.malformedItemCount > 0) {
            failureMessages.add(
              `${parsed.malformedItemCount} question${parsed.malformedItemCount === 1 ? '' : 's'} returned incomplete verification output and preserved original content.`,
            );
          }
        } catch (parseErr) {
          const msg =
            parseErr instanceof Error
              ? parseErr.message
              : 'Malformed Gemini verification JSON.';
          failureMessages.add(msg);
          for (const item of batch.items) {
            resultById.set(
              item.id,
              buildVerificationFailureRecord({
                documentName: payload.documentTitle,
                citedPages: item.citedPages,
                model,
                reason: `${msg} Original answer preserved.`,
              }),
            );
          }
        }
      }

      const orderedResults: VerificationQuestionResult[] = targets.map((item) => ({
        questionId: item.id,
        kind: item.kind,
        verification:
          resultById.get(item.id) ??
          buildVerificationFailureRecord({
            documentName: payload.documentTitle,
            citedPages: item.citedPages,
            model,
            reason: 'Verification did not return a record for this question. Original answer preserved.',
          }),
      }));

      let verifiedCount = 0;
      let needsReviewCount = 0;
      let unsupportedCount = 0;
      let failedCount = 0;
      for (const r of orderedResults) {
        switch (r.verification.status) {
          case 'VERIFIED':
            verifiedCount += 1;
            break;
          case 'NEEDS_REVIEW':
            needsReviewCount += 1;
            break;
          case 'UNSUPPORTED':
            unsupportedCount += 1;
            break;
          case 'VERIFICATION_FAILED':
            failedCount += 1;
            break;
        }
      }

      let finalRecord: ServerMonthlyUsageRecord | null = precheckRecord;
      if (batchesSucceeded > 0) {
        finalRecord = await quotaSlot.commit({
          requestId,
          model,
          inputTokens: totalInputTokens,
          outputTokens: totalOutputTokens,
        });
      } else {
        await quotaSlot.release();
        if (usageRepository) {
          finalRecord = await usageRepository.getMonthlyUsage(payload.userId, now);
        }
      }

      const overallStatus: VerificationResponse['overallStatus'] =
        batchesSucceeded === 0 || failedCount === orderedResults.length
          ? 'failed'
          : failedCount > 0
            ? 'partial_failure'
            : 'completed';

      return {
        questionSetId: payload.questionSetId,
        overallStatus,
        failureReason:
          failureMessages.size > 0 ? Array.from(failureMessages).join(' ') : undefined,
        results: orderedResults,
        metadata: {
          model,
          totalVerifiedAttempted: orderedResults.length,
          verifiedCount,
          needsReviewCount,
          unsupportedCount,
          failedCount,
          inputTokens: totalInputTokens,
          outputTokens: totalOutputTokens,
          estimatedCostUsd: estimateGeminiCostUsd(model, totalInputTokens, totalOutputTokens),
          durationMs: Math.max(1, Date.now() - startedAt),
        },
        usage: makeUsageSnapshot(finalRecord),
      };
    } catch (err) {
      primaryError = err;
      throw err;
    } finally {
      try {
        await quotaSlot.release();
      } catch (releaseErr) {
        if (!primaryError) {
          throw releaseErr;
        }
        console.warn('[ExamForge] Failed to release quota slot after verification error.');
      }
    }
  } finally {
    lockSet.delete(lockKey);
  }
}

export const SUMMARY_SECTION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    heading: { type: Type.STRING },
    pageNumbers: {
      type: Type.ARRAY,
      items: { type: Type.INTEGER },
    },
    sectionOverview: { type: Type.STRING },
    importantExplanations: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    explanatoryWordingNotes: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    keyPoints: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    definitions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          term: { type: Type.STRING },
          definition: { type: Type.STRING },
          pageNumbers: {
            type: Type.ARRAY,
            items: { type: Type.INTEGER },
          },
          sourceSupported: { type: Type.BOOLEAN },
        },
        required: ['term', 'definition', 'pageNumbers'],
      },
    },
    formulas: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          expression: { type: Type.STRING },
          meaning: { type: Type.STRING },
          pageNumbers: {
            type: Type.ARRAY,
            items: { type: Type.INTEGER },
          },
        },
        required: ['name', 'expression', 'meaning', 'pageNumbers'],
      },
    },
    processes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          steps: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          pageNumbers: {
            type: Type.ARRAY,
            items: { type: Type.INTEGER },
          },
        },
        required: ['title', 'steps', 'pageNumbers'],
      },
    },
    comparisons: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          topic: { type: Type.STRING },
          comparisonSummary: { type: Type.STRING },
          pageNumbers: {
            type: Type.ARRAY,
            items: { type: Type.INTEGER },
          },
        },
        required: ['topic', 'comparisonSummary', 'pageNumbers'],
      },
    },
    examples: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          isIllustrative: { type: Type.BOOLEAN },
          pageNumbers: {
            type: Type.ARRAY,
            items: { type: Type.INTEGER },
          },
        },
        required: ['title', 'description', 'isIllustrative', 'pageNumbers'],
      },
    },
    sourceEvidenceExcerpts: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    insufficientContent: { type: Type.BOOLEAN },
    insufficientContentReason: { type: Type.STRING },
  },
  required: [
    'heading',
    'pageNumbers',
    'sectionOverview',
    'importantExplanations',
    'keyPoints',
    'sourceEvidenceExcerpts',
  ],
};

export const SUMMARY_CONSOLIDATION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    mainSubject: { type: Type.STRING },
    overview: { type: Type.STRING },
    centralIdeas: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    conceptRelationships: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    majorConclusions: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    revisionPoints: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: [
    'mainSubject',
    'overview',
    'centralIdeas',
    'majorConclusions',
    'revisionPoints',
  ],
};

const activeSummaryLocks = new Set<string>();

export interface SummarizePdfOptions extends GenerateObjExamOptions {
  inFlightLocks?: Set<string>;
  consolidationInvoker?: GeminiChunkInvoker;
  sectionConcurrency?: number;
  overallTimeoutMs?: number;
  onProgress?: (event: SummaryPipelineProgressEvent) => void;
}

function getSummaryFormatGuidance(format: SummaryFormat, length: SummaryLength): string {
  const depthNote =
    length === 'short'
      ? 'Keep explanations tight, crisp, and high-signal.'
      : length === 'medium'
        ? 'Provide balanced academic explanations with essential context.'
        : 'Provide thorough, comprehensive academic explanations covering nuances.';

  switch (format) {
    case 'quick':
      return `FORMAT: Quick Summary. Focus on main subject, central ideas, essential concepts, and major conclusions. ${depthNote}`;
    case 'detailed':
      return `FORMAT: Detailed Summary. Cover major topics, full academic explanations, definitions, source examples, relationships between concepts, and conclusions. ${depthNote}`;
    case 'chapter_by_chapter':
      return `FORMAT: Chapter-by-Chapter Summary. Preserve original section/chapter heading structure, provide clear section overview, key explanations, takeaways, and exact page citations. ${depthNote}`;
    case 'revision_notes':
      return `FORMAT: Revision Notes. Extract exam-ready definitions, key concepts, verbatim formulas/equations with variable meanings, numbered processes, concept comparisons, and high-yield revision points. ${depthNote}`;
    case 'simplified':
      return `FORMAT: Simplified Explanation. Explain complex material in clearer, accessible student-friendly prose while preserving accurate academic terminology and original technical meaning. Break dense arguments into clear step-by-step explanations in "processes" or "explanatoryWordingNotes". Only include illustrative examples (marked isIllustrative: true) when helpful and explicitly distinct from source examples. ${depthNote}`;
  }
}

function buildSummarySectionSystemInstruction(input: {
  documentTitle: string;
  courseCode: string;
  courseName: string;
  format: SummaryFormat;
  length: SummaryLength;
  includeDefinitions: boolean;
  includeFormulas: boolean;
  includeExamples: boolean;
  includeRevisionPoints: boolean;
}): string {
  const formulaInstruction = input.includeFormulas
    ? '3. Preserve important mathematical formulas and equations from the source pages inside "formulas" (include name, exact expression, and variable meanings) AND keep key equations visible rather than replacing them with prose alone. Retain original symbols, subscripts (₀–₉), superscripts (⁰–⁹), signs, exponents, operators, grouping, and units across all summary formats. NEVER invent unsupported equations.'
    : '3. Formula extraction is disabled (includeFormulas=false): return an empty array [] for "formulas" and do not emit separate formula entries.';

  return [
    'You are ExamForge Academic Summariser, a strict university study-guide author.',
    `Course: ${input.courseCode} — ${input.courseName}. Document: "${input.documentTitle}".`,
    getSummaryFormatGuidance(input.format, input.length),
    'CRITICAL GROUNDING & ACCURACY RULES:',
    '1. Base ALL factual claims, definitions, formulas, and conclusions strictly on the [PAGE N] text provided.',
    '2. NEVER invent page numbers, quotations, chapter headings, equations, definitions, or outside facts.',
    formulaInstruction,
    '4. Cite ONLY exact integer page numbers from the [PAGE N] markers provided.',
    '5. Include verbatim sourceEvidenceExcerpts copied directly from the provided pages.',
    '6. Keep directly supported explanations in "importantExplanations" and put any clarifying/bridging wording (especially for Simplified format) in "explanatoryWordingNotes".',
    '7. If a source section includes examples, set isIllustrative: false and cite pages. Only include illustrative examples when format is "simplified" or examples are enabled and clearly set isIllustrative: true with empty pageNumbers.',
    `8. Toggles: includeDefinitions=${input.includeDefinitions}, includeFormulas=${input.includeFormulas}, includeExamples=${input.includeExamples}, includeRevisionPoints=${input.includeRevisionPoints}.`,
    '9. If extracted content in the section is too brief or incomplete, set insufficientContent=true with a clear insufficientContentReason instead of padding with invented material.',
  ].join('\n');
}

function buildSummarySectionPrompt(input: {
  section: SummarySectionDescriptor;
  pages: Array<{ pageNumber: number; text: string }>;
  sectionFormulas: string[];
  includeFormulas: boolean;
}): string {
  const pageBlocks = input.pages
    .filter((p) => input.section.pageNumbers.includes(p.pageNumber) && p.text.trim().length > 0)
    .map((p) => `[PAGE ${p.pageNumber}]\n${p.text.trim()}`)
    .join('\n\n---\n\n');

  const formulaHint =
    input.includeFormulas && input.sectionFormulas.length > 0
      ? `\nDETECTED EQUATIONS IN THIS SECTION (preserve each important expression intact in "formulas" with original symbols, subscripts/superscripts, signs, and exponents; never invent equations):\n${input.sectionFormulas.join('\n')}\n`
      : '';

  return [
    `Summarise Section ${input.section.index}: "${input.section.title}" (Pages ${input.section.startPage}–${input.section.endPage}).`,
    'Return strictly valid JSON matching the schema.',
    formulaHint,
    'SOURCE PAGES:',
    pageBlocks,
  ]
    .filter(Boolean)
    .join('\n\n');
}

function buildSummaryConsolidationPrompt(input: {
  documentTitle: string;
  courseCode: string;
  courseName: string;
  format: SummaryFormat;
  length: SummaryLength;
  includeRevisionPoints: boolean;
  sections: SummarySectionOutput[];
}): string {
  const compactSections = input.sections.map((sec) => ({
    heading: sec.originalHeading,
    pageNumbers: sec.pageNumbers,
    status: sec.processingStatus,
    overview: sec.sectionOverview,
    keyPoints: sec.keyPoints,
    importantExplanations: sec.importantExplanations.slice(0, 5),
    formulas: sec.formulas.map((f) => `${f.name}: ${f.expression}`),
  }));

  return [
    `Consolidate the validated section summaries below into a unified ${formatSummaryFormatLabel(input.format)} (${input.length} length) for "${input.documentTitle}" (${input.courseCode} — ${input.courseName}).`,
    'Eliminate repetition across sections, synthesize relationships between concepts across sections, preserve original academic meaning, and list major conclusions.',
    input.includeRevisionPoints
      ? 'Populate revisionPoints with high-yield exam revision takeaways grounded strictly in the section summaries.'
      : 'Return an empty array for revisionPoints.',
    'VALIDATED SECTION SUMMARIES:',
    JSON.stringify(compactSections, null, 2),
  ].join('\n\n');
}

export async function summarizePdfWithGemini(
  rawBody: unknown,
  options: SummarizePdfOptions = {},
): Promise<SummaryGenerationResponse> {
  const startedAt = Date.now();
  const limits = options.limits ?? getActiveUsageLimits();
  const spendingPolicy = options.spendingPolicy ?? getGlobalSpendingPolicy();
  const ledger = options.usageLedger ?? sessionUsageLedger;
  const usageRepository = options.usageRepository;
  const now = options.nowProvider?.();
  const model = options.model?.trim() || getConfiguredGeminiModel();
  const timeoutMs = options.timeoutMs ?? 25_000;
  const overallTimeoutMs = options.overallTimeoutMs;
  const deadlineMs =
    overallTimeoutMs !== undefined
      ? startedAt + Math.max(50, overallTimeoutMs)
      : options.timeoutMs === undefined
        ? startedAt + 55_000
        : undefined;
  const requestedConcurrency = Math.max(1, Math.min(5, Math.floor(options.sectionConcurrency ?? 1)));
  const interCallDelayMs =
    options.interCallDelayMs ?? (options.invoker || requestedConcurrency > 1 ? 0 : 250);
  const lockSet = options.inFlightLocks ?? activeSummaryLocks;
  const requestId = crypto.randomUUID();
  const idempotencyKey = options.idempotencyKey ?? requestId;

  const emitProgress = (event: Omit<SummaryPipelineProgressEvent, 'elapsedMs'>) => {
    try {
      options.onProgress?.({
        ...event,
        elapsedMs: Math.max(1, Date.now() - startedAt),
      });
    } catch {
      // Progress listener failures must never abort generation
    }
  };

  // 1. Validate payload & extracted pages (authoritative server userId overrides any client-supplied userId)
  const validation = validateSummaryGenerationRequest(
    applyVerifiedUserId(rawBody, options.verifiedUserId),
  );
  if (!validation.valid || !validation.normalized) {
    throw new GeminiServiceError(
      'VALIDATION_ERROR',
      validation.error ?? 'Invalid smart summary request payload.',
      validation.httpStatus ?? 400,
    );
  }
  const payload = validation.normalized;

  // 2. Duplicate in-flight lock
  const lockKey = `${payload.userId}:${payload.documentId}:${payload.config.format}:${payload.config.targetSectionId}`;
  if (lockSet.has(lockKey)) {
    throw new GeminiServiceError(
      'DUPLICATE_REQUEST',
      'A smart summary is already being generated for this document and format. Please wait for it to finish.',
      409,
    );
  }
  lockSet.add(lockKey);

  try {
    // STAGE 1: Document Analysis (before reserving quota so invalid section selection doesn't touch quota)
    const analysis = analyzeDocumentStructureForSummary({
      pages: payload.pages,
      config: payload.config,
      limits,
      maxCharsPerSection: options.maxChunkChars,
    });
    if (!analysis.valid || !analysis.plan) {
      throw new GeminiServiceError(
        'VALIDATION_ERROR',
        analysis.error ?? 'Unable to analyze document sections.',
        400,
      );
    }
    const plan = analysis.plan;
    const totalDocChars = plan.sectionsToProcess.reduce(
      (sum, sec) => sum + sec.characterCount,
      0,
    );

    emitProgress({
      stage: 'document_analysis',
      stepNumber: 1,
      message: `Analyzed ${plan.detectedSections.length} section${plan.detectedSections.length === 1 ? '' : 's'} (${plan.sectionsToProcess.length} queued).`,
      sectionsCompleted: 0,
      totalSections: plan.sectionsToProcess.length,
    });

    // 3. Read persisted usage if Firestore-backed and enforce global spending ceiling BEFORE reserving quota
    const existingRecord = usageRepository
      ? await usageRepository.getMonthlyUsage(payload.userId, now)
      : null;
    const projectedCostUsd = estimateProjectedSummaryCostUsd(
      totalDocChars,
      plan.sectionsToProcess.length,
      payload.config.format,
      payload.config.length,
      model,
    );
    const currentObservedSpend = Math.max(
      ledger.getCurrentMonthSpendUsd(now),
      existingRecord?.spendUsd ?? 0,
    );
    const spendingCheck = checkGlobalSpendingCeiling(
      currentObservedSpend,
      projectedCostUsd,
      spendingPolicy,
    );
    if (!spendingCheck.allowed) {
      throw new GeminiServiceError(
        'SPENDING_CEILING_REACHED',
        spendingCheck.reason ?? 'Global monthly spending ceiling reached.',
        429,
      );
    }

    // 4. Prepare invokers BEFORE reserving quota so missing API key fails cleanly
    const invokeSection =
      options.invoker ?? createDefaultGeminiInvoker(SUMMARY_SECTION_RESPONSE_SCHEMA);
    const invokeConsolidation =
      options.consolidationInvoker ??
      options.invoker ??
      createDefaultGeminiInvoker(SUMMARY_CONSOLIDATION_RESPONSE_SCHEMA);

    // 5. Atomically reserve monthly smart summary quota slot (released on any failure)
    const quotaSlot = await reserveQuotaSlot({
      kind: 'summary',
      userId: payload.userId,
      maxMonthlyLimit: limits.maxMonthlySummaries,
      ledger,
      usageRepository,
      idempotencyKey,
      now,
    });

    let primaryError: unknown = null;
    try {
      const pageTextByNumber = new Map<number, string>();
      const extractablePageSet = new Set<number>();
      for (const p of payload.pages) {
        pageTextByNumber.set(p.pageNumber, p.text);
        if (p.hasExtractableText && p.text.trim().length > 0) {
          extractablePageSet.add(p.pageNumber);
        }
      }

      const sectionSystemInstruction = buildSummarySectionSystemInstruction({
        documentTitle: payload.documentTitle,
        courseCode: payload.courseCode,
        courseName: payload.courseName,
        format: payload.config.format,
        length: payload.config.length,
        includeDefinitions: payload.config.includeDefinitions,
        includeFormulas: payload.config.includeFormulas,
        includeExamples: payload.config.includeExamples,
        includeRevisionPoints: payload.config.includeRevisionPoints,
      });

      const maxOutputTokens = calculateSummaryMaxOutputTokens(
        payload.config.length,
        limits.maxSummaryOutputTokens,
      );

      // STAGE 2: Bounded-Concurrency Section Summarisation with retry/backoff & deadline budget
      const totalSections = plan.sectionsToProcess.length;
      const orderedSectionOutputs: SummarySectionOutput[] = new Array(totalSections);
      const sectionWarnings: string[][] = Array.from({ length: totalSections }, () => []);
      let totalInputTokens = 0;
      let totalOutputTokens = 0;
      let successfulSectionsCount = 0;
      let completedSectionsCount = 0;
      let firstFatalError: GeminiServiceError | null = null;

      emitProgress({
        stage: 'section_summarisation',
        stepNumber: 2,
        message: `Summarising 0 of ${totalSections} section${totalSections === 1 ? '' : 's'}...`,
        sectionsCompleted: 0,
        totalSections,
      });

      const buildFailedSectionOutput = (
        section: SummarySectionDescriptor,
        statusNote: string,
      ): SummarySectionOutput => ({
        sectionId: section.sectionId,
        index: section.index,
        originalHeading: section.title,
        sourceDocumentName: payload.documentTitle,
        pageNumbers: section.pageNumbers,
        processingStatus: 'failed',
        statusNote,
        sectionOverview: '',
        importantExplanations: [],
        explanatoryWordingNotes: [],
        keyPoints: [],
        definitions: [],
        formulas: [],
        processes: [],
        comparisons: [],
        examples: [],
        sourceEvidenceExcerpts: [],
        evidenceVerifiedAgainstPages: false,
      });

      let nextSectionIndex = 0;
      const workerCount = Math.min(requestedConcurrency, totalSections);

      const runWorker = async () => {
        while (true) {
          const idx = nextSectionIndex;
          nextSectionIndex += 1;
          if (idx >= totalSections) break;

          const section = plan.sectionsToProcess[idx];

          if (
            firstFatalError &&
            (firstFatalError.code === 'RATE_LIMITED' || firstFatalError.code === 'TIMEOUT')
          ) {
            const abortReason = `Skipped remaining section "${section.title}" after earlier ${firstFatalError.code === 'RATE_LIMITED' ? 'rate-limit' : 'timeout'}: ${firstFatalError.message}`;
            sectionWarnings[idx].push(abortReason);
            orderedSectionOutputs[idx] = buildFailedSectionOutput(section, abortReason);
            completedSectionsCount += 1;
            emitProgress({
              stage: 'section_summarisation',
              stepNumber: 2,
              message: `Processed ${completedSectionsCount} of ${totalSections} section${totalSections === 1 ? '' : 's'}...`,
              sectionsCompleted: completedSectionsCount,
              totalSections,
            });
            continue;
          }

          if (deadlineMs !== undefined && Date.now() >= deadlineMs - 50) {
            const timeoutErr = new GeminiServiceError(
              'TIMEOUT',
              `Summary generation exceeded the ${Math.max(1, Math.round((overallTimeoutMs ?? 55_000) / 1000))}s request deadline while queueing "${section.title}". Try summarising a specific chapter or retrying shortly.`,
              504,
            );
            if (!firstFatalError) firstFatalError = timeoutErr;
            sectionWarnings[idx].push(`Section "${section.title}" timed out: ${timeoutErr.message}`);
            orderedSectionOutputs[idx] = buildFailedSectionOutput(section, timeoutErr.message);
            completedSectionsCount += 1;
            emitProgress({
              stage: 'section_summarisation',
              stepNumber: 2,
              message: `Processed ${completedSectionsCount} of ${totalSections} section${totalSections === 1 ? '' : 's'}...`,
              sectionsCompleted: completedSectionsCount,
              totalSections,
            });
            continue;
          }

          if (
            idx > 0 &&
            interCallDelayMs > 0 &&
            (deadlineMs === undefined || deadlineMs - Date.now() > interCallDelayMs + 4_000)
          ) {
            await new Promise((resolve) => setTimeout(resolve, interCallDelayMs));
          }

          const contents = buildSummarySectionPrompt({
            section,
            pages: payload.pages,
            sectionFormulas: payload.config.includeFormulas
              ? (plan.sectionFormulaCandidates[section.sectionId] ?? [])
              : [],
            includeFormulas: payload.config.includeFormulas,
          });

          let rawOutput: GeminiChunkCallOutput;
          try {
            const retried = await executeWithGeminiRetry(
              ({ signal }) =>
                invokeSection({
                  model,
                  systemInstruction: sectionSystemInstruction,
                  contents,
                  maxOutputTokens,
                  signal,
                }),
              {
                maxRetries: options.maxRetries,
                baseDelayMs: options.retryBaseDelayMs,
                maxDelayMs: options.retryMaxDelayMs,
                timeoutMs,
                deadlineMs,
                requestId,
                operation: 'summary_section',
                model,
                userId: payload.userId,
                onDiagnostic: options.onDiagnostic,
              },
            );
            rawOutput = retried.result;
          } catch (err) {
            const classified = classifyUpstreamGeminiError(err);
            if (!firstFatalError) firstFatalError = classified;
            sectionWarnings[idx].push(`Section "${section.title}" failed: ${classified.message}`);
            orderedSectionOutputs[idx] = buildFailedSectionOutput(section, classified.message);
            completedSectionsCount += 1;
            emitProgress({
              stage: 'section_summarisation',
              stepNumber: 2,
              message: `Processed ${completedSectionsCount} of ${totalSections} section${totalSections === 1 ? '' : 's'}...`,
              sectionsCompleted: completedSectionsCount,
              totalSections,
            });
            continue;
          }

          totalInputTokens +=
            rawOutput.inputTokens ?? estimateTokenCount(`${sectionSystemInstruction}\n${contents}`);
          totalOutputTokens += rawOutput.outputTokens ?? estimateTokenCount(rawOutput.text);

          try {
            const validated = validateAndNormalizeSectionSummaryPayload({
              rawText: rawOutput.text,
              section,
              documentTitle: payload.documentTitle,
              pageTextByNumber,
              config: payload.config,
            });
            orderedSectionOutputs[idx] = validated.sectionOutput;
            sectionWarnings[idx].push(...validated.warnings);
            successfulSectionsCount += 1;
          } catch (parseErr) {
            const msg =
              parseErr instanceof Error
                ? parseErr.message
                : `Malformed summary output for section "${section.title}".`;
            if (!firstFatalError) {
              firstFatalError = new GeminiServiceError('INVALID_RESPONSE', msg, 502);
            }
            sectionWarnings[idx].push(msg);
            orderedSectionOutputs[idx] = buildFailedSectionOutput(section, msg);
          }

          completedSectionsCount += 1;
          emitProgress({
            stage: 'section_summarisation',
            stepNumber: 2,
            message: `Processed ${completedSectionsCount} of ${totalSections} section${totalSections === 1 ? '' : 's'}...`,
            sectionsCompleted: completedSectionsCount,
            totalSections,
          });
        }
      };

      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

      const sectionOutputs: SummarySectionOutput[] = [...orderedSectionOutputs];
      const warnings = new Set<string>();
      for (const list of sectionWarnings) {
        for (const w of list) warnings.add(w);
      }

      if (successfulSectionsCount === 0) {
        throw (
          firstFatalError ??
          new GeminiServiceError(
            'INVALID_RESPONSE',
            'No valid section summaries could be generated from the extracted document.',
            502,
          )
        );
      }

      // Append omitted sections explicitly so nothing is silently truncated
      for (const omitted of plan.omittedSections) {
        sectionOutputs.push({
          sectionId: omitted.sectionId,
          index: omitted.index,
          originalHeading: omitted.title,
          sourceDocumentName: payload.documentTitle,
          pageNumbers: omitted.pageNumbers,
          processingStatus: 'omitted',
          statusNote:
            plan.omissionReason ??
            `Omitted due to max section limit (${limits.maxSummarySections}).`,
          sectionOverview: '',
          importantExplanations: [],
          explanatoryWordingNotes: [],
          keyPoints: [],
          definitions: [],
          formulas: [],
          processes: [],
          comparisons: [],
          examples: [],
          sourceEvidenceExcerpts: [],
          evidenceVerifiedAgainstPages: false,
        });
      }

      // STAGE 3: Summary Consolidation (skip redundant 2nd call for single-section runs; bounded retry before deterministic fallback)
      const completedSections = sectionOutputs.filter(
        (s) => s.processingStatus === 'completed' || s.processingStatus === 'insufficient_content',
      );

      emitProgress({
        stage: 'consolidation',
        stepNumber: 3,
        message:
          completedSections.length <= 1
            ? 'Finalizing validated single-section study summary...'
            : 'Consolidating cross-section concepts and eliminating repetition...',
        sectionsCompleted: totalSections,
        totalSections,
      });

      let consolidation: SummaryConsolidationOutput;
      const remainingForConsolidationMs =
        deadlineMs !== undefined ? deadlineMs - Date.now() : Infinity;

      if (deadlineMs !== undefined && remainingForConsolidationMs < 2_500) {
        warnings.add(
          'Consolidation pass used deterministic synthesis to stay within the request timeout budget. All validated section summaries were preserved.',
        );
        consolidation = buildDeterministicFallbackConsolidation(
          completedSections,
          payload.documentTitle,
          payload.config,
        );
      } else if (completedSections.length <= 1) {
        consolidation = buildDeterministicFallbackConsolidation(
          completedSections,
          payload.documentTitle,
          payload.config,
        );
      } else {
        const consolidationSystem = [
          'You are ExamForge Academic Editor synthesizing validated section summaries into a cohesive study summary.',
          'Never add new external facts, invented page numbers, or altered equations. Return strictly valid JSON.',
        ].join('\n');
        const consolidationContents = buildSummaryConsolidationPrompt({
          documentTitle: payload.documentTitle,
          courseCode: payload.courseCode,
          courseName: payload.courseName,
          format: payload.config.format,
          length: payload.config.length,
          includeRevisionPoints: payload.config.includeRevisionPoints,
          sections: completedSections,
        });

        try {
          const retriedConsolidation = await executeWithGeminiRetry(
            ({ signal }) =>
              invokeConsolidation({
                model,
                systemInstruction: consolidationSystem,
                contents: consolidationContents,
                maxOutputTokens,
                signal,
              }),
            {
              maxRetries: Math.min(1, options.maxRetries ?? 1),
              baseDelayMs: options.retryBaseDelayMs,
              maxDelayMs: options.retryMaxDelayMs,
              timeoutMs,
              deadlineMs,
              requestId,
              operation: 'summary_consolidation',
              model,
              userId: payload.userId,
              onDiagnostic: options.onDiagnostic,
            },
          );
          const consolidationOut = retriedConsolidation.result;
          totalInputTokens +=
            consolidationOut.inputTokens ??
            estimateTokenCount(`${consolidationSystem}\n${consolidationContents}`);
          totalOutputTokens +=
            consolidationOut.outputTokens ?? estimateTokenCount(consolidationOut.text);

          consolidation = validateAndNormalizeConsolidationPayload({
            rawText: consolidationOut.text,
            sections: completedSections,
            documentTitle: payload.documentTitle,
            config: payload.config,
          });
        } catch (consolidationErr) {
          const msg =
            consolidationErr instanceof Error
              ? consolidationErr.message
              : 'Consolidation pass could not be completed.';
          warnings.add(
            `Consolidation pass fell back to deterministic synthesis (${msg}). All validated section summaries were preserved.`,
          );
          consolidation = buildDeterministicFallbackConsolidation(
            completedSections,
            payload.documentTitle,
            payload.config,
          );
        }
      }

      emitProgress({
        stage: 'final_validation',
        stepNumber: 4,
        message: 'Auditing formula preservation and source page citations...',
        sectionsCompleted: totalSections,
        totalSections,
      });

      const durationMs = Math.max(1, Date.now() - startedAt);
      const metadata: SummaryGenerationMetadata = {
        model,
        format: payload.config.format,
        length: payload.config.length,
        targetSectionId: payload.config.targetSectionId,
        stagesCompleted: [
          'document_analysis',
          'section_summarisation',
          'consolidation',
          'final_validation',
        ],
        sectionsDetected: plan.detectedSections.length,
        sectionsProcessed: successfulSectionsCount,
        sectionsOmitted: plan.omittedSections.length,
        omittedSectionTitles: plan.omittedSections.map((s) => s.title),
        omissionReason: plan.omissionReason,
        formulaPreservation: {
          sourceFormulasDetected: plan.sourceFormulaCandidates.length,
          preservedCount: 0,
          missingExpressions: [],
          warnings: [],
        },
        warnings: Array.from(warnings),
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        estimatedCostUsd: estimateGeminiCostUsd(model, totalInputTokens, totalOutputTokens),
        durationMs,
      };

      const draftSummary: SummaryRecord = {
        id: `sum-${requestId.slice(0, 8)}`,
        ownerId: payload.userId,
        title: `${payload.courseCode} ${formatSummaryFormatLabel(payload.config.format)} — ${payload.documentTitle}`,
        documentId: payload.documentId,
        sourceDocumentName: payload.documentTitle,
        sourceFileName: payload.sourceFileName,
        courseCode: payload.courseCode,
        courseName: payload.courseName,
        format: payload.config.format,
        length: payload.config.length,
        createdAt: new Date().toISOString(),
        isDemonstrationData: false,
        persistenceStatus: 'session_only',
        overallStatus:
          successfulSectionsCount < plan.sectionsToProcess.length || plan.omittedSections.length > 0
            ? 'partial'
            : 'completed',
        consolidation,
        sections: sectionOutputs,
        metadata,
      };

      // STAGE 4: Final Validation
      const finalizedSummary = validateAndFinalizeSummary({
        summary: draftSummary,
        plan,
        extractablePageSet,
        includeFormulas: payload.config.includeFormulas,
      });

      // Commit reservation ONLY after Stage 4 final validation succeeds
      const committedRecord = await quotaSlot.commit({
        requestId,
        model,
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
      });

      emitProgress({
        stage: 'completed',
        stepNumber: 5,
        message: 'Smart summary validated and ready.',
        sectionsCompleted: totalSections,
        totalSections,
      });

      const sessionSummariesUsed = committedRecord
        ? committedRecord.summariesUsed
        : ledger.getUserSummaryCount(payload.userId, now);
      const sessionSpendUsd = committedRecord
        ? committedRecord.spendUsd
        : ledger.getCurrentMonthSpendUsd(now);

      return {
        summary: finalizedSummary,
        metadata: finalizedSummary.metadata,
        usage: {
          sessionSummariesUsed,
          maxMonthlySummaries: limits.maxMonthlySummaries,
          remainingMonthlySummaries: Math.max(
            0,
            limits.maxMonthlySummaries - sessionSummariesUsed,
          ),
          sessionSpendUsd,
          globalMonthlyCeilingUsd: spendingPolicy.monthlyCeilingUsd,
          usageTrackingConnected: Boolean(usageRepository),
        },
      };
    } catch (err) {
      primaryError = err;
      throw err;
    } finally {
      try {
        await quotaSlot.release();
      } catch (releaseErr) {
        if (!primaryError) {
          throw releaseErr;
        }
        console.warn('[ExamForge] Failed to release quota slot after summary generation error.');
      }
    }
  } finally {
    lockSet.delete(lockKey);
  }
}
