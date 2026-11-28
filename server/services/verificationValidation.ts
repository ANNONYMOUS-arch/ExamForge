import type {
  AnswerOptionKey,
  ExtractedPdfPage,
  ObjectiveQuestion,
  ObjVerificationChecks,
  ProposedObjCorrection,
  ProposedTheoryCorrection,
  QuestionVerificationRecord,
  TheoryMarkingBreakdownItem,
  TheoryQuestion,
  TheorySubsection,
  TheoryVerificationChecks,
  VerificationRequestPayload,
  VerificationStatus,
} from '../../src/types/domain';
import { ALLOWED_OPTION_KEYS } from './examValidation';

export const ALLOWED_VERIFICATION_STATUSES: readonly VerificationStatus[] = [
  'VERIFIED',
  'NEEDS_REVIEW',
  'UNSUPPORTED',
  'VERIFICATION_FAILED',
];

export interface VerificationRequestValidationResult {
  valid: boolean;
  error?: string;
  normalized?: VerificationRequestPayload;
}

export interface TargetQuestionItem {
  kind: 'obj' | 'theory';
  id: string;
  obj?: ObjectiveQuestion;
  theory?: TheoryQuestion;
  citedPages: number[];
}

export interface VerificationBatch {
  batchIndex: number;
  items: TargetQuestionItem[];
  pages: ExtractedPdfPage[];
  characterCount: number;
}

export interface VerificationPayloadParseResult {
  byQuestionId: Map<string, QuestionVerificationRecord>;
  malformedItemCount: number;
}

function stripMarkdownJsonFence(rawText: string): string {
  const trimmed = rawText.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

function normalizeForMatch(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const MATCH_STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'that',
  'with',
  'this',
  'from',
  'into',
  'are',
  'was',
  'were',
  'been',
  'have',
  'has',
  'had',
  'not',
  'but',
  'can',
  'may',
  'only',
  'when',
  'where',
  'which',
  'while',
  'than',
  'then',
  'such',
  'also',
  'each',
  'more',
  'most',
  'very',
]);

function extractDistinctiveTokens(text: string): string[] {
  return normalizeForMatch(text)
    .split(' ')
    .filter((token) => token.length >= 3 && !MATCH_STOP_WORDS.has(token));
}

/**
 * Verifies deterministically whether an evidence excerpt genuinely corresponds to
 * extracted text on the cited page(s), preventing fabricated citations from passing.
 */
export function isQuoteGroundedInPages(
  quote: string,
  pageTextByNumber: Map<number, string>,
  citedPageNumbers: number[],
): boolean {
  const normalizedQuote = normalizeForMatch(quote);
  if (normalizedQuote.length < 10 || citedPageNumbers.length === 0) {
    return false;
  }

  const combinedSource = citedPageNumbers
    .map((pageNum) => pageTextByNumber.get(pageNum) ?? '')
    .filter((txt) => txt.trim().length > 0)
    .join(' ');

  const normalizedSource = normalizeForMatch(combinedSource);
  if (!normalizedSource) {
    return false;
  }

  // Exact or near-verbatim substring match (allow slight punctuation normalization)
  const probeLength = Math.min(normalizedQuote.length, 48);
  if (probeLength >= 16 && normalizedSource.includes(normalizedQuote.slice(0, probeLength))) {
    return true;
  }

  // Fallback: meaningful distinctive token overlap against the cited page text
  const quoteTokens = extractDistinctiveTokens(quote);
  if (quoteTokens.length < 3) {
    return normalizedSource.includes(normalizedQuote);
  }

  const sourceTokenSet = new Set(extractDistinctiveTokens(combinedSource));
  let matched = 0;
  for (const token of quoteTokens) {
    if (sourceTokenSet.has(token)) {
      matched += 1;
    }
  }
  const ratio = matched / quoteTokens.length;
  return matched >= 3 && ratio >= 0.55;
}

