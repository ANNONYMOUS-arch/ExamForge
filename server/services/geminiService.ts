import { GoogleGenAI, Type } from '@google/genai';
import crypto from 'node:crypto';
import type {
  ExamGenerationMetadata,
  ExamGenerationRequestPayload,
  ObjectiveQuestion,
  ProcessedSectionSummary,
  QuestionSet,
  QuestionVerificationRecord,
  TheoryGenerationMetadata,
  TheoryGenerationRequestPayload,
  TheoryQuestion,
  VerificationQuestionResult,
  VerificationRequestPayload,
  VerificationResponse,
} from '../../src/types/domain';
import {
  getActiveUsageLimits,
  getGlobalSpendingPolicy,
  type ServerSpendingPolicy,
  type ServerUsageLimits,
} from '../config/usageLimits';
import {
  calculateMaxOutputTokens,
  calculateTheoryMaxOutputTokens,
  calculateVerificationMaxOutputTokens,
  estimateGeminiCostUsd,
  estimateProjectedRequestCostUsd,
  estimateProjectedTheoryRequestCostUsd,
  estimateProjectedVerificationCostUsd,
  estimateTokenCount,
  SessionUsageLedger,
  sessionUsageLedger,
} from './costTracker';
import {
  allocateQuestionTargets,
  deduplicateObjectiveQuestions,
  planGenerationChunks,
  validateAndNormalizeModelPayload,
  validateObjGenerationRequest,
  type PlannedGenerationChunk,
} from './examValidation';
import {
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

export const DEFAULT_EXAM_GENERATION_MODEL = 'gemini-4-hydrogen';

export function getConfiguredGeminiModel(): string {
  const configured = process.env.EXAMFORGE_GEMINI_MODEL?.trim();
  return configured && configured.length > 0 ? configured : DEFAULT_EXAM_GENERATION_MODEL;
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

export const THEORY_GENERATION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    topics: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    insufficientContentWarning: { type: Type.STRING },
    questions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          questionType: { type: Type.STRING },
          prompt: { type: Type.STRING },
          difficulty: { type: Type.STRING },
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
          supportStatus: { type: Type.STRING },
          groundingWarning: { type: Type.STRING },
        },
        required: [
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
        ],
      },
    },
  },
  required: ['topics', 'questions'],
};

export interface GeminiChunkCallParams {
  model: string;
  systemInstruction: string;
  contents: string;
  maxOutputTokens: number;
}

export interface GeminiChunkCallOutput {
  text: string;
  inputTokens?: number;
  outputTokens?: number;
}

export type GeminiChunkInvoker = (
  params: GeminiChunkCallParams,
) => Promise<GeminiChunkCallOutput>;

