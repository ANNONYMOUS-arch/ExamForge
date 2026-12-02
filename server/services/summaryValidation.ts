import type {
  ExtractedPdfPage,
  SummaryComparisonItem,
  SummaryConsolidationOutput,
  SummaryDefinitionItem,
  SummaryExampleItem,
  SummaryFormat,
  SummaryFormulaItem,
  SummaryFormulaPreservationReport,
  SummaryGenerationConfig,
  SummaryLength,
  SummaryProcessItem,
  SummaryRecord,
  SummarySectionDescriptor,
  SummarySectionOutput,
} from '../../src/types/domain';
import {
  DEFAULT_SUMMARY_SECTION_MAX_CHARS,
  detectDocumentSections,
  extractFormulaCandidates,
  THIN_SECTION_CHAR_THRESHOLD,
} from '../../src/utils/summaryStructure';
import type { ServerUsageLimits } from '../config/usageLimits';
import { isQuoteGroundedInPages } from './verificationValidation';

export const ALLOWED_SUMMARY_FORMATS: readonly SummaryFormat[] = [
  'quick',
  'detailed',
  'chapter_by_chapter',
  'revision_notes',
  'simplified',
];

export const ALLOWED_SUMMARY_LENGTHS: readonly SummaryLength[] = [
  'short',
  'medium',
  'detailed',
];

export const MAX_SUMMARY_INPUT_PAGES = 500;
export const MAX_SUMMARY_INPUT_CHARS = 2_000_000;

export interface SummaryRequestValidationResult {
  valid: boolean;
  error?: string;
  httpStatus?: number;
  normalized?: {
    userId: string;
    documentId: string;
    documentTitle: string;
    sourceFileName?: string;
    courseCode: string;
    courseName: string;
    pages: ExtractedPdfPage[];
    config: SummaryGenerationConfig;
  };
}

export interface DocumentAnalysisPlan {
  detectedSections: SummarySectionDescriptor[];
  sectionsToProcess: SummarySectionDescriptor[];
  omittedSections: SummarySectionDescriptor[];
  omissionReason?: string;
  sourceFormulaCandidates: string[];
  sectionFormulaCandidates: Record<string, string[]>;
}

