import type {
  ExtractedPdfPage,
  ExtractedPdfSectionChunk,
} from '../../types/domain';

export interface PdfTextItemLike {
  str?: string;
  hasEOL?: boolean;
  transform?: number[];
  width?: number;
  height?: number;
}

interface PositionedLine {
  y: number;
  xStart: number;
  height: number;
  text: string;
}

function cleanTextFragment(raw: string): string {
  // Remove null/control chars except tabs and newlines
  return raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

/**
 * Reconstructs readable lines and paragraph breaks from PDF.js text items
 * while preserving original page ordering and handling irregular formatting.
 */
export function normalizePageTextItems(items: ReadonlyArray<PdfTextItemLike>): string {
  if (!items || items.length === 0) {
    return '';
  }

  const lines: PositionedLine[] = [];
  let currentLine: PositionedLine | null = null;
  let lastEndX = 0;

  for (const item of items) {
    const rawStr = typeof item.str === 'string' ? cleanTextFragment(item.str) : '';
    const transform = Array.isArray(item.transform) ? item.transform : null;
    const x = transform && typeof transform[4] === 'number' ? transform[4] : 0;
    const y = transform && typeof transform[5] === 'number' ? transform[5] : 0;
    const fontHeight =
      typeof item.height === 'number' && item.height > 0
        ? item.height
        : transform && typeof transform[3] === 'number' && Math.abs(transform[3]) > 0
          ? Math.abs(transform[3])
          : 12;

    if (!rawStr && !item.hasEOL) {
      continue;
    }

    const lineTolerance = Math.max(2.5, fontHeight * 0.45);
    const sameBaseline =
      currentLine !== null && Math.abs(currentLine.y - y) <= lineTolerance;

    if (!currentLine || (!sameBaseline && rawStr.trim().length > 0)) {
      if (currentLine && currentLine.text.trim().length > 0) {
        lines.push({
          ...currentLine,
          text: currentLine.text.replace(/[ \t]+/g, ' ').trim(),
        });
      }
      currentLine = {
        y,
        xStart: x,
        height: fontHeight,
        text: rawStr,
      };
      lastEndX = x + (typeof item.width === 'number' ? item.width : rawStr.length * 4);
    } else if (currentLine) {
      if (rawStr) {
        const horizontalGap = x - lastEndX;
        const isColumnJump =
          currentLine.text.length > 0 &&
          !currentLine.text.endsWith('|') &&
          !rawStr.startsWith('|') &&
          horizontalGap > Math.max(24, fontHeight * 2.0);
        const needsSpace =
          currentLine.text.length > 0 &&
          !currentLine.text.endsWith(' ') &&
          !rawStr.startsWith(' ') &&
          horizontalGap > Math.max(1.5, fontHeight * 0.12);

        const separator = isColumnJump ? ' | ' : needsSpace ? ' ' : '';
        currentLine.text += separator + rawStr;
        lastEndX = Math.max(
          lastEndX,
          x + (typeof item.width === 'number' ? item.width : rawStr.length * 4),
        );
      }
    }

    if (item.hasEOL && currentLine) {
      if (currentLine.text.trim().length > 0) {
        lines.push({
          ...currentLine,
          text: currentLine.text.replace(/[ \t]+/g, ' ').trim(),
        });
      }
      currentLine = null;
      lastEndX = 0;
    }
  }

  if (currentLine && currentLine.text.trim().length > 0) {
    lines.push({
      ...currentLine,
      text: currentLine.text.replace(/[ \t]+/g, ' ').trim(),
    });
  }

  if (lines.length === 0) {
    return '';
  }

  // Group lines into paragraphs based on vertical spacing jumps
  const paragraphs: string[] = [];
  let buffer: string[] = [lines[0].text];

  for (let i = 1; i < lines.length; i += 1) {
    const prev = lines[i - 1];
    const curr = lines[i];
    const verticalGap = Math.abs(prev.y - curr.y);
    const expectedLineStep = Math.max(10, prev.height * 1.45);
    const endsSentence = /[.!?:]$/.test(prev.text);
    const prevIsHeadingLine =
      prev.text.length <= 105 &&
      !/[.!?]$/.test(prev.text) &&
      (prev.height > curr.height * 1.15 ||
        /^(?:chapter|module|unit|lecture|part|lesson)\s+(?:[ivxlcdm]+|\d+)(?:[:.\s\-–—]+.+)?$/i.test(prev.text) ||
        /^(?:section|sec\.)\s+\d+(?:\.\d+)*(?:[:.\s\-–—]+.+)?$/i.test(prev.text));

    if (
      prevIsHeadingLine ||
      verticalGap > expectedLineStep * 1.35 ||
      (verticalGap > expectedLineStep * 1.05 && endsSentence)
    ) {
      paragraphs.push(buffer.join(' ').replace(/\s+/g, ' ').trim());
      buffer = [curr.text];
    } else {
      // Join hyphenated line-wraps cleanly when safe
      const lastSegment = buffer[buffer.length - 1];
      if (lastSegment && /[A-Za-z]-$/.test(lastSegment) && /^[a-z]/.test(curr.text)) {
        buffer[buffer.length - 1] = `${lastSegment.slice(0, -1)}${curr.text}`;
      } else {
        buffer.push(curr.text);
      }
    }
  }

  if (buffer.length > 0) {
    paragraphs.push(buffer.join(' ').replace(/\s+/g, ' ').trim());
  }

  return paragraphs.filter(Boolean).join('\n\n').trim();
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/**
 * Prepares page-range chunks for Phase 3 chapter/section-based Gemini processing
 * without duplicating extracted page strings in memory.
 */
export function buildSectionPlan(
  pages: ReadonlyArray<ExtractedPdfPage>,
  maxCharsPerSection: number = 18_000,
): ExtractedPdfSectionChunk[] {
  const chunks: ExtractedPdfSectionChunk[] = [];
  let currentPages: number[] = [];
  let currentChars = 0;

  for (const page of pages) {
    if (!page.hasExtractableText) {
      continue;
    }

    if (
      currentPages.length > 0 &&
      currentChars + page.characterCount > maxCharsPerSection
    ) {
      chunks.push({
        chunkIndex: chunks.length + 1,
        startPage: currentPages[0],
        endPage: currentPages[currentPages.length - 1],
        pageNumbers: currentPages,
        characterCount: currentChars,
      });
      currentPages = [];
      currentChars = 0;
    }

    currentPages.push(page.pageNumber);
    currentChars += page.characterCount;
  }

  if (currentPages.length > 0) {
    chunks.push({
      chunkIndex: chunks.length + 1,
      startPage: currentPages[0],
      endPage: currentPages[currentPages.length - 1],
      pageNumbers: currentPages,
      characterCount: currentChars,
    });
  }

  return chunks;
}