export function getQuestionCitedPages(
  question: Pick<ObjectiveQuestion, 'sourcePageNumber' | 'sourcePageNumbers'> | Pick<TheoryQuestion, 'sourcePageNumbers'>,
): number[] {
  const list: number[] = [];
  const seen = new Set<number>();
  const rawList =
    'sourcePageNumbers' in question && Array.isArray(question.sourcePageNumbers)
      ? question.sourcePageNumbers
      : [];
  for (const n of rawList) {
    if (Number.isInteger(n) && n > 0 && !seen.has(n)) {
      seen.add(n);
      list.push(n);
    }
  }
  if (
    'sourcePageNumber' in question &&
    typeof question.sourcePageNumber === 'number' &&
    Number.isInteger(question.sourcePageNumber) &&
    question.sourcePageNumber > 0 &&
    !seen.has(question.sourcePageNumber)
  ) {
    seen.add(question.sourcePageNumber);
    list.push(question.sourcePageNumber);
  }
  return list.sort((a, b) => a - b);
}

export function validateVerificationRequest(
  body: unknown,
): VerificationRequestValidationResult {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: 'Verification request payload must be a JSON object.' };
  }

  const raw = body as Record<string, unknown>;
  const userId = typeof raw.userId === 'string' ? raw.userId.trim() : '';
  const questionSetId =
    typeof raw.questionSetId === 'string' ? raw.questionSetId.trim() : '';
  const documentId = typeof raw.documentId === 'string' ? raw.documentId.trim() : '';
  const documentTitle =
    typeof raw.documentTitle === 'string' ? raw.documentTitle.trim() : '';
  const mode = raw.mode === 'single' ? 'single' : raw.mode === 'set' ? 'set' : null;
  const targetQuestionId =
    typeof raw.targetQuestionId === 'string' && raw.targetQuestionId.trim()
      ? raw.targetQuestionId.trim()
      : undefined;

  if (!userId) {
    return { valid: false, error: 'Authenticated or preview student ID is required.' };
  }
  if (!questionSetId) {
    return { valid: false, error: 'Question set ID is required for verification.' };
  }
  if (!documentId || !documentTitle) {
    return { valid: false, error: 'Source document reference is required.' };
  }
  if (!mode) {
    return { valid: false, error: 'Verification mode must be "set" or "single".' };
  }
  if (mode === 'single' && !targetQuestionId) {
    return { valid: false, error: 'targetQuestionId is required when mode is "single".' };
  }

  const pages: ExtractedPdfPage[] = [];
  if (Array.isArray(raw.pages)) {
    for (const entry of raw.pages) {
      if (!entry || typeof entry !== 'object') {
        return { valid: false, error: 'Extracted page entries must be valid objects.' };
      }
      const p = entry as Record<string, unknown>;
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
  }
  pages.sort((a, b) => a.pageNumber - b.pageNumber);

  const objectiveQuestions = Array.isArray(raw.objectiveQuestions)
    ? (raw.objectiveQuestions.filter((q) => Boolean(q && typeof q === 'object')) as ObjectiveQuestion[])
    : [];
  const theoryQuestions = Array.isArray(raw.theoryQuestions)
    ? (raw.theoryQuestions.filter((q) => Boolean(q && typeof q === 'object')) as TheoryQuestion[])
    : [];

  if (objectiveQuestions.length === 0 && theoryQuestions.length === 0) {
    return {
      valid: false,
      error: 'At least one objective or theory question is required for verification.',
    };
  }

  if (mode === 'single') {
    const found =
      objectiveQuestions.some((q) => q.id === targetQuestionId) ||
      theoryQuestions.some((q) => q.id === targetQuestionId);
    if (!found) {
      return {
        valid: false,
        error: `Target question "${targetQuestionId}" was not found in the submitted set.`,
      };
    }
  }

  return {
    valid: true,
    normalized: {
      userId,
      questionSetId,
      documentId,
      documentTitle,
      pages,
      mode,
      targetQuestionId,
      objectiveQuestions,
      theoryQuestions,
    },
  };
}

