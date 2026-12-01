import type {
  ConcreteTheoryType,
  ExtractedPdfPage,
  ExtractedPdfSectionChunk,
  GroundingSupportStatus,
  ObjDifficulty,
  QuestionDifficulty,
  TheoryGenerationConfig,
  TheoryGenerationRequestPayload,
  TheoryMarkingBreakdownItem,
  TheoryQuestion,
  TheoryQuestionCount,
  TheoryQuestionFormat,
  TheorySubsection,
} from '../../src/types/domain';
import type { ServerUsageLimits } from '../config/usageLimits';
import { ALLOWED_DIFFICULTIES, type PlannedGenerationChunk } from './examValidation';

export const ALLOWED_THEORY_FORMATS: readonly TheoryQuestionFormat[] = [
  'short_answer',
  'structured',
  'essay',
  'mixed',
];

export const CONCRETE_THEORY_TYPES: readonly ConcreteTheoryType[] = [
  'short_answer',
  'structured',
  'essay',
];

export const ALLOWED_THEORY_COUNTS: readonly TheoryQuestionCount[] = [1, 3, 5, 10];
export const ALLOWED_SUPPORT_STATUSES: readonly GroundingSupportStatus[] = [
  'fully_supported',
  'needs_review',
];
const CONCRETE_DIFFICULTIES: readonly QuestionDifficulty[] = ['Easy', 'Medium', 'Hard'];

export interface TheoryRequestValidationResult {
  valid: boolean;
  error?: string;
  normalized?: TheoryGenerationRequestPayload;
}

export interface RawGeneratedTheoryCandidate {
  questionType?: unknown;
  prompt?: unknown;
  difficulty?: unknown;
  topic?: unknown;
  marks?: unknown;
  modelAnswer?: unknown;
  keyPoints?: unknown;
  markingGuide?: unknown;
  subsections?: unknown;
  sourcePageNumbers?: unknown;
  sourceExcerpt?: unknown;
  supportStatus?: unknown;
  groundingWarning?: unknown;
}

export interface TheoryPayloadValidationResult {
  topics: string[];
  accepted: TheoryQuestion[];
  rejectedCount: number;
  rejectionReasons: string[];
  insufficientContentWarning?: string;
}

export interface TheoryDeduplicationResult {
  unique: TheoryQuestion[];
  removedCount: number;
}