function stripMarkdownJsonFence(rawText: string): string {
  const trimmed = rawText.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

function normalizeStringArray(raw: unknown, maxItems = 12): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

function filterValidPages(
  rawPages: unknown,
  extractablePageSet: Set<number>,
  fallbackPages: number[],
): { pageNumbers: number[]; hadInvalidReference: boolean } {
  if (!Array.isArray(rawPages) || rawPages.length === 0) {
    return { pageNumbers: [...fallbackPages], hadInvalidReference: false };
  }
  const valid: number[] = [];
  const seen = new Set<number>();
  let hadInvalidReference = false;

  for (const rawNum of rawPages) {
    const n = Number(rawNum);
    if (Number.isInteger(n) && extractablePageSet.has(n)) {
      if (!seen.has(n)) {
        seen.add(n);
        valid.push(n);
      }
    } else if (rawNum !== undefined && rawNum !== null && String(rawNum).trim() !== '') {
      hadInvalidReference = true;
    }
  }

  valid.sort((a, b) => a - b);
  return {
    pageNumbers: valid.length > 0 ? valid : [...fallbackPages],
    hadInvalidReference,
  };
}

export function validateSummaryGenerationRequest(
  body: unknown,
): SummaryRequestValidationResult {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: 'Summary generation payload must be a JSON object.' };
  }

  const raw = body as Record<string, unknown>;
  const userId = typeof raw.userId === 'string' ? raw.userId.trim() : '';
  const documentId = typeof raw.documentId === 'string' ? raw.documentId.trim() : '';
  const documentTitle = typeof raw.documentTitle === 'string' ? raw.documentTitle.trim() : '';
  const sourceFileName =
    typeof raw.sourceFileName === 'string' && raw.sourceFileName.trim()
      ? raw.sourceFileName.trim()
      : undefined;
  const courseCode =
    typeof raw.courseCode === 'string' && raw.courseCode.trim()
      ? raw.courseCode.trim()
      : 'COURSE';
  const courseName =
    typeof raw.courseName === 'string' && raw.courseName.trim()
      ? raw.courseName.trim()
      : documentTitle;

  if (!userId) {
    return { valid: false, error: 'Authenticated or preview student ID is required.' };
  }
  if (!documentId || !documentTitle) {
    return { valid: false, error: 'Source document ID and title are required.' };
  }

  if (!Array.isArray(raw.pages) || raw.pages.length === 0) {
    return {
      valid: false,
      error:
        'This document has no extracted pages. Upload and extract a text-based PDF before generating a Smart Summary.',
    };
  }

  if (raw.pages.length > MAX_SUMMARY_INPUT_PAGES) {
    return {
      valid: false,
      httpStatus: 413,
      error: `Document exceeds the maximum of ${MAX_SUMMARY_INPUT_PAGES} pages per summary request.`,
    };
  }

  const pages: ExtractedPdfPage[] = [];
  for (const entry of raw.pages) {
    if (!entry || typeof entry !== 'object') {
      return { valid: false, error: 'Extracted page entries must be valid objects.' };
    }
    const p = entry as Record<string, unknown>;
    const pageNumber = Number(p.pageNumber);
    const text = typeof p.text === 'string' ? p.text.trim() : '';
    if (!Number.isInteger(pageNumber) || pageNumber <= 0) {
      return {
        valid: false,
        error: 'Every extracted page must have a valid positive integer pageNumber.',
      };
    }
    pages.push({
      pageNumber,
      text,
      characterCount: text.length,
      wordCount: typeof p.wordCount === 'number' ? p.wordCount : text ? text.split(/\s+/).length : 0,
      hasExtractableText: text.length > 0,
    });
  }
  pages.sort((a, b) => a.pageNumber - b.pageNumber);

  const extractablePages = pages.filter((p) => p.hasExtractableText && p.text.length > 0);
  if (extractablePages.length === 0) {
    return {
      valid: false,
      error:
        'No extractable text was found in this PDF (it may be scanned or image-only). OCR is not supported.',
    };
  }

  const totalExtractableChars = extractablePages.reduce((sum, p) => sum + p.characterCount, 0);
  if (totalExtractableChars > MAX_SUMMARY_INPUT_CHARS) {
    return {
      valid: false,
      httpStatus: 413,
      error: `Extracted PDF text (${totalExtractableChars.toLocaleString()} characters) exceeds the maximum summary payload limit of ${MAX_SUMMARY_INPUT_CHARS.toLocaleString()} characters.`,
    };
  }
  if (totalExtractableChars < 40) {
    return {
      valid: false,
      error:
        'Extracted PDF content is too brief (fewer than 40 characters) to produce a reliable academic summary.',
    };
  }

  const rawConfig = (raw.config ?? {}) as Record<string, unknown>;
  const format = ALLOWED_SUMMARY_FORMATS.includes(rawConfig.format as SummaryFormat)
    ? (rawConfig.format as SummaryFormat)
    : null;
  if (!format) {
    return {
      valid: false,
      error: `Invalid summary format. Choose one of: ${ALLOWED_SUMMARY_FORMATS.join(', ')}.`,
    };
  }

  const length = ALLOWED_SUMMARY_LENGTHS.includes(rawConfig.length as SummaryLength)
    ? (rawConfig.length as SummaryLength)
    : null;
  if (!length) {
    return {
      valid: false,
      error: `Invalid summary length. Choose one of: ${ALLOWED_SUMMARY_LENGTHS.join(', ')}.`,
    };
  }

  const targetSectionId =
    typeof rawConfig.targetSectionId === 'string' && rawConfig.targetSectionId.trim()
      ? rawConfig.targetSectionId.trim()
      : 'all';

  const config: SummaryGenerationConfig = {
    format,
    length,
    targetSectionId,
    includeDefinitions: rawConfig.includeDefinitions !== false,
    includeFormulas: rawConfig.includeFormulas !== false,
    includeExamples: rawConfig.includeExamples !== false,
    includeRevisionPoints: rawConfig.includeRevisionPoints !== false,
  };

  return {
    valid: true,
    normalized: {
      userId,
      documentId,
      documentTitle,
      sourceFileName,
      courseCode,
      courseName,
      pages,
      config,
    },
  };
}