export function selectVerificationTargets(
  payload: VerificationRequestPayload,
): TargetQuestionItem[] {
  const targets: TargetQuestionItem[] = [];

  for (const q of payload.objectiveQuestions) {
    if (payload.mode === 'single' && q.id !== payload.targetQuestionId) continue;
    targets.push({
      kind: 'obj',
      id: q.id,
      obj: q,
      citedPages: getQuestionCitedPages(q),
    });
  }

  for (const q of payload.theoryQuestions) {
    if (payload.mode === 'single' && q.id !== payload.targetQuestionId) continue;
    targets.push({
      kind: 'theory',
      id: q.id,
      theory: q,
      citedPages: getQuestionCitedPages(q),
    });
  }

  return targets;
}

/**
 * Groups questions into token-bounded batches paired with their cited extracted pages
 * (plus fallback extractable pages when a question cites a missing/invalid page so
 * Gemini can check if another page actually supports it).
 */
export function buildVerificationBatches(
  targets: TargetQuestionItem[],
  pages: ExtractedPdfPage[],
  maxBatchChars: number = 14_000,
): VerificationBatch[] {
  const extractablePages = pages.filter((p) => p.hasExtractableText && p.text.trim().length > 0);
  const pageMap = new Map<number, ExtractedPdfPage>();
  for (const p of extractablePages) {
    pageMap.set(p.pageNumber, p);
  }

  const MAX_ITEMS_PER_BATCH = 4;
  const batches: VerificationBatch[] = [];

  let currentItems: TargetQuestionItem[] = [];
  const currentPageNumbers = new Set<number>();
  let currentChars = 0;

  const flush = () => {
    if (currentItems.length === 0) return;
    const batchPages = Array.from(currentPageNumbers)
      .sort((a, b) => a - b)
      .map((n) => pageMap.get(n))
      .filter((p): p is ExtractedPdfPage => Boolean(p));

    batches.push({
      batchIndex: batches.length,
      items: currentItems,
      pages: batchPages,
      characterCount: currentChars,
    });
    currentItems = [];
    currentPageNumbers.clear();
    currentChars = 0;
  };

  for (const item of targets) {
    const neededPageNums = new Set<number>();
    for (const pNum of item.citedPages) {
      if (pageMap.has(pNum)) {
        neededPageNums.add(pNum);
      }
    }
    // If cited pages don't exist in the document, include up to 3 leading extractable pages
    // within budget so verification can report accurate page mismatch or alternative evidence.
    if (neededPageNums.size === 0) {
      for (const fallback of extractablePages.slice(0, 3)) {
        neededPageNums.add(fallback.pageNumber);
      }
    }

    let deltaChars = 0;
    for (const pNum of neededPageNums) {
      if (!currentPageNumbers.has(pNum)) {
        deltaChars += pageMap.get(pNum)?.characterCount ?? 0;
      }
    }

    if (
      currentItems.length > 0 &&
      (currentItems.length >= MAX_ITEMS_PER_BATCH ||
        currentChars + deltaChars > maxBatchChars)
    ) {
      flush();
    }

    currentItems.push(item);
    for (const pNum of neededPageNums) {
      if (!currentPageNumbers.has(pNum)) {
        currentPageNumbers.add(pNum);
        currentChars += Math.min(pageMap.get(pNum)?.characterCount ?? 0, maxBatchChars);
      }
    }
  }

  flush();
  return batches;
}