export function validateTheoryGenerationRequest(
  body: unknown,
  limits: ServerUsageLimits,
): TheoryRequestValidationResult {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: 'Request payload must be a JSON object.' };
  }

  const raw = body as Record<string, unknown>;
  const userId = typeof raw.userId === 'string' ? raw.userId.trim() : '';
  const documentId = typeof raw.documentId === 'string' ? raw.documentId.trim() : '';
  const documentTitle = typeof raw.documentTitle === 'string' ? raw.documentTitle.trim() : '';
  const courseCode = typeof raw.courseCode === 'string' ? raw.courseCode.trim() : '';
  const courseName = typeof raw.courseName === 'string' ? raw.courseName.trim() : '';

  if (!userId) {
    return { valid: false, error: 'Authenticated or preview student ID is required.' };
  }
  if (!documentId || !documentTitle) {
    return { valid: false, error: 'A valid processed PDF document is required.' };
  }

  const configRaw = raw.config as Record<string, unknown> | undefined;
  if (!configRaw || typeof configRaw !== 'object') {
    return { valid: false, error: 'Theory generation configuration is required.' };
  }

  const format = configRaw.format;
  if (
    typeof format !== 'string' ||
    !ALLOWED_THEORY_FORMATS.includes(format as TheoryQuestionFormat)
  ) {
    return {
      valid: false,
      error: 'Theory question format must be short_answer, structured, essay, or mixed.',
    };
  }

  const questionCount = Number(configRaw.questionCount);
  if (
    !Number.isInteger(questionCount) ||
    !ALLOWED_THEORY_COUNTS.includes(questionCount as TheoryQuestionCount)
  ) {
    return {
      valid: false,
      error: 'Theory question count must be 1, 3, 5, or 10.',
    };
  }
  if (questionCount > limits.maxTheoryQuestionsPerGeneration) {
    return {
      valid: false,
      error: `Requested theory question count (${questionCount}) exceeds the limit of ${limits.maxTheoryQuestionsPerGeneration}.`,
    };
  }

  const difficulty = configRaw.difficulty;
  if (
    typeof difficulty !== 'string' ||
    !ALLOWED_DIFFICULTIES.includes(difficulty as ObjDifficulty)
  ) {
    return {
      valid: false,
      error: 'Difficulty must be Easy, Medium, Hard, or Mixed.',
    };
  }

  let topicFocus: string | undefined;
  if (configRaw.topicFocus !== undefined && configRaw.topicFocus !== null) {
    if (typeof configRaw.topicFocus !== 'string') {
      return { valid: false, error: 'Topic focus must be a text string when provided.' };
    }
    const trimmedTopic = configRaw.topicFocus.trim();
    if (trimmedTopic.length > 120) {
      return { valid: false, error: 'Topic focus must be 120 characters or fewer.' };
    }
    if (trimmedTopic.length > 0) {
      topicFocus = trimmedTopic;
    }
  }

  let marksPerQuestion: number | undefined;
  if (configRaw.marksPerQuestion !== undefined && configRaw.marksPerQuestion !== null) {
    const parsedMarks = Number(configRaw.marksPerQuestion);
    if (!Number.isInteger(parsedMarks) || parsedMarks < 2 || parsedMarks > 40) {
      return {
        valid: false,
        error: 'Target marks per question must be an integer between 2 and 40.',
      };
    }
    marksPerQuestion = parsedMarks;
  }

  if (!Array.isArray(raw.pages) || raw.pages.length === 0) {
    return {
      valid: false,
      error: 'The selected document has no extracted pages. Upload and extract a text-based PDF first.',
    };
  }

  const pages: ExtractedPdfPage[] = [];
  for (const item of raw.pages) {
    if (!item || typeof item !== 'object') {
      return { valid: false, error: 'Extracted page entries must be valid objects.' };
    }
    const p = item as Record<string, unknown>;
    const pageNumber = Number(p.pageNumber);
    const text = typeof p.text === 'string' ? p.text.trim() : '';
    if (!Number.isInteger(pageNumber) || pageNumber <= 0) {
      return { valid: false, error: 'Every extracted page must have a positive integer pageNumber.' };
    }
    pages.push({
      pageNumber,
      text,
      characterCount: text.length,
      wordCount: typeof p.wordCount === 'number' ? p.wordCount : text ? text.split(/\s+/).length : 0,
      hasExtractableText: text.length > 0,
    });
  }

  const extractablePages = pages.filter((p) => p.hasExtractableText);
  if (extractablePages.length === 0) {
    return {
      valid: false,
      error: 'This document contains no extractable text pages (OCR is not supported).',
    };
  }

  pages.sort((a, b) => a.pageNumber - b.pageNumber);

  let sectionPlan: ExtractedPdfSectionChunk[] | undefined;
  if (Array.isArray(raw.sectionPlan)) {
    sectionPlan = raw.sectionPlan
      .filter((s): s is ExtractedPdfSectionChunk => Boolean(s && typeof s === 'object'))
      .map((s, idx) => ({
        chunkIndex: typeof s.chunkIndex === 'number' ? s.chunkIndex : idx,
        startPage: Number(s.startPage),
        endPage: Number(s.endPage),
        pageNumbers: Array.isArray(s.pageNumbers)
          ? s.pageNumbers.map(Number).filter((n) => Number.isInteger(n) && n > 0)
          : [],
        characterCount: typeof s.characterCount === 'number' ? s.characterCount : 0,
      }))
      .filter((s) => s.pageNumbers.length > 0);
  }

  const config: TheoryGenerationConfig = {
    format: format as TheoryQuestionFormat,
    questionCount: questionCount as TheoryQuestionCount,
    difficulty: difficulty as ObjDifficulty,
    topicFocus,
    marksPerQuestion,
  };

  return {
    valid: true,
    normalized: {
      userId,
      documentId,
      documentTitle,
      courseCode: courseCode || 'COURSE',
      courseName: courseName || documentTitle,
      pages,
      sectionPlan,
      config,
    },
  };
}