/**
 * Stage 1: Analyze extracted pages, resolve chapter/section targets, enforce section limits,
 * and identify mathematical formulas from source text so Stage 4 can audit preservation.
 */
export function analyzeDocumentStructureForSummary(input: {
  pages: ExtractedPdfPage[];
  config: SummaryGenerationConfig;
  limits: ServerUsageLimits;
  maxCharsPerSection?: number;
}): { valid: boolean; error?: string; plan?: DocumentAnalysisPlan } {
  const detectedSections = detectDocumentSections(
    input.pages,
    input.maxCharsPerSection ?? DEFAULT_SUMMARY_SECTION_MAX_CHARS,
  );

  if (detectedSections.length === 0) {
    return {
      valid: false,
      error: 'Unable to detect any extractable sections in this document.',
    };
  }

  let selectedSections = detectedSections;
  if (input.config.targetSectionId !== 'all') {
    const matched = detectedSections.find(
      (sec) => sec.sectionId === input.config.targetSectionId,
    );
    if (!matched) {
      return {
        valid: false,
        error: `Selected section "${input.config.targetSectionId}" does not exist in this document.`,
      };
    }
    selectedSections = [matched];
  }

  const maxSections = Math.max(1, input.limits.maxSummarySections);
  const sectionsToProcess = selectedSections.slice(0, maxSections);
  const omittedSections = selectedSections.slice(maxSections);

  const omissionReason =
    omittedSections.length > 0
      ? `${omittedSections.length} section${omittedSections.length === 1 ? ' was' : 's were'} omitted because the document exceeds the configured cap of ${maxSections} sections per summary.`
      : undefined;

  const targetPageSet = new Set<number>();
  for (const sec of sectionsToProcess) {
    for (const pNum of sec.pageNumbers) {
      targetPageSet.add(pNum);
    }
  }

  const pageFormulaMap = new Map<number, string[]>();
  const formulaSet = new Set<string>();
  const sourceFormulaCandidates: string[] = [];
  for (const page of input.pages) {
    if (!targetPageSet.has(page.pageNumber) || !page.hasExtractableText) continue;
    const pageCandidates = extractFormulaCandidates(page.text);
    pageFormulaMap.set(page.pageNumber, pageCandidates);
    for (const candidate of pageCandidates) {
      const key = candidate.replace(/\s+/g, '').toLowerCase();
      if (!formulaSet.has(key)) {
        formulaSet.add(key);
        sourceFormulaCandidates.push(candidate);
      }
    }
  }

  const sectionFormulaCandidates: Record<string, string[]> = {};
  for (const sec of sectionsToProcess) {
    if (!input.config.includeFormulas) {
      sectionFormulaCandidates[sec.sectionId] = [];
      continue;
    }
    const secSeen = new Set<string>();
    const secList: string[] = [];
    for (const pNum of sec.pageNumbers) {
      const candidates = pageFormulaMap.get(pNum) ?? [];
      for (const candidate of candidates) {
        const key = candidate.replace(/\s+/g, '').toLowerCase();
        if (!secSeen.has(key)) {
          secSeen.add(key);
          secList.push(candidate);
        }
      }
    }
    sectionFormulaCandidates[sec.sectionId] = secList;
  }

  return {
    valid: true,
    plan: {
      detectedSections,
      sectionsToProcess,
      omittedSections,
      omissionReason,
      sourceFormulaCandidates,
      sectionFormulaCandidates,
    },
  };
}

