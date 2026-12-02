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

const MATH_FUNCTION_NAMES = new Set([
  'sin',
  'cos',
  'tan',
  'sec',
  'csc',
  'cot',
  'arcsin',
  'arccos',
  'arctan',
  'sinh',
  'cosh',
  'tanh',
  'log',
  'ln',
  'exp',
  'sqrt',
  'abs',
  'max',
  'min',
  'lim',
  'det',
  'mod',
]);

const PROSE_STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'because',
  'been',
  'before',
  'being',
  'between',
  'but',
  'by',
  'can',
  'could',
  'did',
  'does',
  'during',
  'else',
  'for',
  'from',
  'gives',
  'had',
  'has',
  'have',
  'he',
  'her',
  'here',
  'his',
  'how',
  'if',
  'in',
  'into',
  'is',
  'it',
  'its',
  'may',
  'means',
  'might',
  'not',
  'note',
  'of',
  'on',
  'onto',
  'or',
  'our',
  'out',
  'over',
  'she',
  'should',
  'shows',
  'since',
  'so',
  'states',
  'than',
  'that',
  'the',
  'their',
  'them',
  'then',
  'there',
  'these',
  'they',
  'this',
  'those',
  'through',
  'to',
  'under',
  'upon',
  'use',
  'used',
  'using',
  'was',
  'we',
  'were',
  'what',
  'when',
  'where',
  'which',
  'while',
  'who',
  'why',
  'will',
  'with',
  'would',
  'yields',
]);

const BINARY_MATH_OP_CHARS = new Set(['+', '-', '\u2212', '*', '\u00D7', '\u00B7', '\u22C5', '/', '\u00F7', '^']);
const RELATION_OP_PATTERN = /^(?:<=|>=|=|≤|≥|≈|∝)$/;

function countChar(str: string, target: string): number {
  let count = 0;
  for (const ch of str) {
    if (ch === target) count += 1;
  }
  return count;
}

function stripUnmatchedLeadingOpeners(lhs: string): string {
  let out = lhs.trim();
  const pairs: Array<[string, string]> = [
    ['(', ')'],
    ['[', ']'],
    ['{', '}'],
  ];
  let changed = true;
  while (changed) {
    changed = false;
    for (const [open, close] of pairs) {
      if (out.startsWith(open) && countChar(out, open) > countChar(out, close)) {
        out = out.slice(1).trim();
        changed = true;
      }
    }
  }
  return out;
}

function tokenizeMathChunks(raw: string): string[] {
  const chunks: string[] = [];
  let current = '';
  let depth = 0;

  const flush = () => {
    if (current.length > 0) {
      chunks.push(current);
      current = '';
    }
  };

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];

    if (ch === '(' || ch === '[' || ch === '{') {
      depth += 1;
      current += ch;
      continue;
    }

    if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0) {
        flush();
        break;
      }
      depth -= 1;
      current += ch;
      continue;
    }

    if (depth === 0) {
      if (ch === ';' || ch === '!' || ch === '?' || ch === ',') {
        flush();
        break;
      }
      if (ch === '.') {
        const prev = i > 0 ? raw[i - 1] : '';
        const next = i + 1 < raw.length ? raw[i + 1] : '';
        if (!(/\d/.test(prev) && /\d/.test(next))) {
          flush();
          break;
        }
      }
      if (/\s/.test(ch)) {
        flush();
        continue;
      }
    }

    current += ch;
  }

  flush();
  return chunks;
}

function isPlainProseWordChunk(chunk: string): boolean {
  const clean = chunk.replace(/[.,;:]+$/, '');
  if (!clean) return true;
  const lower = clean.toLowerCase();
  if (PROSE_STOP_WORDS.has(lower)) {
    return true;
  }
  // Multi-letter plain lowercase word not matching a standard math function is prose (e.g. "where", "explains", "titration")
  if (/^[a-z]{2,}$/.test(clean) && !MATH_FUNCTION_NAMES.has(lower)) {
    return true;
  }
  return false;
}