function stripMarkdownJsonFence(rawText: string): string {
  const trimmed = rawText.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

function normalizeComparisonText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildFallbackExcerpt(pageText: string): string {
  const cleaned = pageText.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  if (cleaned.length <= 220) return cleaned;
  return `${cleaned.slice(0, 217).trimEnd()}...`;
}

function normalizeStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = normalizeComparisonText(trimmed);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function normalizeTheoryQuestionType(raw: unknown): ConcreteTheoryType | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (cleaned === 'short_answer' || cleaned === 'shortanswer') return 'short_answer';
  if (cleaned === 'structured' || cleaned === 'structured_theory') return 'structured';
  if (cleaned === 'essay' || cleaned === 'extended_essay') return 'essay';
  return null;
}

function normalizeTheoryDifficulty(raw: unknown): QuestionDifficulty | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === 'easy') return 'Easy';
  if (cleaned === 'medium') return 'Medium';
  if (cleaned === 'hard') return 'Hard';
  return null;
}

function normalizeSupportStatus(raw: unknown): GroundingSupportStatus | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (cleaned === 'fully_supported' || cleaned === 'fullysupported') return 'fully_supported';
  if (cleaned === 'needs_review' || cleaned === 'needsreview') return 'needs_review';
  return null;
}

function parseSourcePageNumber(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw > 0 ? raw : Number.NaN;
  }
  if (typeof raw === 'string') {
    const match = raw.trim().match(/^(?:page\s*|p\.?\s*)?(\d+)$/i);
    if (match) {
      const parsed = Number(match[1]);
      return Number.isInteger(parsed) && parsed > 0 ? parsed : Number.NaN;
    }
  }
  return Number.NaN;
}

function normalizeSubsectionLabel(raw: unknown, fallbackIndex: number): string {
  if (typeof raw !== 'string') {
    return String.fromCharCode(97 + fallbackIndex);
  }
  const cleaned = raw.trim().replace(/[().:\s]/g, '').toLowerCase();
  if (!cleaned || cleaned.length > 4) {
    return String.fromCharCode(97 + fallbackIndex);
  }
  return cleaned;
}

function validateMarkingGuide(
  rawGuide: unknown,
  expectedTotalMarks: number,
): { valid: boolean; items: TheoryMarkingBreakdownItem[]; reason?: string } {
  if (!Array.isArray(rawGuide) || rawGuide.length === 0) {
    return { valid: false, items: [], reason: 'missing markingGuide breakdown.' };
  }

  const items: TheoryMarkingBreakdownItem[] = [];
  let sum = 0;

  for (const entry of rawGuide) {
    if (!entry || typeof entry !== 'object') {
      return { valid: false, items: [], reason: 'markingGuide entry is not an object.' };
    }
    const rec = entry as { criterion?: unknown; marks?: unknown };
    const criterion = typeof rec.criterion === 'string' ? rec.criterion.trim() : '';
    const marks = Number(rec.marks);
    if (criterion.length < 4 || !Number.isInteger(marks) || marks <= 0) {
      return {
        valid: false,
        items: [],
        reason: 'markingGuide entry requires a criterion and positive integer marks.',
      };
    }
    items.push({ criterion, marks });
    sum += marks;
  }

  if (sum !== expectedTotalMarks) {
    return {
      valid: false,
      items: [],
      reason: `markingGuide marks sum (${sum}) does not match question total (${expectedTotalMarks}).`,
    };
  }

  return { valid: true, items };
}

