import type {
  AnswerOptionKey,
  ExamGenerationConfig,
  ExamGenerationRequestPayload,
  ExtractedPdfPage,
  ExtractedPdfSectionChunk,
  ObjDifficulty,
  ObjQuestionCount,
  ObjQuestionStyle,
  ObjectiveOption,
  ObjectiveQuestion,
  QuestionDifficulty,
} from '../../src/types/domain';
import type { ServerUsageLimits } from '../config/usageLimits';

export const ALLOWED_OBJ_COUNTS: readonly ObjQuestionCount[] = [5, 10, 15, 20];
export const ALLOWED_DIFFICULTIES: readonly ObjDifficulty[] = [
  'Easy',
  'Medium',
  'Hard',
  'Mixed',
];
export const ALLOWED_STYLES: readonly ObjQuestionStyle[] = [
  'Recall',
  'Understanding',
  'Application',
  'Mixed',
];
export const ALLOWED_OPTION_KEYS: readonly AnswerOptionKey[] = ['A', 'B', 'C', 'D'];
const CONCRETE_DIFFICULTIES: readonly QuestionDifficulty[] = ['Easy', 'Medium', 'Hard'];

export const DEFAULT_MAX_CHUNK_CHARS = 14_000;

export interface PlannedGenerationChunk {
  chunkIndex: number;
  startPage: number;
  endPage: number;
  pageNumbers: number[];
  pages: ExtractedPdfPage[];
  characterCount: number;
  hasExtractableText: boolean;
}

export interface RequestValidationResult {
  valid: boolean;
  error?: string;
  normalized?: ExamGenerationRequestPayload;
}

export interface RawGeneratedQuestionCandidate {
  prompt?: unknown;
  options?: unknown;
  correctAnswer?: unknown;
  explanation?: unknown;
  topic?: unknown;
  difficulty?: unknown;
  sourcePageNumber?: unknown;
  sourceExcerpt?: unknown;
}

export interface PayloadValidationResult {
  topics: string[];
  accepted: ObjectiveQuestion[];
  rejectedCount: number;
  rejectionReasons: string[];
}

export interface DeduplicationResult {
  unique: ObjectiveQuestion[];
  removedCount: number;
}