export function checkTheoryMarkingConsistency(question: TheoryQuestion): {
  consistent: boolean;
  reason?: string;
} {
  if (!Array.isArray(question.markingGuide) || question.markingGuide.length === 0) {
    return {
      consistent: false,
      reason: 'Suggested marking guide is empty and cannot verify mark totals.',
    };
  }
  const guideSum = question.markingGuide.reduce(
    (sum, item) => sum + (Number.isInteger(item.marks) ? item.marks : 0),
    0,
  );
  if (guideSum !== question.marks) {
    return {
      consistent: false,
      reason: `Marking guide criteria sum (${guideSum}) does not equal total question marks (${question.marks}).`,
    };
  }
  if (question.questionType === 'structured') {
    if (!Array.isArray(question.subsections) || question.subsections.length < 2) {
      return {
        consistent: false,
        reason: 'Structured question requires at least two labeled subsections.',
      };
    }
    const subSum = question.subsections.reduce(
      (sum, sub) => sum + (Number.isInteger(sub.marks) ? sub.marks : 0),
      0,
    );
    if (subSum !== question.marks) {
      return {
        consistent: false,
        reason: `Subsection marks sum (${subSum}) does not equal total question marks (${question.marks}).`,
      };
    }
  }
  return { consistent: true };
}

export function buildVerificationFailureRecord(input: {
  documentName: string;
  citedPages: number[];
  model: string;
  reason: string;
  verifiedAt?: string;
}): QuestionVerificationRecord {
  return {
    status: 'VERIFICATION_FAILED',
    verifiedAt: input.verifiedAt ?? new Date().toISOString(),
    model: input.model,
    summary: input.reason,
    warnings: [input.reason],
    evidence: {
      documentName: input.documentName,
      pageNumbers: input.citedPages,
      excerpt: '',
      verifiedAgainstPages: false,
    },
  };
}

function normalizeBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function normalizeWarnings(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function validateProposedPages(
  rawPages: unknown,
  extractablePageSet: Set<number>,
): number[] | undefined {
  if (!Array.isArray(rawPages)) return undefined;
  const valid = Array.from(
    new Set(
      rawPages
        .map(Number)
        .filter((n) => Number.isInteger(n) && extractablePageSet.has(n)),
    ),
  ).sort((a, b) => a - b);
  return valid.length > 0 ? valid : undefined;
}

function sanitizeProposedObjCorrection(
  raw: unknown,
  question: ObjectiveQuestion,
  extractablePageSet: Set<number>,
): ProposedObjCorrection | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rec = raw as Record<string, unknown>;
  const rationale = typeof rec.rationale === 'string' ? rec.rationale.trim() : '';
  const correctAnswerRaw =
    typeof rec.correctAnswer === 'string' ? rec.correctAnswer.trim().toUpperCase() : '';
  const correctAnswer = ALLOWED_OPTION_KEYS.includes(correctAnswerRaw as AnswerOptionKey)
    ? (correctAnswerRaw as AnswerOptionKey)
    : undefined;
  const explanation =
    typeof rec.explanation === 'string' && rec.explanation.trim().length >= 12
      ? rec.explanation.trim()
      : undefined;
  const sourcePageNumbers = validateProposedPages(rec.sourcePageNumbers, extractablePageSet);
  const sourceExcerpt =
    typeof rec.sourceExcerpt === 'string' && rec.sourceExcerpt.trim().length >= 10
      ? rec.sourceExcerpt.trim().slice(0, 320)
      : undefined;

  const hasDiff =
    (correctAnswer && correctAnswer !== question.correctAnswer) ||
    (explanation && explanation !== question.explanation) ||
    Boolean(sourcePageNumbers) ||
    Boolean(sourceExcerpt);

  if (!hasDiff) return undefined;

  return {
    correctAnswer,
    explanation,
    sourcePageNumbers,
    sourceExcerpt,
    rationale:
      rationale ||
      'Proposed update aligns the answer, explanation, and cited source pages with extracted evidence.',
  };
}

function sanitizeMarkingGuideCandidate(
  raw: unknown,
  expectedMarks: number,
): TheoryMarkingBreakdownItem[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const items: TheoryMarkingBreakdownItem[] = [];
  let sum = 0;
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') return undefined;
    const rec = entry as { criterion?: unknown; marks?: unknown };
    const criterion = typeof rec.criterion === 'string' ? rec.criterion.trim() : '';
    const marks = Number(rec.marks);
    if (!criterion || !Number.isInteger(marks) || marks <= 0) return undefined;
    items.push({ criterion, marks });
    sum += marks;
  }
  return sum === expectedMarks ? items : undefined;
}