function validateSubsections(
  rawSubsections: unknown,
  expectedTotalMarks: number,
): { valid: boolean; subsections: TheorySubsection[]; reason?: string } {
  if (!Array.isArray(rawSubsections) || rawSubsections.length < 2) {
    return {
      valid: false,
      subsections: [],
      reason: 'structured questions must include at least 2 subsections such as (a) and (b).',
    };
  }

  const subsections: TheorySubsection[] = [];
  const seenLabels = new Set<string>();
  let markSum = 0;

  for (let i = 0; i < rawSubsections.length; i += 1) {
    const rawSub = rawSubsections[i];
    if (!rawSub || typeof rawSub !== 'object') {
      return { valid: false, subsections: [], reason: 'subsection entry is not an object.' };
    }
    const sub = rawSub as Record<string, unknown>;
    const label = normalizeSubsectionLabel(sub.label, i);
    if (seenLabels.has(label)) {
      return {
        valid: false,
        subsections: [],
        reason: `duplicate subsection label "(${label})".`,
      };
    }
    seenLabels.add(label);

    const prompt = typeof sub.prompt === 'string' ? sub.prompt.trim() : '';
    if (prompt.length < 10) {
      return {
        valid: false,
        subsections: [],
        reason: `subsection (${label}) prompt is missing or too short.`,
      };
    }

    const marks = Number(sub.marks);
    if (!Number.isInteger(marks) || marks <= 0) {
      return {
        valid: false,
        subsections: [],
        reason: `subsection (${label}) must have positive integer marks.`,
      };
    }

    const modelAnswer = typeof sub.modelAnswer === 'string' ? sub.modelAnswer.trim() : '';
    if (modelAnswer.length < 20) {
      return {
        valid: false,
        subsections: [],
        reason: `subsection (${label}) is missing a detailed model answer.`,
      };
    }

    const keyPoints = normalizeStringArray(sub.keyPoints);
    if (keyPoints.length === 0) {
      return {
        valid: false,
        subsections: [],
        reason: `subsection (${label}) requires at least one marking point.`,
      };
    }

    subsections.push({
      label,
      prompt,
      marks,
      modelAnswer,
      keyPoints,
    });
    markSum += marks;
  }

  if (markSum !== expectedTotalMarks) {
    return {
      valid: false,
      subsections: [],
      reason: `sum of subsection marks (${markSum}) does not equal total question marks (${expectedTotalMarks}).`,
    };
  }

  return { valid: true, subsections };
}