export function validateObjGenerationRequest(
  body: unknown,
  limits: ServerUsageLimits,
): RequestValidationResult {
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
    return { valid: false, error: 'Exam generation configuration is required.' };
  }

  const questionCount = Number(configRaw.questionCount);
  if (
    !Number.isInteger(questionCount) ||
    !ALLOWED_OBJ_COUNTS.includes(questionCount as ObjQuestionCount)
  ) {
    return {
      valid: false,
      error: 'Objective question count must be 5, 10, 15, or 20.',
    };
  }
  if (questionCount > limits.maxObjQuestionsPerGeneration) {
    return {
      valid: false,
      error: `Requested question count (${questionCount}) exceeds the limit of ${limits.maxObjQuestionsPerGeneration}.`,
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

  const questionStyle = configRaw.questionStyle;
  if (
    typeof questionStyle !== 'string' ||
    !ALLOWED_STYLES.includes(questionStyle as ObjQuestionStyle)
  ) {
    return {
      valid: false,
      error: 'Question style must be Recall, Understanding, Application, or Mixed.',
    };
  }

  if (configRaw.includeExplanations !== true || configRaw.includeSourcePageReferences !== true) {
    return {
      valid: false,
      error: 'Explanations and source page references are required for Phase 3 objective generation.',
    };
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

  const config: ExamGenerationConfig = {
    questionCount: questionCount as ObjQuestionCount,
    difficulty: difficulty as ObjDifficulty,
    questionStyle: questionStyle as ObjQuestionStyle,
    includeExplanations: true,
    includeSourcePageReferences: true,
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

function splitPagesIntoBoundedChunks(
  pages: ExtractedPdfPage[],
  maxChunkChars: number,
): ExtractedPdfPage[][] {
  const groups: ExtractedPdfPage[][] = [];
  let current: ExtractedPdfPage[] = [];
  let currentChars = 0;

  for (const page of pages) {
    const safePage =
      page.text.length > maxChunkChars
        ? {
            ...page,
            text: page.text.slice(0, maxChunkChars),
            characterCount: maxChunkChars,
          }
        : page;

    if (current.length > 0 && currentChars + safePage.characterCount > maxChunkChars) {
      groups.push(current);
      current = [safePage];
      currentChars = safePage.characterCount;
    } else {
      current.push(safePage);
      currentChars += safePage.characterCount;
    }
  }

  if (current.length > 0) {
    groups.push(current);
  }

  return groups;
}

/**
 * Converts extracted pages + optional Phase 2 sectionPlan into token-bounded generation chunks
 * without dropping any pages or sections.
 */
export function planGenerationChunks(
  pages: ExtractedPdfPage[],
  sectionPlan?: ExtractedPdfSectionChunk[],
  maxChunkChars: number = DEFAULT_MAX_CHUNK_CHARS,
): PlannedGenerationChunk[] {
  const pageByNumber = new Map<number, ExtractedPdfPage>();
  for (const page of pages) {
    pageByNumber.set(page.pageNumber, page);
  }

  const orderedGroups: ExtractedPdfPage[][] = [];
  const coveredPages = new Set<number>();

  if (sectionPlan && sectionPlan.length > 0) {
    const sortedSections = [...sectionPlan].sort((a, b) => a.chunkIndex - b.chunkIndex);
    for (const section of sortedSections) {
      const sectionPages: ExtractedPdfPage[] = [];
      for (const pageNum of section.pageNumbers) {
        const page = pageByNumber.get(pageNum);
        if (page && !coveredPages.has(pageNum)) {
          coveredPages.add(pageNum);
          sectionPages.push(page);
        }
      }
      if (sectionPages.length > 0) {
        orderedGroups.push(...splitPagesIntoBoundedChunks(sectionPages, maxChunkChars));
      }
    }
  }

  const remainingPages = pages
    .filter((p) => !coveredPages.has(p.pageNumber))
    .sort((a, b) => a.pageNumber - b.pageNumber);

  if (remainingPages.length > 0) {
    orderedGroups.push(...splitPagesIntoBoundedChunks(remainingPages, maxChunkChars));
  }

  // If merging adjacent small chunks helps keep chunk count bounded for huge docs with many tiny sections
  // we do not discard any page; every chunk retains its exact page numbers.
  return orderedGroups.map((groupPages, idx) => {
    const pageNumbers = groupPages.map((p) => p.pageNumber);
    const characterCount = groupPages.reduce((sum, p) => sum + p.characterCount, 0);
    const hasExtractableText = groupPages.some((p) => p.hasExtractableText && p.text.trim().length > 0);
    return {
      chunkIndex: idx,
      startPage: Math.min(...pageNumbers),
      endPage: Math.max(...pageNumbers),
      pageNumbers,
      pages: groupPages,
      characterCount,
      hasExtractableText,
    };
  });
}

/**
 * Distributes the requested question count across active chunks proportionally to text volume
 * so no section of the document is ignored.
 */
export function allocateQuestionTargets(
  chunks: PlannedGenerationChunk[],
  totalRequested: number,
): Map<number, number> {
  const allocation = new Map<number, number>();
  const activeChunks = chunks.filter((c) => c.hasExtractableText && c.characterCount > 0);
  if (activeChunks.length === 0 || totalRequested <= 0) {
    return allocation;
  }

  // When there are more active chunks than requested questions, sample evenly across the entire document
  if (activeChunks.length >= totalRequested) {
    const step = activeChunks.length / totalRequested;
    for (let i = 0; i < totalRequested; i += 1) {
      const chunk = activeChunks[Math.min(activeChunks.length - 1, Math.floor(i * step))];
      allocation.set(chunk.chunkIndex, (allocation.get(chunk.chunkIndex) ?? 0) + 1);
    }
    return allocation;
  }

  const totalChars = activeChunks.reduce((sum, c) => sum + c.characterCount, 0);
  let assigned = 0;

  for (const chunk of activeChunks) {
    allocation.set(chunk.chunkIndex, 1);
    assigned += 1;
  }

  const remaining = totalRequested - assigned;
  if (remaining > 0) {
    const remainders = activeChunks
      .map((chunk) => {
        const exactExtra = (chunk.characterCount / totalChars) * remaining;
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

export function validateAndNormalizeModelPayload(input: {
  rawText: string;
  chunkPageNumbers: number[];
  pageTextByNumber: Map<number, string>;
  documentId: string;
  documentTitle: string;
  idPrefix: string;
}): PayloadValidationResult {
  if (!input.rawText || !input.rawText.trim()) {
    throw new Error('Gemini returned an empty response payload.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripMarkdownJsonFence(input.rawText));
  } catch {
    throw new Error('Gemini returned malformed JSON that could not be parsed.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Gemini response JSON must be an object containing a questions array.');
  }

  const record = parsed as Record<string, unknown>;
  if (!Array.isArray(record.questions)) {
    throw new Error('Gemini response JSON is missing the required questions array.');
  }

  const topics: string[] = Array.isArray(record.topics)
    ? Array.from(
        new Set(
          record.topics
            .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
            .map((t) => t.trim()),
        ),
      )
    : [];

  const validPageSet = new Set(input.chunkPageNumbers);
  const accepted: ObjectiveQuestion[] = [];
  const rejectionReasons: string[] = [];
  let rejectedCount = 0;

  record.questions.forEach((rawCandidate, idx) => {
    const candidate = rawCandidate as RawGeneratedQuestionCandidate;
    if (!candidate || typeof candidate !== 'object') {
      rejectedCount += 1;
      rejectionReasons.push(`Item ${idx + 1}: not an object.`);
      return;
    }

    const prompt = typeof candidate.prompt === 'string' ? candidate.prompt.trim() : '';
    if (prompt.length < 12) {
      rejectedCount += 1;
      rejectionReasons.push(`Item ${idx + 1}: question prompt is missing or too short.`);
      return;
    }

    if (!Array.isArray(candidate.options) || candidate.options.length !== 4) {
      rejectedCount += 1;
      rejectionReasons.push(`Item ${idx + 1}: must contain exactly 4 options (A–D).`);
      return;
    }

    const optionMap = new Map<AnswerOptionKey, string>();
    const normalizedOptionTexts = new Set<string>();
    let optionsValid = true;

    for (const rawOpt of candidate.options) {
      if (!rawOpt || typeof rawOpt !== 'object') {
        optionsValid = false;
        break;
      }
      const optObj = rawOpt as { key?: unknown; text?: unknown };
      const key = typeof optObj.key === 'string' ? optObj.key.trim().toUpperCase() : '';
      const text = typeof optObj.text === 'string' ? optObj.text.trim() : '';

      if (
        !ALLOWED_OPTION_KEYS.includes(key as AnswerOptionKey) ||
        !text ||
        optionMap.has(key as AnswerOptionKey)
      ) {
        optionsValid = false;
        break;
      }

      const normOpt = normalizeComparisonText(text);
      if (!normOpt || normalizedOptionTexts.has(normOpt)) {
        optionsValid = false;
        break;
      }

      normalizedOptionTexts.add(normOpt);
      optionMap.set(key as AnswerOptionKey, text);
    }

    if (!optionsValid || optionMap.size !== 4) {
      rejectedCount += 1;
      rejectionReasons.push(`Item ${idx + 1}: options A–D are incomplete or contain duplicates.`);
      return;
    }

    const options: ObjectiveOption[] = ALLOWED_OPTION_KEYS.map((key) => ({
      key,
      text: optionMap.get(key) ?? '',
    }));

    const correctAnswerRaw =
      typeof candidate.correctAnswer === 'string'
        ? candidate.correctAnswer.trim().toUpperCase()
        : '';
    if (!ALLOWED_OPTION_KEYS.includes(correctAnswerRaw as AnswerOptionKey)) {
      rejectedCount += 1;
      rejectionReasons.push(`Item ${idx + 1}: invalid correctAnswer "${correctAnswerRaw}".`);
      return;
    }

    const explanation =
      typeof candidate.explanation === 'string' ? candidate.explanation.trim() : '';
    if (explanation.length < 15) {
      rejectedCount += 1;
      rejectionReasons.push(`Item ${idx + 1}: missing detailed explanation.`);
      return;
    }

    const topic = typeof candidate.topic === 'string' ? candidate.topic.trim() : '';
    if (!topic) {
      rejectedCount += 1;
      rejectionReasons.push(`Item ${idx + 1}: missing topic label.`);
      return;
    }

    const difficultyRaw =
      typeof candidate.difficulty === 'string' ? candidate.difficulty.trim() : '';
    if (!CONCRETE_DIFFICULTIES.includes(difficultyRaw as QuestionDifficulty)) {
      rejectedCount += 1;
      rejectionReasons.push(`Item ${idx + 1}: invalid difficulty "${difficultyRaw}".`);
      return;
    }

    const sourcePageNumber = Number(candidate.sourcePageNumber);
    const pageText = input.pageTextByNumber.get(sourcePageNumber) ?? '';
    if (
      !Number.isInteger(sourcePageNumber) ||
      !validPageSet.has(sourcePageNumber) ||
      !pageText.trim()
    ) {
      rejectedCount += 1;
      rejectionReasons.push(
        `Item ${idx + 1}: invalid or ungrounded sourcePageNumber (${String(candidate.sourcePageNumber)}).`,
      );
      return;
    }

    const rawExcerpt =
      typeof candidate.sourceExcerpt === 'string' ? candidate.sourceExcerpt.trim() : '';
    const sourceExcerpt =
      rawExcerpt.length >= 12 ? rawExcerpt.slice(0, 280) : buildFallbackExcerpt(pageText);

    if (!topics.includes(topic)) {
      topics.push(topic);
    }

    accepted.push({
      id: `${input.idPrefix}-q${accepted.length + 1}`,
      prompt,
      options,
      correctAnswer: correctAnswerRaw as AnswerOptionKey,
      explanation,
      topic,
      difficulty: difficultyRaw as QuestionDifficulty,
      sourceDocumentId: input.documentId,
      sourceDocumentName: input.documentTitle,
      sourcePageNumber,
      sourcePageNumbers: [sourcePageNumber],
      sourceExcerpt,
      supportStatus: 'fully_supported',
    });
  });

  return {
    topics,
    accepted,
    rejectedCount,
    rejectionReasons,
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
    'following',
    'best',
    'most',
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

export function deduplicateObjectiveQuestions(
  questions: ObjectiveQuestion[],
): DeduplicationResult {
  const unique: ObjectiveQuestion[] = [];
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