function extractCleanRhsFromSlice(rawAfterOp: string): { rhs: string; consumedLength: number } {
  const chunks = tokenizeMathChunks(rawAfterOp);
  if (chunks.length === 0) {
    return { rhs: '', consumedLength: 0 };
  }

  const kept: string[] = [];
  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    if (!chunk) break;

    if (i === 0) {
      const nextChunk = chunks[1];
      const nextIsOp =
        Boolean(nextChunk) &&
        (BINARY_MATH_OP_CHARS.has(nextChunk[0]) || RELATION_OP_PATTERN.test(nextChunk));
      if (PROSE_STOP_WORDS.has(chunk.toLowerCase()) && !(chunk.length === 1 && nextIsOp)) {
        break;
      }
      kept.push(chunk);
      continue;
    }

    const prev = kept[kept.length - 1];
    const prevEndsWithOp =
      prev.length > 0 &&
      (BINARY_MATH_OP_CHARS.has(prev[prev.length - 1]) || RELATION_OP_PATTERN.test(prev));
    const currStartsWithOp =
      BINARY_MATH_OP_CHARS.has(chunk[0]) || RELATION_OP_PATTERN.test(chunk);

    if (prevEndsWithOp || currStartsWithOp) {
      // Do not consume a dangling trailing operator if what follows is prose or end of expression
      if (RELATION_OP_PATTERN.test(chunk) || (chunk.length === 1 && BINARY_MATH_OP_CHARS.has(chunk))) {
        const nextChunk = chunks[i + 1];
        const nextLooksProse =
          !nextChunk ||
          (nextChunk.length > 1
            ? isPlainProseWordChunk(nextChunk)
            : !/^[A-Za-z0-9]$/.test(nextChunk));
        if (nextLooksProse) {
          break;
        }
      }
      kept.push(chunk);
      continue;
    }

    if (isPlainProseWordChunk(chunk)) {
      break;
    }

    // Capitalized multi-letter English word with no math symbols after a space (e.g. " PV = nRT Pressure ...")
    if (/^[A-Z][a-z]{3,}$/.test(chunk)) {
      break;
    }

    kept.push(chunk);
  }

  // Strip any trailing binary operator left dangling
  while (
    kept.length > 0 &&
    (BINARY_MATH_OP_CHARS.has(kept[kept.length - 1]) ||
      RELATION_OP_PATTERN.test(kept[kept.length - 1]))
  ) {
    kept.pop();
  }

  const rhs = kept.join(' ').replace(/\s+/g, ' ').trim();
  const lastKept = kept[kept.length - 1];
  const consumedLength =
    rhs && lastKept ? Math.max(rhs.length, rawAfterOp.indexOf(lastKept) + lastKept.length) : 0;
  return { rhs, consumedLength };
}

function hasStrongMathSignature(lhs: string, rhs: string, fullExpr: string): boolean {
  const explicitCue =
    /[+\-\u2212*×·⋅/÷^()[\]{}0-9ΔλμσρΩαβγθπνκ∑∫√≤≥≈∝_\u2080-\u2089\u2070\u00B9\u00B2\u00B3\u2074-\u2079\u207A\u207B]/.test(
      fullExpr,
    );

  if (explicitCue) {
    // Reject obvious prose counts/labels like "Total = 100" or "Chapter = 2"
    if (/^[A-Za-z][a-z]{3,}$/.test(lhs) && /^\d+(?:\.\d+)?$/.test(rhs)) {
      return false;
    }
    return true;
  }

  // Support compact symbolic equations with no operators/digits such as "PV = nRT", "V = IR", "F = ma", "pH = pKa"
  if (lhs.includes(' ') || rhs.includes(' ')) {
    return false;
  }
  const lhsClean = lhs.trim();
  const rhsClean = rhs.trim();
  if (
    !lhsClean ||
    !rhsClean ||
    lhsClean.length > 6 ||
    rhsClean.length > 8 ||
    PROSE_STOP_WORDS.has(lhsClean.toLowerCase()) ||
    PROSE_STOP_WORDS.has(rhsClean.toLowerCase())
  ) {
    return false;
  }

  const looksLikePlainWord = (token: string) =>
    /^[a-z]{3,}$/.test(token) || /^[A-Z][a-z]{3,}$/.test(token);

  return !looksLikePlainWord(lhsClean) && !looksLikePlainWord(rhsClean);
}

export function extractFormulaCandidates(text: string): string[] {
  if (!text) return [];
  const candidates: string[] = [];
  const seen = new Set<string>();

  const segments = text
    .split(/\n+|(?<=[.;?!])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 5 && s.length <= 450);

  const lhsCharClass =
    "A-Za-z0-9ΔλμσρΩαβγθπνκ∑∫√_^*()[\\]{}'′/.\u2080-\u2089\u2070\u00B9\u00B2\u00B3\u2074-\u2079\u207A\u207B";
  const lhsTerm = `[${lhsCharClass}]{1,36}`;
  const lhsPattern = `[+\\-\u2212]?(?:${lhsTerm}(?:\\s*[+\\-\u2212*×·⋅/÷^]\\s*${lhsTerm})*)`;
  const eqAnchorRegex = new RegExp(
    `(${lhsPattern})\\s*(<=|>=|=|≤|≥|≈|∝)\\s*`,
    'g',
  );

  for (const segment of segments) {
    eqAnchorRegex.lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = eqAnchorRegex.exec(segment)) !== null) {
      const rawLhs = match[1];
      const relOp = match[2];
      const afterOpIndex = eqAnchorRegex.lastIndex;
      const tailSlice = segment.slice(afterOpIndex, afterOpIndex + 160);

      const { rhs, consumedLength } = extractCleanRhsFromSlice(tailSlice);
      if (!rhs) continue;

      const lhs = stripUnmatchedLeadingOpeners(rawLhs).replace(/\s+/g, ' ').trim();
      if (!lhs) continue;

      const cleaned = `${lhs} ${relOp} ${rhs}`
        .replace(/[.,;:]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();

      if (cleaned.length < 5 || cleaned.length > 140) continue;
      if (!hasStrongMathSignature(lhs, rhs, cleaned)) continue;

      const key = cleaned.replace(/\s+/g, '').toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        candidates.push(cleaned);
      }

      if (consumedLength > 0) {
        eqAnchorRegex.lastIndex = afterOpIndex + consumedLength;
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