function sanitizeSubsectionsCandidate(
  raw: unknown,
  expectedMarks: number,
): TheorySubsection[] | undefined {
  if (!Array.isArray(raw) || raw.length < 2) return undefined;
  const out: TheorySubsection[] = [];
  let sum = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') return undefined;
    const rec = entry as Record<string, unknown>;
    const label =
      typeof rec.label === 'string' && rec.label.trim()
        ? rec.label.trim().replace(/[().:\s]/g, '').toLowerCase()
        : String.fromCharCode(97 + i);
    const prompt = typeof rec.prompt === 'string' ? rec.prompt.trim() : '';
    const marks = Number(rec.marks);
    const modelAnswer = typeof rec.modelAnswer === 'string' ? rec.modelAnswer.trim() : '';
    const keyPoints = Array.isArray(rec.keyPoints)
      ? rec.keyPoints
          .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
          .map((k) => k.trim())
      : [];
    if (!prompt || !Number.isInteger(marks) || marks <= 0 || modelAnswer.length < 15 || keyPoints.length === 0) {
      return undefined;
    }
    out.push({ label, prompt, marks, modelAnswer, keyPoints });
    sum += marks;
  }
  return sum === expectedMarks ? out : undefined;
}

function sanitizeProposedTheoryCorrection(
  raw: unknown,
  question: TheoryQuestion,
  extractablePageSet: Set<number>,
): ProposedTheoryCorrection | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rec = raw as Record<string, unknown>;
  const rationale = typeof rec.rationale === 'string' ? rec.rationale.trim() : '';
  const modelAnswer =
    typeof rec.modelAnswer === 'string' && rec.modelAnswer.trim().length >= 20
      ? rec.modelAnswer.trim()
      : undefined;
  const keyPoints = Array.isArray(rec.keyPoints)
    ? rec.keyPoints
        .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
        .map((k) => k.trim())
    : undefined;
  const markingGuide = sanitizeMarkingGuideCandidate(rec.markingGuide, question.marks);
  const subsections =
    question.questionType === 'structured'
      ? sanitizeSubsectionsCandidate(rec.subsections, question.marks)
      : undefined;
  const sourcePageNumbers = validateProposedPages(rec.sourcePageNumbers, extractablePageSet);
  const sourceExcerpt =
    typeof rec.sourceExcerpt === 'string' && rec.sourceExcerpt.trim().length >= 10
      ? rec.sourceExcerpt.trim().slice(0, 320)
      : undefined;

  const hasDiff =
    Boolean(modelAnswer && modelAnswer !== question.modelAnswer) ||
    Boolean(keyPoints && keyPoints.length >= 2) ||
    Boolean(markingGuide) ||
    Boolean(subsections) ||
    Boolean(sourcePageNumbers) ||
    Boolean(sourceExcerpt);

  if (!hasDiff) return undefined;

  return {
    modelAnswer,
    keyPoints: keyPoints && keyPoints.length >= 2 ? keyPoints : undefined,
    markingGuide,
    subsections,
    sourcePageNumbers,
    sourceExcerpt,
    rationale:
      rationale ||
      'Proposed revision tightens alignment between the model answer, marking points, and extracted source text.',
  };
}