export function validateAndNormalizeTheoryPayload(input: {
  rawText: string;
  chunkPageNumbers: number[];
  pageTextByNumber: Map<number, string>;
  documentId: string;
  documentTitle: string;
  requestedFormat: TheoryQuestionFormat;
  idPrefix: string;
}): TheoryPayloadValidationResult {
  if (!input.rawText || !input.rawText.trim()) {
    throw new Error('Gemini returned an empty theory response payload.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripMarkdownJsonFence(input.rawText));
  } catch {
    throw new Error('Gemini returned malformed JSON that could not be parsed.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Gemini theory response JSON must be an object containing a questions array.');
  }

  const record = parsed as Record<string, unknown>;
  if (!Array.isArray(record.questions)) {
    throw new Error('Gemini theory response JSON is missing the required questions array.');
  }

  const topics: string[] = normalizeStringArray(record.topics);
  const insufficientContentWarning =
    typeof record.insufficientContentWarning === 'string' &&
    record.insufficientContentWarning.trim().length > 0
      ? record.insufficientContentWarning.trim()
      : undefined;

  const validPageSet = new Set(input.chunkPageNumbers);
  const accepted: TheoryQuestion[] = [];
  const rejectionReasons: string[] = [];
  let rejectedCount = 0;

  record.questions.forEach((rawCandidate, idx) => {
    const candidate = rawCandidate as RawGeneratedTheoryCandidate;
    if (!candidate || typeof candidate !== 'object') {
      rejectedCount += 1;
      rejectionReasons.push(`Item ${idx + 1}: not an object.`);
      return;
    }

    const questionType = normalizeTheoryQuestionType(candidate.questionType);
    if (!questionType || !CONCRETE_THEORY_TYPES.includes(questionType)) {
      rejectedCount += 1;
      rejectionReasons.push(
        `Item ${idx + 1}: invalid questionType "${String(candidate.questionType ?? '').trim()}".`,
      );
      return;
    }

    if (input.requestedFormat !== 'mixed' && questionType !== input.requestedFormat) {
      rejectedCount += 1;
      rejectionReasons.push(
        `Item ${idx + 1}: questionType "${questionType}" does not match requested format "${input.requestedFormat}".`,
      );
      return;
    }

    const prompt = typeof candidate.prompt === 'string' ? candidate.prompt.trim() : '';
    if (prompt.length < 15) {
      rejectedCount += 1;
      rejectionReasons.push(`Item ${idx + 1}: question prompt is missing or too short.`);
      return;
    }

    const difficulty = normalizeTheoryDifficulty(candidate.difficulty);
    if (!difficulty || !CONCRETE_DIFFICULTIES.includes(difficulty)) {
      rejectedCount += 1;
      rejectionReasons.push(
        `Item ${idx + 1}: invalid difficulty "${String(candidate.difficulty ?? '').trim()}".`,
      );
      return;
    }

    const topic = typeof candidate.topic === 'string' ? candidate.topic.trim() : '';
    if (!topic) {
      rejectedCount += 1;
      rejectionReasons.push(`Item ${idx + 1}: missing topic label.`);
      return;
    }

    const marks = Number(candidate.marks);
    if (!Number.isInteger(marks) || marks <= 0 || marks > 60) {
      rejectedCount += 1;
      rejectionReasons.push(`Item ${idx + 1}: marks must be a positive integer between 1 and 60.`);
      return;
    }

    const modelAnswer =
      typeof candidate.modelAnswer === 'string' ? candidate.modelAnswer.trim() : '';
    const minAnswerLength = questionType === 'essay' ? 80 : 20;
    if (modelAnswer.length < minAnswerLength) {
      rejectedCount += 1;
      rejectionReasons.push(
        `Item ${idx + 1}: modelAnswer is missing or insufficiently detailed for ${questionType}.`,
      );
      return;
    }

    const keyPoints = normalizeStringArray(candidate.keyPoints);
    if (keyPoints.length < 2) {
      rejectedCount += 1;
      rejectionReasons.push(`Item ${idx + 1}: requires at least 2 marking points.`);
      return;
    }

    const guideCheck = validateMarkingGuide(candidate.markingGuide, marks);
    if (!guideCheck.valid) {
      rejectedCount += 1;
      rejectionReasons.push(`Item ${idx + 1}: ${guideCheck.reason}`);
      return;
    }

    let subsections: TheorySubsection[] | undefined;
    if (questionType === 'structured') {
      const subCheck = validateSubsections(candidate.subsections, marks);
      if (!subCheck.valid) {
        rejectedCount += 1;
        rejectionReasons.push(`Item ${idx + 1}: ${subCheck.reason}`);
        return;
      }
      subsections = subCheck.subsections;
    }

    if (!Array.isArray(candidate.sourcePageNumbers) || candidate.sourcePageNumbers.length === 0) {
      rejectedCount += 1;
      rejectionReasons.push(`Item ${idx + 1}: missing sourcePageNumbers array.`);
      return;
    }

    const sourcePageNumbers: number[] = [];
    const seenPages = new Set<number>();
    for (const rawPage of candidate.sourcePageNumbers) {
      const pageNum = parseSourcePageNumber(rawPage);
      if (!Number.isInteger(pageNum) || !validPageSet.has(pageNum)) {
        continue;
      }
      const pageText = input.pageTextByNumber.get(pageNum) ?? '';
      if (!pageText.trim()) {
        continue;
      }
      if (!seenPages.has(pageNum)) {
        seenPages.add(pageNum);
        sourcePageNumbers.push(pageNum);
      }
    }

    if (sourcePageNumbers.length === 0) {
      rejectedCount += 1;
      rejectionReasons.push(
        `Item ${idx + 1}: sourcePageNumbers contains invalid or ungrounded page references.`,
      );
      return;
    }
    sourcePageNumbers.sort((a, b) => a - b);

    const supportStatus = normalizeSupportStatus(candidate.supportStatus);
    if (!supportStatus || !ALLOWED_SUPPORT_STATUSES.includes(supportStatus)) {
      rejectedCount += 1;
      rejectionReasons.push(
        `Item ${idx + 1}: invalid supportStatus "${String(candidate.supportStatus ?? '').trim()}".`,
      );
      return;
    }

    const rawGroundingWarning =
      typeof candidate.groundingWarning === 'string' ? candidate.groundingWarning.trim() : '';
    const groundingWarning =
      supportStatus === 'needs_review'
        ? rawGroundingWarning ||
          'Source material provides limited detail for part of this question; verify against your full lecture notes.'
        : rawGroundingWarning || undefined;

    const firstPageText = input.pageTextByNumber.get(sourcePageNumbers[0]) ?? '';
    const rawExcerpt =
      typeof candidate.sourceExcerpt === 'string' ? candidate.sourceExcerpt.trim() : '';
    const sourceExcerpt =
      rawExcerpt.length >= 12 ? rawExcerpt.slice(0, 320) : buildFallbackExcerpt(firstPageText);

    if (!topics.includes(topic)) {
      topics.push(topic);
    }

    accepted.push({
      id: `${input.idPrefix}-th${accepted.length + 1}`,
      questionType,
      prompt,
      difficulty,
      topic,
      marks,
      modelAnswer,
      keyPoints,
      markingGuide: guideCheck.items,
      subsections,
      sourceDocumentId: input.documentId,
      sourceDocumentName: input.documentTitle,
      sourcePageNumbers,
      sourceExcerpt,
      supportStatus,
      groundingWarning,
    });
  });

  return {
    topics,
    accepted,
    rejectedCount,
    rejectionReasons,
    insufficientContentWarning,
  };
}

function tokenSet(text: string): Set<string> {
  const stopWords = new Set([
    'the',
    'and',
    'for',
    'that',
    'with',
    'which',
    'from',
    'into',
    'what',
    'when',
    'does',
    'explain',
    'discuss',
    'describe',
    'compare',
    'analyze',
    'analyse',
    'are',
    'is',
    'in',
    'of',
    'to',
    'a',
    'an',
  ]);
  return new Set(
    normalizeComparisonText(text)
      .split(' ')
      .filter((t) => t.length > 2 && !stopWords.has(t)),
  );
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function deduplicateTheoryQuestions(
  questions: TheoryQuestion[],
): TheoryDeduplicationResult {
  const unique: TheoryQuestion[] = [];
  const seenNormalized = new Set<string>();
  const seenTokenSets: Set<string>[] = [];
  let removedCount = 0;

  for (const question of questions) {
    const normalized = normalizeComparisonText(question.prompt);
    if (!normalized || seenNormalized.has(normalized)) {
      removedCount += 1;
      continue;
    }

    const tokens = tokenSet(question.prompt);
    const isNearDuplicate = seenTokenSets.some(
      (existing) => jaccardSimilarity(existing, tokens) >= 0.78,
    );

    if (isNearDuplicate) {
      removedCount += 1;
      continue;
    }

    seenNormalized.add(normalized);
    seenTokenSets.push(tokens);
    unique.push(question);
  }

  return {
    unique,
    removedCount,
  };
}

const THIN_CHUNK_MIN_CHARS = 300;
const FRONT_MATTER_THIN_THRESHOLD_CHARS = 450;
const TOPIC_STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'from',
  'into',
  'about',
  'what',
  'are',
  'was',
  'were',
  'how',
  'why',
  'in',
  'of',
  'on',
  'to',
  'by',
  'as',
  'or',
  'an',
]);

function countSubstringOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let idx = haystack.indexOf(needle);
  while (idx !== -1) {
    count += 1;
    idx = haystack.indexOf(needle, idx + needle.length);
  }
  return count;
}

function scoreChunkForTopic(chunk: PlannedGenerationChunk, topicFocus: string): number {
  const normalizedTopic = normalizeComparisonText(topicFocus);
  if (!normalizedTopic) return 0;

  const chunkText = normalizeComparisonText(
    chunk.pages
      .filter((p) => p.hasExtractableText)
      .map((p) => p.text)
      .join(' '),
  );
  if (!chunkText) return 0;

  let score = 0;
  const phraseMatches = countSubstringOccurrences(chunkText, normalizedTopic);
  if (phraseMatches > 0) {
    score += 100 + Math.min(10, phraseMatches) * 15;
  }

  const topicTokens = normalizedTopic
    .split(' ')
    .filter((token) => token.length >= 2 && !TOPIC_STOP_WORDS.has(token));

  let matchedTokenCount = 0;
  for (const token of topicTokens) {
    const tokenHits = countSubstringOccurrences(chunkText, token);
    if (tokenHits > 0) {
      matchedTokenCount += 1;
      score += 10 + Math.min(6, tokenHits);
    }
  }

  if (phraseMatches === 0 && topicTokens.length > 1 && matchedTokenCount === 0) {
    return 0;
  }

  return score;
}

/**
 * Allocates requested theory questions across planned chunks while:
 * 1. Avoiding extremely thin or sparse front-matter chunks when substantial content exists.
 * 2. Prioritizing chunks containing the requested topicFocus (when supplied).
 * 3. Preserving chunkIndex keys and original page numbering.
 */