export interface GenerateObjExamOptions {
  model?: string;
  timeoutMs?: number;
  maxChunkChars?: number;
  limits?: ServerUsageLimits;
  spendingPolicy?: ServerSpendingPolicy;
  usageLedger?: SessionUsageLedger;
  invoker?: GeminiChunkInvoker;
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

function createDefaultGeminiInvoker(responseSchema: unknown = OBJ_GENERATION_RESPONSE_SCHEMA): GeminiChunkInvoker {
  const client = createGeminiClient();
  return async ({ model, systemInstruction, contents, maxOutputTokens }) => {
    const response = await client.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema,
        maxOutputTokens,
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

async function runWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new GeminiServiceError(
          'TIMEOUT',
          `Gemini exam generation timed out after ${Math.round(timeoutMs / 1000)}s. Try selecting a shorter document or fewer questions.`,
          504,
        ),
      );
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function classifyUpstreamGeminiError(error: unknown): GeminiServiceError {
  if (error instanceof GeminiServiceError) return error;

  const message =
    error instanceof Error ? error.message : 'Unexpected Gemini API communication error.';
  const lower = message.toLowerCase();

  if (lower.includes('429') || lower.includes('rate limit') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return new GeminiServiceError(
      'RATE_LIMITED',
      'Gemini API rate limit or quota reached. Please wait briefly and try again.',
      429,
    );
  }

  if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('aborted')) {
    return new GeminiServiceError(
      'TIMEOUT',
      'The Gemini request timed out before completing. Please retry.',
      504,
    );
  }

  if (lower.includes('api key') || lower.includes('401') || lower.includes('403') || lower.includes('permission')) {
    return new GeminiServiceError(
      'API_ERROR',
      'Server Gemini API credentials were rejected. Verify GEMINI_API_KEY configuration.',
      502,
    );
  }

  return new GeminiServiceError(
    'API_ERROR',
    `Gemini generation request failed: ${message}`,
    502,
  );
}

export async function generateObjQuestionsWithGemini(
  rawBody: unknown,
  options: GenerateObjExamOptions = {},
): Promise<GenerateObjExamResult> {
  const startedAt = Date.now();
  const limits = options.limits ?? getActiveUsageLimits();
  const spendingPolicy = options.spendingPolicy ?? getGlobalSpendingPolicy();
  const ledger = options.usageLedger ?? sessionUsageLedger;
  const model = options.model?.trim() || getConfiguredGeminiModel();
  const timeoutMs = options.timeoutMs ?? 35_000;

  // 1. Validate request payload
  const validation = validateObjGenerationRequest(rawBody, limits);
  if (!validation.valid || !validation.normalized) {
    throw new GeminiServiceError(
      'VALIDATION_ERROR',
      validation.error ?? 'Invalid exam generation request.',
      400,
    );
  }
  const payload = validation.normalized;

  // 2. Enforce monthly generation quota per student
  const monthlyCheck = ledger.checkUserMonthlyGenerationQuota(
    payload.userId,
    limits.maxMonthlyGenerations,
  );
  if (!monthlyCheck.allowed) {
    throw new GeminiServiceError(
      'QUOTA_EXCEEDED',
      monthlyCheck.reason ?? 'Monthly generation quota reached.',
      429,
    );
  }

  // 3. Plan bounded document chunks using existing Phase 2 pages / sectionPlan
  const chunks = planGenerationChunks(
    payload.pages,
    payload.sectionPlan,
    options.maxChunkChars,
  );
  const totalDocChars = chunks.reduce((sum, c) => sum + c.characterCount, 0);

  // 4. Enforce global spending ceiling BEFORE calling Gemini
  const projectedCostUsd = estimateProjectedRequestCostUsd(
    totalDocChars,
    payload.config.questionCount,
    model,
  );
  const spendingCheck = ledger.checkSpendingBeforeRequest(projectedCostUsd, spendingPolicy);
  if (!spendingCheck.allowed) {
    throw new GeminiServiceError(
      'SPENDING_CEILING_REACHED',
      spendingCheck.reason ?? 'Global monthly spending ceiling reached.',
      429,
    );
  }

  // 5. Prepare invoker (checks GEMINI_API_KEY when using real GoogleGenAI)
  const invokeChunk = options.invoker ?? createDefaultGeminiInvoker();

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

    // Request a slight +1 buffer when total count <= 10 so strict validation/dedup still meets target cleanly,
    // while keeping total capped strictly.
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
      chunkOutput = await runWithTimeout(
        invokeChunk({
          model,
          systemInstruction,
          contents,
          maxOutputTokens,
        }),
        timeoutMs,
      );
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

  // 6. Deduplicate across chunks and trim to requested count
  const dedupResult = deduplicateObjectiveQuestions(collectedQuestions);
  const finalQuestions = dedupResult.unique.slice(0, payload.config.questionCount);

  if (finalQuestions.length === 0) {
    throw new GeminiServiceError(
      'INVALID_RESPONSE',
      'No valid, page-grounded objective questions could be verified from the model output. Please retry or check that your PDF contains clear explanatory text.',
      502,
    );
  }

  // 7. Record consumption in session ledger
  const requestId = crypto.randomUUID();
  const consumptionRecord = ledger.recordGenerationSuccess({
    requestId,
    userId: payload.userId,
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

  const sessionGenerationsUsed = ledger.getUserGenerationCount(payload.userId);
  void consumptionRecord;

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
      sessionSpendUsd: ledger.getCurrentMonthSpendUsd(),
      globalMonthlyCeilingUsd: spendingPolicy.monthlyCeilingUsd,
      usageTrackingConnected: false,
    },
  };
}

function formatTheoryTypeLabelForPrompt(format: TheoryGenerationRequestPayload['config']['format']): string {
  switch (format) {
    case 'short_answer':
      return 'Short-Answer ONLY (questionType: "short_answer")';
    case 'structured':
      return 'Structured Theory ONLY (questionType: "structured" with subsections (a), (b), (c))';
    case 'essay':
      return 'Extended Essay ONLY (questionType: "essay" with organized headings in modelAnswer)';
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
    'CRITICAL GROUNDING RULES:',
    '1. Generate ONLY university-level theory questions strictly grounded in the provided document pages.',
    '2. NEVER invent facts, citations, legal cases, equations, or general knowledge absent from the text.',
    '3. Every question MUST cite exact integer page numbers in sourcePageNumbers from the [PAGE N] markers provided, plus a concise sourceExcerpt.',
    '4. Requested format: ' + formatTheoryTypeLabelForPrompt(config.format) + '.',
    '   - For "short_answer": concise analytical prompt, clear modelAnswer, >= 2 keyPoints, and markingGuide summing to marks.',
    '   - For "structured": multi-part question with >= 2 subsections (labels "a", "b", "c", etc.). Each subsection MUST have its own prompt, positive integer marks, modelAnswer, and keyPoints. Total question marks MUST equal the exact sum of subsection marks, and markingGuide marks MUST also sum to total marks.',
    '   - For "essay": extended explanation prompt, comprehensive modelAnswer organized with clear section headings (e.g. "## Introduction", "## Core Mechanism", "## Conclusion"), >= 3 keyPoints, and detailed markingGuide summing to marks.',
    `5. Requested target difficulty: ${config.difficulty}. ${marksGuidance}`,
    `6. ${topicGuidance}`,
    '7. Set supportStatus to "fully_supported" when fully backed by the excerpt, or "needs_review" with a clear groundingWarning if the excerpt gives only partial depth for the question.',
    '8. If the source material lacks enough detail to support the requested count, return fewer (or 0) questions and explain why in insufficientContentWarning instead of inventing unsupported content.',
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
      ? `Provide a balanced variety across "short_answer", "structured", and "essay" questionType values (avoid repeating only one format).`
      : `Every question MUST have questionType "${format}".`;

  const topicNote = topicFocus ? `Target topic focus: "${topicFocus}".` : '';

  return [
    `Generate up to ${targetCount} distinct university theory question${targetCount === 1 ? '' : 's'} from Document Section ${chunk.chunkIndex + 1} (Pages ${chunk.startPage}–${chunk.endPage}).`,
    formatDistributionNote,
    topicNote,
    'Return strictly valid JSON matching the schema.',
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
  const model = options.model?.trim() || getConfiguredGeminiModel();
  const timeoutMs = options.timeoutMs ?? 45_000;

  // 1. Validate request payload
  const validation = validateTheoryGenerationRequest(rawBody, limits);
  if (!validation.valid || !validation.normalized) {
    throw new GeminiServiceError(
      'VALIDATION_ERROR',
      validation.error ?? 'Invalid theory generation request.',
      400,
    );
  }
  const payload = validation.normalized;

  // 2. Enforce monthly generation quota per student
  const monthlyCheck = ledger.checkUserMonthlyGenerationQuota(
    payload.userId,
    limits.maxMonthlyGenerations,
  );
  if (!monthlyCheck.allowed) {
    throw new GeminiServiceError(
      'QUOTA_EXCEEDED',
      monthlyCheck.reason ?? 'Monthly generation quota reached.',
      429,
    );
  }

  // 3. Plan bounded document chunks using existing Phase 2 pages / sectionPlan
  const chunks = planGenerationChunks(
    payload.pages,
    payload.sectionPlan,
    options.maxChunkChars,
  );
  const totalDocChars = chunks.reduce((sum, c) => sum + c.characterCount, 0);

  // 4. Enforce global spending ceiling BEFORE calling Gemini
  const projectedCostUsd = estimateProjectedTheoryRequestCostUsd(
    totalDocChars,
    payload.config.questionCount,
    payload.config.format,
    model,
  );
  const spendingCheck = ledger.checkSpendingBeforeRequest(projectedCostUsd, spendingPolicy);
  if (!spendingCheck.allowed) {
    throw new GeminiServiceError(
      'SPENDING_CEILING_REACHED',
      spendingCheck.reason ?? 'Global monthly spending ceiling reached.',
      429,
    );
  }

  // 5. Prepare invoker
  const invokeChunk =
    options.invoker ?? createDefaultGeminiInvoker(THEORY_GENERATION_RESPONSE_SCHEMA);

  const pageTextByNumber = new Map<number, string>();
  for (const page of payload.pages) {
    pageTextByNumber.set(page.pageNumber, page.text);
  }

  const targetsByChunk = allocateQuestionTargets(chunks, payload.config.questionCount);
  const systemInstruction = buildTheorySystemInstruction(payload);

  const collectedQuestions: TheoryQuestion[] = [];
  const allTopics = new Set<string>();
  const collectedWarnings = new Set<string>();
  const sectionsProcessed: ProcessedSectionSummary[] = [];

  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalRejectedCount = 0;
  let chunksProcessedCount = 0;

  // Keep per-call batch size bounded (<= 3 theory questions per Gemini call) so long essays/structured answers fit safely inside 8192 output tokens.
  const MAX_THEORY_PER_CALL = 3;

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
      const batchTarget = Math.min(MAX_THEORY_PER_CALL, remainingForChunk);
      remainingForChunk -= batchTarget;

      const contents = buildTheoryChunkPrompt({
        chunk,
        targetCount: batchTarget,
        format: payload.config.format,
        previouslyCoveredPrompts: collectedQuestions.map((q) => q.prompt),
        topicFocus: payload.config.topicFocus,
      });
      const maxOutputTokens = calculateTheoryMaxOutputTokens(batchTarget, payload.config.format);

      let chunkOutput: GeminiChunkCallOutput;
      try {
        chunkOutput = await runWithTimeout(
          invokeChunk({
            model,
            systemInstruction,
            contents,
            maxOutputTokens,
          }),
          timeoutMs,
        );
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

  // 6. Deduplicate across chunks and trim to requested count
  const dedupResult = deduplicateTheoryQuestions(collectedQuestions);
  const finalQuestions = dedupResult.unique.slice(0, payload.config.questionCount);

  if (finalQuestions.length === 0) {
    const insufficientList = Array.from(collectedWarnings);
    if (insufficientList.length > 0 && totalRejectedCount === 0) {
      throw new GeminiServiceError(
        'INSUFFICIENT_SOURCE_CONTENT',
        insufficientList.join(' '),
        422,
      );
    }
    throw new GeminiServiceError(
      'INVALID_RESPONSE',
      insufficientList.length > 0
        ? insufficientList.join(' ')
        : 'No valid, page-grounded theory questions could be verified from the model output. Please retry or check that your PDF contains sufficient explanatory text.',
      502,
    );
  }

  const needsReviewCount = finalQuestions.filter((q) => q.supportStatus === 'needs_review').length;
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

  // 7. Record consumption in session ledger
  const requestId = crypto.randomUUID();
  const consumptionRecord = ledger.recordGenerationSuccess({
    requestId,
    userId: payload.userId,
    model,
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
  });
  void consumptionRecord;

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

  const sessionGenerationsUsed = ledger.getUserGenerationCount(payload.userId);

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
      sessionSpendUsd: ledger.getCurrentMonthSpendUsd(),
      globalMonthlyCeilingUsd: spendingPolicy.monthlyCeilingUsd,
      usageTrackingConnected: false,
    },
  };
}

export const VERIFICATION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    results: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          questionId: { type: Type.STRING },
          status: { type: Type.STRING },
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
        required: [
          'questionId',
          'status',
          'summary',
          'warnings',
          'evidencePageNumbers',
          'evidenceExcerpt',
        ],
      },
    },
  },
  required: ['results'],
};

