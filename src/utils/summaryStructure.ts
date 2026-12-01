import type {
  ExtractedPdfPage,
  SummaryFormat,
  SummaryLength,
  SummarySectionDescriptor,
} from '../types/domain';

export const THIN_SECTION_CHAR_THRESHOLD = 60;
export const DEFAULT_SUMMARY_SECTION_MAX_CHARS = 14_000;

const HEADING_PATTERNS: RegExp[] = [
  /^(?:chapter|module|unit|lecture|part|lesson)\s+(?:[ivxlcdm]+|\d+)(?:[:.\s\-–—]+.+)?$/i,
  /^(?:section|sec\.)\s+\d+(?:\.\d+)*(?:[:.\s\-–—]+.+)?$/i,
  /^\d+(?:\.\d+){0,2}[.)]?\s+[A-Z][A-Za-z0-9 ,():&/\-–—]{3,80}$/,
];

function normalizeHeadingLine(line: string): string {
  return line.replace(/\s+/g, ' ').trim();
}

export function detectLeadingHeadingFromPageText(text: string): string | undefined {
  if (!text) return undefined;
  const candidateLines = text
    .split(/\n+/)
    .map(normalizeHeadingLine)
    .filter((line) => line.length >= 4 && line.length <= 105)
    .slice(0, 4);

  for (const line of candidateLines) {
    // Skip lines that look like full prose sentences ending with a period (except abbreviations/numbering)
    const looksLikeSentence = /[.!?]$/.test(line) && line.split(/\s+/).length > 10;
    if (looksLikeSentence) continue;

    for (const pattern of HEADING_PATTERNS) {
      if (pattern.test(line)) {
        return line;
      }
    }

    // All-caps academic section header (e.g. "PROCESS SCHEDULING ALGORITHMS")
    if (
      line.length >= 6 &&
      line.length <= 75 &&
      /^[A-Z0-9\s\-:&/()]+$/.test(line) &&
      /[A-Z]{3,}/.test(line) &&
      !/^PAGE\s+\d+$/i.test(line)
    ) {
      return line;
    }
  }

  return undefined;
}

/**
 * Stage 1 Document Analysis: inspects extracted pages in order, detects chapter/module/section
 * boundaries via leading headings while enforcing character-count chunk limits for long PDFs.
 */
export function detectDocumentSections(
  pages: ReadonlyArray<ExtractedPdfPage>,
  maxCharsPerSection: number = DEFAULT_SUMMARY_SECTION_MAX_CHARS,
): SummarySectionDescriptor[] {
  const orderedPages = [...pages]
    .filter((p) => p.hasExtractableText && p.text.trim().length > 0)
    .sort((a, b) => a.pageNumber - b.pageNumber);

  if (orderedPages.length === 0) {
    return [];
  }

  const boundedMaxChars = Math.max(2_000, maxCharsPerSection);
  const sections: SummarySectionDescriptor[] = [];

  let currentPages: ExtractedPdfPage[] = [];
  let currentChars = 0;
  let currentHeading: string | undefined;

  const flushSection = () => {
    if (currentPages.length === 0) return;
    const index = sections.length + 1;
    const startPage = currentPages[0].pageNumber;
    const endPage = currentPages[currentPages.length - 1].pageNumber;
    const pageNumbers = currentPages.map((p) => p.pageNumber);
    const title = currentHeading
      ? currentHeading
      : startPage === endPage
        ? `Section ${index} (Page ${startPage})`
        : `Section ${index} (Pages ${startPage}–${endPage})`;

    sections.push({
      sectionId: `sec-${index}-p${startPage}-${endPage}`,
      index,
      title,
      detectedHeading: currentHeading,
      startPage,
      endPage,
      pageNumbers,
      characterCount: currentChars,
      isThinContent: currentChars < THIN_SECTION_CHAR_THRESHOLD,
    });

    currentPages = [];
    currentChars = 0;
    currentHeading = undefined;
  };

  for (const page of orderedPages) {
    const pageHeading = detectLeadingHeadingFromPageText(page.text);
    const pageChars = page.text.trim().length;

    const startsNewHeading =
      Boolean(pageHeading) &&
      currentPages.length > 0 &&
      pageHeading !== currentHeading;

    const exceedsBudget =
      currentPages.length > 0 && currentChars + pageChars > boundedMaxChars;

    if (startsNewHeading || exceedsBudget) {
      flushSection();
    }

    if (currentPages.length === 0) {
      currentHeading = pageHeading;
    }

    currentPages.push(page);
    currentChars += pageChars;
  }

  flushSection();
  return sections;
}

export function extractFormulaCandidates(text: string): string[] {
  if (!text) return [];
  const candidates: string[] = [];
  const seen = new Set<string>();

  const segments = text
    .split(/\n+|(?<=[.;:])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 5 && s.length <= 180);

  // Match mathematical equations/expressions with compact symbolic LHS (no prose sentences)
  const lhsTerm = `[A-Za-z0-9ΔλμσρΩαβγθ∑∫√_^*()[\\]{}'′/.]{1,32}`;
  const equationRegex = new RegExp(
    `(?:${lhsTerm}(?:\\s*[+\\-*/]\\s*${lhsTerm})*)\\s*(?:=|<=|>=|≤|≥|≈|∝)\\s*[A-Za-z0-9ΔλμσρΩαβγθ∑∫√()[\\]{}.,+\\-*/^_ ]{1,80}`,
    'g',
  );

  for (const segment of segments) {
    const matches = segment.match(equationRegex);
    if (!matches) continue;

    for (const rawMatch of matches) {
      const cleaned = rawMatch
        .replace(/[.,;:]+$/, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (cleaned.length < 5) continue;

      const parts = cleaned.split(/=|<=|>=|≤|≥|≈|∝/);
      if (parts.length < 2) continue;
      const lhs = parts[0].trim();
      const rhs = parts.slice(1).join('=').trim();
      if (!lhs || !rhs) continue;

      // Require at least one mathematical cue (operator, digit, brackets, Greek/math symbol, or subscript)
      const hasMathCue = /[+\-*/^()[\]{}0-9ΔλμσρΩαβγθ∑∫√≤≥≈∝_]/.test(cleaned);
      if (!hasMathCue) continue;

      const key = cleaned.replace(/\s+/g, '').toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        candidates.push(cleaned);
      }
    }
  }

  return candidates;
}

export function formatSummaryFormatLabel(format: SummaryFormat): string {
  switch (format) {
    case 'quick':
      return 'Quick Summary';
    case 'detailed':
      return 'Detailed Summary';
    case 'chapter_by_chapter':
      return 'Chapter-by-Chapter Summary';
    case 'revision_notes':
      return 'Revision Notes';
    case 'simplified':
      return 'Simplified Explanation';
  }
}

export function formatSummaryLengthLabel(length: SummaryLength): string {
  switch (length) {
    case 'short':
      return 'Short';
    case 'medium':
      return 'Medium';
    case 'detailed':
      return 'Detailed';
  }
}