export function validateAndNormalizeVerificationPayload(input: {
  rawText: string;
  items: TargetQuestionItem[];
  pageTextByNumber: Map<number, string>;
  documentName: string;
  model: string;
  verifiedAt?: string;
}): VerificationPayloadParseResult {
  if (!input.rawText || !input.rawText.trim()) {
    throw new Error('Gemini returned an empty verification payload.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripMarkdownJsonFence(input.rawText));
  } catch {
    throw new Error('Gemini returned malformed JSON during verification.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Verification JSON must be an object containing a results array.');
  }

  const record = parsed as Record<string, unknown>;
  if (!Array.isArray(record.results)) {
    throw new Error('Verification JSON is missing the required results array.');
  }

  const verifiedAt = input.verifiedAt ?? new Date().toISOString();
  const extractablePageSet = new Set<number>();
  for (const [pageNum, text] of input.pageTextByNumber.entries()) {
    if (text.trim().length > 0) {
      extractablePageSet.add(pageNum);
    }
  }

  const rawById = new Map<string, Record<string, unknown>>();
  for (const rawItem of record.results) {
    if (rawItem && typeof rawItem === 'object') {
      const rec = rawItem as Record<string, unknown>;
      const qId = typeof rec.questionId === 'string' ? rec.questionId.trim() : '';
      if (qId) {
        rawById.set(qId, rec);
      }
    }
  }

  const byQuestionId = new Map<string, QuestionVerificationRecord>();
  let malformedItemCount = 0;

  for (const target of input.items) {
    const rawCandidate = rawById.get(target.id);
    if (!rawCandidate) {
      malformedItemCount += 1;
      byQuestionId.set(
        target.id,
        buildVerificationFailureRecord({
          documentName: input.documentName,
          citedPages: target.citedPages,
          model: input.model,
          reason: 'Verification response omitted this question. Original content was preserved.',
          verifiedAt,
        }),
      );
      continue;
    }

    const rawStatus =
      typeof rawCandidate.status === 'string' ? rawCandidate.status.trim().toUpperCase() : '';
    if (!ALLOWED_VERIFICATION_STATUSES.includes(rawStatus as VerificationStatus)) {
      malformedItemCount += 1;
      byQuestionId.set(
        target.id,
        buildVerificationFailureRecord({
          documentName: input.documentName,
          citedPages: target.citedPages,
          model: input.model,
          reason: `Malformed verification status "${rawStatus || 'empty'}" returned. Original content was preserved.`,
          verifiedAt,
        }),
      );
      continue;
    }

    let finalStatus = rawStatus as VerificationStatus;
    const warnings = normalizeWarnings(rawCandidate.warnings);
    let summary =
      typeof rawCandidate.summary === 'string' && rawCandidate.summary.trim().length > 0
        ? rawCandidate.summary.trim()
        : '';

    const originalCitedPagesValid =
      target.citedPages.length > 0 &&
      target.citedPages.every((p) => extractablePageSet.has(p));

    if (target.citedPages.length === 0) {
      warnings.push('Original question lacks a cited page number from the extracted document.');
    } else if (!originalCitedPagesValid) {
      const invalidPages = target.citedPages.filter((p) => !extractablePageSet.has(p));
      warnings.push(
        `Original citation references page ${invalidPages.join(', ')}, which does not exist or has no extractable text in the uploaded PDF.`,
      );
    }

    const validEvidencePages =
      validateProposedPages(rawCandidate.evidencePageNumbers, extractablePageSet) ?? [];
    const rawEvidenceExcerpt =
      typeof rawCandidate.evidenceExcerpt === 'string'
        ? rawCandidate.evidenceExcerpt.trim().slice(0, 320)
        : '';

    const verifiedAgainstPages =
      validEvidencePages.length > 0 &&
      isQuoteGroundedInPages(
        rawEvidenceExcerpt,
        input.pageTextByNumber,
        validEvidencePages,
      );

    if (!verifiedAgainstPages) {
      warnings.push(
        validEvidencePages.length === 0
          ? 'No valid extracted document page could be verified as supporting evidence.'
          : 'Returned supporting quote could not be matched verbatim or closely to the cited extracted page text.',
      );
    }

    if (target.kind === 'obj' && target.obj) {
      const checksRaw = (rawCandidate.objChecks ?? {}) as Record<string, unknown>;
      const objChecks: ObjVerificationChecks = {
        answerSupportedBySource: normalizeBoolean(checksRaw.answerSupportedBySource, false),
        explanationAgreesWithAnswer: normalizeBoolean(checksRaw.explanationAgreesWithAnswer, false),
        singleDefensibleAnswer: normalizeBoolean(checksRaw.singleDefensibleAnswer, false),
        multiplePotentiallyCorrect: normalizeBoolean(checksRaw.multiplePotentiallyCorrect, false),
        introducesUnsupportedInfo: normalizeBoolean(checksRaw.introducesUnsupportedInfo, true),
      };

      if (!objChecks.answerSupportedBySource) {
        warnings.push('Selected correct option is not directly supported by the extracted source text.');
      }
      if (!objChecks.explanationAgreesWithAnswer) {
        warnings.push('The explanation does not cleanly agree with the selected correct option.');
      }
      if (objChecks.multiplePotentiallyCorrect || !objChecks.singleDefensibleAnswer) {
        warnings.push('More than one option may be defensible or the answer choice is ambiguous.');
      }
      if (objChecks.introducesUnsupportedInfo) {
        warnings.push('Question or explanation introduces information not found in the uploaded document.');
      }

      // Deterministic downgrade gate: never trust VERIFIED without full evidence & checks
      if (finalStatus !== 'VERIFICATION_FAILED') {
        const allObjChecksPass =
          objChecks.answerSupportedBySource &&
          objChecks.explanationAgreesWithAnswer &&
          objChecks.singleDefensibleAnswer &&
          !objChecks.multiplePotentiallyCorrect &&
          !objChecks.introducesUnsupportedInfo;

        if (!objChecks.answerSupportedBySource && validEvidencePages.length === 0) {
          finalStatus = 'UNSUPPORTED';
        } else if (!objChecks.answerSupportedBySource && finalStatus === 'VERIFIED') {
          finalStatus = 'UNSUPPORTED';
        } else if (!originalCitedPagesValid && validEvidencePages.length === 0) {
          finalStatus = 'UNSUPPORTED';
        } else if (!allObjChecksPass || !verifiedAgainstPages || !originalCitedPagesValid) {
          if (finalStatus === 'VERIFIED') {
            finalStatus =
              !objChecks.answerSupportedBySource || !verifiedAgainstPages && validEvidencePages.length === 0
                ? 'UNSUPPORTED'
                : 'NEEDS_REVIEW';
          }
        }
      }

      const proposedObjCorrection =
        finalStatus === 'NEEDS_REVIEW' || finalStatus === 'UNSUPPORTED'
          ? sanitizeProposedObjCorrection(
              rawCandidate.proposedCorrection,
              target.obj,
              extractablePageSet,
            )
          : undefined;

      if (!summary) {
        summary =
          finalStatus === 'VERIFIED'
            ? `Answer (${target.obj.correctAnswer}) and explanation are supported by identifiable evidence on page ${validEvidencePages.join(', ')}.`
            : finalStatus === 'UNSUPPORTED'
              ? 'The extracted document does not adequately support this answer or its cited reference.'
              : finalStatus === 'VERIFICATION_FAILED'
                ? 'Verification could not be completed reliably.'
                : 'Review recommended before relying on this question for exam revision.';
      }

      byQuestionId.set(target.id, {
        status: finalStatus,
        verifiedAt,
        model: input.model,
        summary,
        warnings,
        evidence: {
          documentName: input.documentName,
          pageNumbers: validEvidencePages.length > 0 ? validEvidencePages : target.citedPages,
          excerpt: verifiedAgainstPages ? rawEvidenceExcerpt : '',
          verifiedAgainstPages,
        },
        objChecks,
        proposedObjCorrection,
        correctionState: proposedObjCorrection ? 'pending' : undefined,
      });
    } else if (target.kind === 'theory' && target.theory) {
      const checksRaw = (rawCandidate.theoryChecks ?? {}) as Record<string, unknown>;
      const deterministicMarks = checkTheoryMarkingConsistency(target.theory);
      const theoryChecks: TheoryVerificationChecks = {
        modelAnswerSupported: normalizeBoolean(checksRaw.modelAnswerSupported, false),
        markingPointsCorrespond: normalizeBoolean(checksRaw.markingPointsCorrespond, false),
        coversImportantSourceInfo: normalizeBoolean(checksRaw.coversImportantSourceInfo, false),
        markingAllocationConsistent:
          deterministicMarks.consistent &&
          normalizeBoolean(checksRaw.markingAllocationConsistent, true),
        containsUnsupportedStatements: normalizeBoolean(checksRaw.containsUnsupportedStatements, true),
      };

      if (!deterministicMarks.consistent && deterministicMarks.reason) {
        warnings.push(deterministicMarks.reason);
      } else if (!theoryChecks.markingAllocationConsistent) {
        warnings.push('Suggested marking allocation is internally inconsistent with the question prompt.');
      }
      if (!theoryChecks.modelAnswerSupported) {
        warnings.push('Model answer is not adequately supported by the uploaded source pages.');
      }
      if (!theoryChecks.markingPointsCorrespond) {
        warnings.push('One or more marking points do not correspond cleanly to the question requirements.');
      }
      if (!theoryChecks.coversImportantSourceInfo) {
        warnings.push('Model answer omits key source details from the cited pages.');
      }
      if (theoryChecks.containsUnsupportedStatements) {
        warnings.push('Model answer contains statements not grounded in the uploaded material.');
      }

      if (finalStatus !== 'VERIFICATION_FAILED') {
        const allTheoryChecksPass =
          theoryChecks.modelAnswerSupported &&
          theoryChecks.markingPointsCorrespond &&
          theoryChecks.coversImportantSourceInfo &&
          theoryChecks.markingAllocationConsistent &&
          !theoryChecks.containsUnsupportedStatements;

        if (!theoryChecks.modelAnswerSupported && validEvidencePages.length === 0) {
          finalStatus = 'UNSUPPORTED';
        } else if (!theoryChecks.modelAnswerSupported && finalStatus === 'VERIFIED') {
          finalStatus = 'UNSUPPORTED';
        } else if (!originalCitedPagesValid && validEvidencePages.length === 0) {
          finalStatus = 'UNSUPPORTED';
        } else if (!allTheoryChecksPass || !verifiedAgainstPages || !originalCitedPagesValid) {
          if (finalStatus === 'VERIFIED') {
            finalStatus =
              !theoryChecks.modelAnswerSupported || (!verifiedAgainstPages && validEvidencePages.length === 0)
                ? 'UNSUPPORTED'
                : 'NEEDS_REVIEW';
          }
        }
      }

      const proposedTheoryCorrection =
        finalStatus === 'NEEDS_REVIEW' || finalStatus === 'UNSUPPORTED'
          ? sanitizeProposedTheoryCorrection(
              rawCandidate.proposedCorrection,
              target.theory,
              extractablePageSet,
            )
          : undefined;

      if (!summary) {
        summary =
          finalStatus === 'VERIFIED'
            ? `Model answer, marking points, and mark breakdown align with source page${validEvidencePages.length === 1 ? '' : 's'} ${validEvidencePages.join(', ')}.`
            : finalStatus === 'UNSUPPORTED'
              ? 'The extracted document does not adequately support the model answer or cited pages.'
              : finalStatus === 'VERIFICATION_FAILED'
                ? 'Verification could not be completed reliably.'
                : 'Review recommended for unsupported statements, missing details, or marking consistency.';
      }

      byQuestionId.set(target.id, {
        status: finalStatus,
        verifiedAt,
        model: input.model,
        summary,
        warnings,
        evidence: {
          documentName: input.documentName,
          pageNumbers: validEvidencePages.length > 0 ? validEvidencePages : target.citedPages,
          excerpt: verifiedAgainstPages ? rawEvidenceExcerpt : '',
          verifiedAgainstPages,
        },
        theoryChecks,
        proposedTheoryCorrection,
        correctionState: proposedTheoryCorrection ? 'pending' : undefined,
      });
    }
  }

  return {
    byQuestionId,
    malformedItemCount,
  };
}