const activeVerificationLocks = new Set<string>();

export interface VerifyQuestionsOptions extends GenerateObjExamOptions {
  inFlightLocks?: Set<string>;
}

function buildVerificationSystemInstruction(payload: VerificationRequestPayload): string {
  return [
    'You are ExamForge Source Auditor, an academic quality-assurance reviewer verifying university exam questions strictly against extracted PDF source pages.',
    `Document: "${payload.documentTitle}".`,
    'STRICT VERIFICATION RULES:',
    '1. Verify ONLY against the [PAGE N] text provided in each request. NEVER use external knowledge or invent quotations or page numbers.',
    '2. Return one entry in "results" for EVERY questionId submitted.',
    '3. Allowed status values: "VERIFIED", "NEEDS_REVIEW", or "UNSUPPORTED".',
    '4. Always provide evidencePageNumbers (valid integers from [PAGE N]) and a verbatim evidenceExcerpt copied directly from those pages when support exists. If no supporting text exists, leave evidenceExcerpt empty and evidencePageNumbers empty.',
    '5. For OBJ questions, populate objChecks strictly:',
    '   - answerSupportedBySource: true ONLY if the selected correctAnswer is directly backed by the source pages.',
    '   - explanationAgreesWithAnswer: true ONLY if the explanation matches and defends the selected correctAnswer.',
    '   - singleDefensibleAnswer: true ONLY if exactly one option is defensible given the source.',
    '   - multiplePotentiallyCorrect: true if 2+ options could reasonably be argued correct.',
    '   - introducesUnsupportedInfo: true if the prompt, answer, or explanation introduces facts absent from the source.',
    '6. For Theory questions, populate theoryChecks strictly:',
    '   - modelAnswerSupported: true ONLY if the model answer is substantiated by the source pages.',
    '   - markingPointsCorrespond: true ONLY if keyPoints and markingGuide criteria match what the prompt asks.',
    '   - coversImportantSourceInfo: true ONLY if the model answer captures the essential points on the cited page(s).',
    '   - markingAllocationConsistent: true ONLY if criterion marks and subsection marks sum consistently to total marks.',
    '   - containsUnsupportedStatements: true if the model answer includes claims unsupported by the source.',
    '7. Whenever status is "NEEDS_REVIEW" or "UNSUPPORTED" AND a grounded fix exists within the provided pages, include proposedCorrection with a clear rationale and only the corrected fields. NEVER omit warnings explaining every defect.',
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
  const model = options.model?.trim() || getConfiguredGeminiModel();
  const timeoutMs = options.timeoutMs ?? 35_000;
  const lockSet = options.inFlightLocks ?? activeVerificationLocks;

  // 1. Validate request payload
  const validation = validateVerificationRequest(rawBody);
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
    // 3. Enforce monthly verification quota per student
    const quotaCheck = ledger.checkUserMonthlyVerificationQuota(
      payload.userId,
      limits.maxMonthlyVerifications,
    );
    if (!quotaCheck.allowed) {
      throw new GeminiServiceError(
        'QUOTA_EXCEEDED',
        quotaCheck.reason ?? 'Monthly verification quota reached.',
        429,
      );
    }

    const targets = selectVerificationTargets(payload);
    const extractablePages = payload.pages.filter(
      (p) => p.hasExtractableText && p.text.trim().length > 0,
    );

    const makeUsageSnapshot = () => {
      const used = ledger.getUserVerificationCount(payload.userId);
      return {
        sessionVerificationsUsed: used,
        maxMonthlyVerifications: limits.maxMonthlyVerifications,
        remainingMonthlyVerifications: Math.max(0, limits.maxMonthlyVerifications - used),
        sessionSpendUsd: ledger.getCurrentMonthSpendUsd(),
        globalMonthlyCeilingUsd: spendingPolicy.monthlyCeilingUsd,
        usageTrackingConnected: false,
      };
    };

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
        usage: makeUsageSnapshot(),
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

    // 5. Enforce global spending ceiling BEFORE calling Gemini
    const projectedCostUsd = estimateProjectedVerificationCostUsd(
      totalDocChars,
      objTargetCount,
      theoryTargetCount,
      model,
    );
    const spendingCheck = ledger.checkSpendingBeforeRequest(projectedCostUsd, spendingPolicy);
    if (!spendingCheck.allowed) {
      throw new GeminiServiceError(
        'SPENDING_CEILING_REACHED',
        spendingCheck.reason ?? 'Global monthly spending ceiling reached.',
        429,
      );
    }

    // 6. Prepare invoker (validates GEMINI_API_KEY when using live SDK)
    const invokeBatch =
      options.invoker ?? createDefaultGeminiInvoker(VERIFICATION_RESPONSE_SCHEMA);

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

    for (const batch of batches) {
      const contents = buildVerificationBatchPrompt(batch);
      const batchObjCount = batch.items.filter((i) => i.kind === 'obj').length;
      const batchTheoryCount = batch.items.filter((i) => i.kind === 'theory').length;
      const maxOutputTokens = calculateVerificationMaxOutputTokens(
        batchObjCount,
        batchTheoryCount,
      );

      let batchOutput: GeminiChunkCallOutput;
      try {
        batchOutput = await runWithTimeout(
          invokeBatch({
            model,
            systemInstruction,
            contents,
            maxOutputTokens,
          }),
          timeoutMs,
        );
      } catch (err) {
        const classified = classifyUpstreamGeminiError(err);
        failureMessages.add(classified.message);
        for (const item of batch.items) {
          resultById.set(
            item.id,
            buildVerificationFailureRecord({
              documentName: payload.documentTitle,
              citedPages: item.citedPages,
              model,
              reason: `${classified.message} Original answer preserved.`,
            }),
          );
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

    if (batchesSucceeded > 0) {
      ledger.recordVerificationSuccess({
        requestId: crypto.randomUUID(),
        userId: payload.userId,
        model,
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
      });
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
      usage: makeUsageSnapshot(),
    };
  } finally {
    lockSet.delete(lockKey);
  }
}