export function validateAndNormalizeSectionSummaryPayload(input: {
  rawText: string;
  section: SummarySectionDescriptor;
  documentTitle: string;
  pageTextByNumber: Map<number, string>;
  config: SummaryGenerationConfig;
}): {
  sectionOutput: SummarySectionOutput;
  warnings: string[];
} {
  if (!input.rawText || !input.rawText.trim()) {
    throw new Error(`Gemini returned an empty response for "${input.section.title}".`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripMarkdownJsonFence(input.rawText));
  } catch {
    throw new Error(`Gemini returned malformed JSON for section "${input.section.title}".`);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid section summary object returned for "${input.section.title}".`);
  }

  const rec = parsed as Record<string, unknown>;
  const warnings: string[] = [];
  const extractablePageSet = new Set<number>();
  for (const [pNum, text] of input.pageTextByNumber.entries()) {
    if (text.trim().length > 0) extractablePageSet.add(pNum);
  }

  const sectionOverview =
    typeof rec.sectionOverview === 'string' ? rec.sectionOverview.trim() : '';
  const importantExplanations = normalizeStringArray(rec.importantExplanations, 12);
  const keyPoints = normalizeStringArray(rec.keyPoints, 12);
  const explanatoryWordingNotes = normalizeStringArray(rec.explanatoryWordingNotes, 8);

  const combinedContentLength =
    sectionOverview.length +
    importantExplanations.join('').length +
    keyPoints.join('').length;

  if (
    (!sectionOverview &&
      importantExplanations.length === 0 &&
      keyPoints.length === 0) ||
    combinedContentLength < 10
  ) {
    throw new Error(
      `Gemini returned empty or insufficient summary content for section "${input.section.title}".`,
    );
  }

  const citedPageCheck = filterValidPages(
    rec.pageNumbers,
    extractablePageSet,
    input.section.pageNumbers,
  );
  if (citedPageCheck.hadInvalidReference) {
    warnings.push(
      `Section "${input.section.title}" included out-of-range page references that were filtered to extracted pages (${citedPageCheck.pageNumbers.join(', ')}).`,
    );
  }

  const definitions: SummaryDefinitionItem[] = [];
  if (input.config.includeDefinitions && Array.isArray(rec.definitions)) {
    for (const entry of rec.definitions) {
      if (!entry || typeof entry !== 'object') continue;
      const d = entry as Record<string, unknown>;
      const term = typeof d.term === 'string' ? d.term.trim() : '';
      const definition = typeof d.definition === 'string' ? d.definition.trim() : '';
      if (!term || !definition) continue;
      const pCheck = filterValidPages(d.pageNumbers, extractablePageSet, citedPageCheck.pageNumbers);
      definitions.push({
        term,
        definition,
        pageNumbers: pCheck.pageNumbers,
        sourceSupported: d.sourceSupported !== false,
      });
    }
  }

  const formulas: SummaryFormulaItem[] = [];
  if (input.config.includeFormulas && Array.isArray(rec.formulas)) {
    for (const entry of rec.formulas) {
      if (!entry || typeof entry !== 'object') continue;
      const f = entry as Record<string, unknown>;
      const name = typeof f.name === 'string' ? f.name.trim() : '';
      const expression = typeof f.expression === 'string' ? f.expression.trim() : '';
      const meaning = typeof f.meaning === 'string' ? f.meaning.trim() : '';
      if (!expression) continue;
      const pCheck = filterValidPages(f.pageNumbers, extractablePageSet, citedPageCheck.pageNumbers);
      formulas.push({
        name: name || 'Formula',
        expression,
        meaning,
        pageNumbers: pCheck.pageNumbers,
        preservedFromSource: true,
      });
    }
  }

  const processes: SummaryProcessItem[] = [];
  if (Array.isArray(rec.processes)) {
    for (const entry of rec.processes) {
      if (!entry || typeof entry !== 'object') continue;
      const pr = entry as Record<string, unknown>;
      const title = typeof pr.title === 'string' ? pr.title.trim() : '';
      const steps = normalizeStringArray(pr.steps, 10);
      if (!title || steps.length === 0) continue;
      const pCheck = filterValidPages(pr.pageNumbers, extractablePageSet, citedPageCheck.pageNumbers);
      processes.push({ title, steps, pageNumbers: pCheck.pageNumbers });
    }
  }

  const comparisons: SummaryComparisonItem[] = [];
  if (Array.isArray(rec.comparisons)) {
    for (const entry of rec.comparisons) {
      if (!entry || typeof entry !== 'object') continue;
      const c = entry as Record<string, unknown>;
      const topic = typeof c.topic === 'string' ? c.topic.trim() : '';
      const comparisonSummary =
        typeof c.comparisonSummary === 'string' ? c.comparisonSummary.trim() : '';
      if (!topic || !comparisonSummary) continue;
      const pCheck = filterValidPages(c.pageNumbers, extractablePageSet, citedPageCheck.pageNumbers);
      comparisons.push({ topic, comparisonSummary, pageNumbers: pCheck.pageNumbers });
    }
  }

  const examples: SummaryExampleItem[] = [];
  if (input.config.includeExamples && Array.isArray(rec.examples)) {
    for (const entry of rec.examples) {
      if (!entry || typeof entry !== 'object') continue;
      const ex = entry as Record<string, unknown>;
      const title = typeof ex.title === 'string' ? ex.title.trim() : '';
      const description = typeof ex.description === 'string' ? ex.description.trim() : '';
      if (!description) continue;
      const isIllustrative = ex.isIllustrative === true;
      const pCheck = isIllustrative
        ? { pageNumbers: [] as number[] }
        : filterValidPages(ex.pageNumbers, extractablePageSet, citedPageCheck.pageNumbers);
      examples.push({
        title: title || (isIllustrative ? 'Illustrative Example' : 'Source Example'),
        description,
        isIllustrative,
        pageNumbers: pCheck.pageNumbers,
      });
    }
  }

  const rawEvidenceExcerpts = normalizeStringArray(rec.sourceEvidenceExcerpts, 5);
  const groundedExcerpts = rawEvidenceExcerpts.filter((excerpt) =>
    isQuoteGroundedInPages(excerpt, input.pageTextByNumber, citedPageCheck.pageNumbers),
  );
  const evidenceVerifiedAgainstPages = groundedExcerpts.length > 0;
  if (rawEvidenceExcerpts.length > 0 && groundedExcerpts.length === 0) {
    warnings.push(
      `Evidence excerpts returned for "${input.section.title}" could not be matched closely to extracted pages (${citedPageCheck.pageNumbers.join(', ')}).`,
    );
  }

  const insufficientFlag =
    rec.insufficientContent === true ||
    input.section.characterCount < THIN_SECTION_CHAR_THRESHOLD;

  const insufficientReason =
    typeof rec.insufficientContentReason === 'string' && rec.insufficientContentReason.trim()
      ? rec.insufficientContentReason.trim()
      : insufficientFlag
        ? `Section "${input.section.title}" has limited extractable text (${input.section.characterCount} characters).`
        : undefined;

  if (insufficientFlag && insufficientReason) {
    warnings.push(insufficientReason);
  }

  const originalHeading =
    typeof rec.heading === 'string' && rec.heading.trim()
      ? rec.heading.trim()
      : input.section.title;

  return {
    sectionOutput: {
      sectionId: input.section.sectionId,
      index: input.section.index,
      originalHeading,
      sourceDocumentName: input.documentTitle,
      pageNumbers: citedPageCheck.pageNumbers,
      processingStatus: insufficientFlag ? 'insufficient_content' : 'completed',
      statusNote: insufficientReason,
      sectionOverview:
        sectionOverview || importantExplanations[0] || keyPoints[0] || input.section.title,
      importantExplanations,
      explanatoryWordingNotes,
      keyPoints,
      definitions,
      formulas,
      processes,
      comparisons,
      examples,
      sourceEvidenceExcerpts: groundedExcerpts,
      evidenceVerifiedAgainstPages,
    },
    warnings,
  };
}

export function validateAndNormalizeConsolidationPayload(input: {
  rawText: string;
  sections: SummarySectionOutput[];
  documentTitle: string;
  config: SummaryGenerationConfig;
}): SummaryConsolidationOutput {
  if (!input.rawText || !input.rawText.trim()) {
    throw new Error('Gemini returned an empty consolidation summary payload.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripMarkdownJsonFence(input.rawText));
  } catch {
    throw new Error('Gemini returned malformed JSON during summary consolidation.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Consolidated summary JSON must be an object.');
  }

  const rec = parsed as Record<string, unknown>;
  const mainSubject =
    typeof rec.mainSubject === 'string' && rec.mainSubject.trim()
      ? rec.mainSubject.trim()
      : input.documentTitle;
  const overview = typeof rec.overview === 'string' ? rec.overview.trim() : '';
  const centralIdeas = normalizeStringArray(rec.centralIdeas, 10);
  const conceptRelationships = normalizeStringArray(rec.conceptRelationships, 10);
  const majorConclusions = normalizeStringArray(rec.majorConclusions, 10);
  const revisionPoints = input.config.includeRevisionPoints
    ? normalizeStringArray(rec.revisionPoints, 14)
    : [];

  if (!overview && centralIdeas.length === 0) {
    throw new Error('Consolidated summary did not include an overview or central ideas.');
  }

  return {
    mainSubject,
    overview:
      overview ||
      input.sections
        .map((s) => s.sectionOverview)
        .filter(Boolean)
        .slice(0, 2)
        .join(' '),
    centralIdeas:
      centralIdeas.length > 0
        ? centralIdeas
        : input.sections.flatMap((s) => s.keyPoints).slice(0, 5),
    conceptRelationships,
    majorConclusions,
    revisionPoints,
  };
}

export function buildDeterministicFallbackConsolidation(
  sections: SummarySectionOutput[],
  documentTitle: string,
  config: SummaryGenerationConfig,
): SummaryConsolidationOutput {
  const activeSections = sections.filter(
    (s) => s.processingStatus === 'completed' || s.processingStatus === 'insufficient_content',
  );
  const overviewParts = activeSections
    .map((s) => s.sectionOverview)
    .filter(Boolean)
    .slice(0, 3);
  const keyPoints = activeSections.flatMap((s) => s.keyPoints);
  const explanations = activeSections.flatMap((s) => s.importantExplanations);
  const comparisonNotes = activeSections.flatMap((s) =>
    s.comparisons.map((c) => `${c.topic}: ${c.comparisonSummary}`),
  );
  const definitionPoints = activeSections.flatMap((s) =>
    s.definitions.map((d) => `${d.term}: ${d.definition}`),
  );

  const combinedRevision = Array.from(new Set([...keyPoints, ...definitionPoints])).slice(0, 8);

  return {
    mainSubject:
      activeSections.length === 1 && activeSections[0].originalHeading
        ? `${documentTitle} — ${activeSections[0].originalHeading}`
        : documentTitle,
    overview:
      overviewParts.join(' ') ||
      `Structured ${config.format.replace(/_/g, ' ')} compiled across ${activeSections.length} source section${activeSections.length === 1 ? '' : 's'}.`,
    centralIdeas:
      keyPoints.length > 0
        ? keyPoints.slice(0, 6)
        : explanations.slice(0, 4),
    conceptRelationships: comparisonNotes.slice(0, 6),
    majorConclusions:
      explanations.length > 0
        ? explanations.slice(-3)
        : keyPoints.slice(-3),
    revisionPoints: config.includeRevisionPoints ? combinedRevision : [],
  };
}

function normalizeFormulaForCompare(expr: string): string {
  return expr
    .replace(/[.,;:]+$/g, '')
    .replace(/\s+/g, '')
    .replace(/[′']/g, "'")
    .toLowerCase();
}

/**
 * Stage 4 Formula Preservation Check: verifies that key formulas detected in extracted source
 * pages appear intact in the summary output (formulas list or section explanations) when
 * formula extraction is enabled.
 */
export function checkFormulaPreservation(input: {
  sourceFormulaCandidates: string[];
  sections: SummarySectionOutput[];
  includeFormulas: boolean;
}): SummaryFormulaPreservationReport {
  const { sourceFormulaCandidates, sections, includeFormulas } = input;
  if (!includeFormulas || sourceFormulaCandidates.length === 0) {
    return {
      sourceFormulasDetected: sourceFormulaCandidates.length,
      preservedCount: 0,
      missingExpressions: [],
      warnings: [],
    };
  }

  const combinedOutputText = normalizeFormulaForCompare(
    sections
      .map((s) =>
        [
          s.sectionOverview,
          ...s.importantExplanations,
          ...s.keyPoints,
          ...s.formulas.map((f) => `${f.name}=${f.expression} ${f.expression}`),
        ].join(' '),
      )
      .join(' '),
  );

  let preservedCount = 0;
  const missingExpressions: string[] = [];

  for (const candidate of sourceFormulaCandidates) {
    const normCandidate = normalizeFormulaForCompare(candidate);
    const rhs = normCandidate.split(/=|<=|>=|≤|≥|≈|∝/).slice(1).join('=');
    const preserved =
      combinedOutputText.includes(normCandidate) ||
      (rhs.length >= 4 && combinedOutputText.includes(rhs));

    if (preserved) {
      preservedCount += 1;
    } else {
      missingExpressions.push(candidate);
    }
  }

  const warnings: string[] = [];
  if (missingExpressions.length > 0) {
    warnings.push(
      `${missingExpressions.length} formula${missingExpressions.length === 1 ? '' : 's'} detected in the source PDF (${missingExpressions.slice(0, 3).join('; ')}) did not appear verbatim in the summary output.`,
    );
  }

  return {
    sourceFormulasDetected: sourceFormulaCandidates.length,
    preservedCount,
    missingExpressions,
    warnings,
  };
}

export function validateAndFinalizeSummary(input: {
  summary: SummaryRecord;
  plan: DocumentAnalysisPlan;
  extractablePageSet: Set<number>;
  includeFormulas?: boolean;
}): SummaryRecord {
  const warnings = new Set<string>(input.summary.metadata.warnings);

  // Verify every cited page number on every section exists in extracted pages
  const sanitizedSections = input.summary.sections.map((section) => {
    if (section.processingStatus === 'omitted' || section.processingStatus === 'failed') {
      return section;
    }
    const invalidPages = section.pageNumbers.filter((p) => !input.extractablePageSet.has(p));
    if (invalidPages.length > 0) {
      warnings.add(
        `Removed unverified page citations (${invalidPages.join(', ')}) from section "${section.originalHeading}".`,
      );
    }
    const validPages = section.pageNumbers.filter((p) => input.extractablePageSet.has(p));
    return {
      ...section,
      pageNumbers: validPages,
    };
  });

  if (input.plan.omissionReason) {
    warnings.add(input.plan.omissionReason);
  }

  const formulaReport = checkFormulaPreservation({
    sourceFormulaCandidates: input.plan.sourceFormulaCandidates,
    sections: sanitizedSections,
    includeFormulas: input.includeFormulas ?? true,
  });
  for (const w of formulaReport.warnings) {
    warnings.add(w);
  }

  const hasFailuresOrOmissions =
    sanitizedSections.some(
      (s) => s.processingStatus === 'failed' || s.processingStatus === 'omitted',
    ) || input.plan.omittedSections.length > 0;

  return {
    ...input.summary,
    overallStatus: hasFailuresOrOmissions ? 'partial' : input.summary.overallStatus,
    sections: sanitizedSections,
    metadata: {
      ...input.summary.metadata,
      formulaPreservation: formulaReport,
      warnings: Array.from(warnings),
    },
  };
}