export function allocateTheoryQuestionTargets(
  chunks: PlannedGenerationChunk[],
  totalRequested: number,
  topicFocus?: string,
): Map<number, number> {
  const allocation = new Map<number, number>();
  const activeChunks = chunks.filter((c) => c.hasExtractableText && c.characterCount > 0);
  if (activeChunks.length === 0 || totalRequested <= 0) {
    return allocation;
  }

  const maxChunkChars = Math.max(...activeChunks.map((c) => c.characterCount));
  const substantialChunks = activeChunks.filter((chunk, index) => {
    if (chunk.characterCount < THIN_CHUNK_MIN_CHARS) {
      return false;
    }
    if (
      index === 0 &&
      activeChunks.length > 1 &&
      chunk.characterCount < FRONT_MATTER_THIN_THRESHOLD_CHARS &&
      maxChunkChars >= 1_200
    ) {
      return false;
    }
    return true;
  });

  const candidatePool = substantialChunks.length > 0 ? substantialChunks : activeChunks;

  let prioritizedPool = candidatePool;
  let weightByChunkIndex: Map<number, number> | null = null;

  const trimmedTopic = topicFocus?.trim() ?? '';
  if (trimmedTopic.length > 0) {
    const scored = candidatePool
      .map((chunk) => ({
        chunk,
        topicScore: scoreChunkForTopic(chunk, trimmedTopic),
      }))
      .filter((entry) => entry.topicScore > 0)
      .sort(
        (a, b) =>
          b.topicScore - a.topicScore ||
          b.chunk.characterCount - a.chunk.characterCount ||
          a.chunk.chunkIndex - b.chunk.chunkIndex,
      );

    if (scored.length > 0) {
      prioritizedPool = scored.map((entry) => entry.chunk);
      weightByChunkIndex = new Map(
        scored.map((entry) => [
          entry.chunk.chunkIndex,
          entry.topicScore * Math.max(1, entry.chunk.characterCount),
        ]),
      );
    }
  }

  if (prioritizedPool.length >= totalRequested) {
    if (weightByChunkIndex) {
      // Highest topic-relevance chunks are already ordered descending
      for (let i = 0; i < totalRequested; i += 1) {
        const chunk = prioritizedPool[i];
        allocation.set(chunk.chunkIndex, (allocation.get(chunk.chunkIndex) ?? 0) + 1);
      }
      return allocation;
    }

    const step = prioritizedPool.length / totalRequested;
    for (let i = 0; i < totalRequested; i += 1) {
      const chunk = prioritizedPool[Math.min(prioritizedPool.length - 1, Math.floor(i * step))];
      allocation.set(chunk.chunkIndex, (allocation.get(chunk.chunkIndex) ?? 0) + 1);
    }
    return allocation;
  }

  let assigned = 0;
  for (const chunk of prioritizedPool) {
    allocation.set(chunk.chunkIndex, 1);
    assigned += 1;
  }

  const remaining = totalRequested - assigned;
  if (remaining > 0) {
    const totalWeight = prioritizedPool.reduce(
      (sum, c) => sum + (weightByChunkIndex?.get(c.chunkIndex) ?? c.characterCount),
      0,
    );
    const remainders = prioritizedPool
      .map((chunk) => {
        const weight = weightByChunkIndex?.get(chunk.chunkIndex) ?? chunk.characterCount;
        const exactExtra = (weight / Math.max(1, totalWeight)) * remaining;
        const whole = Math.floor(exactExtra);
        return {
          chunkIndex: chunk.chunkIndex,
          whole,
          fraction: exactExtra - whole,
        };
      })
      .sort((a, b) => b.fraction - a.fraction);

    let extraUsed = 0;
    for (const item of remainders) {
      allocation.set(item.chunkIndex, (allocation.get(item.chunkIndex) ?? 0) + item.whole);
      extraUsed += item.whole;
    }

    let left = remaining - extraUsed;
    let cursor = 0;
    while (left > 0) {
      const target = remainders[cursor % remainders.length];
      allocation.set(target.chunkIndex, (allocation.get(target.chunkIndex) ?? 0) + 1);
      left -= 1;
      cursor += 1;
    }
  }

  return allocation;
}
