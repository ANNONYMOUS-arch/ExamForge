import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as pdfjsLegacy from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { DocumentProcessingProgress } from '../../types/domain';
import { PdfProcessingError } from './pdfErrors';
import type { PdfDocumentLoader } from './pdfLoader';
import { buildSectionPlan, normalizePageTextItems } from './pdfNormalizer';
import { extractPdfFromBytes, PdfDocumentProcessor } from './pdfProcessor';
import {
  DEFAULT_MAX_PDF_BYTES,
  validatePdfBinaryHeader,
  validatePdfFileSelection,
} from './pdfValidation';

const legacyWorkerPath = path.resolve(
  process.cwd(),
  'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs',
);
pdfjsLegacy.GlobalWorkerOptions.workerSrc = pathToFileURL(legacyWorkerPath).href;

const realNodePdfLoader: PdfDocumentLoader = async (bytes: Uint8Array) => {
  const loadingTask = pdfjsLegacy.getDocument({
    data: new Uint8Array(bytes),
    useWorkerFetch: false,
    verbosity: 0,
  });
  const doc = await loadingTask.promise;
  return {
    numPages: doc.numPages,
    getPage: async (pageNumber: number) => {
      const page = await doc.getPage(pageNumber);
      return {
        getTextContent: async () => {
          const content = await page.getTextContent();
          return { items: content.items as ReadonlyArray<{ str?: string; hasEOL?: boolean; transform?: number[] }> };
        },
        cleanup: () => page.cleanup(),
      };
    },
    destroy: async () => {
      await loadingTask.destroy();
    },
  };
};

function escapePdfLiteral(input: string): string {
  return input.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/**
 * Builds a minimal, standards-compliant PDF 1.4 byte buffer with arbitrary pages and lines.
 */
function buildTestPdfBytes(pageLines: ReadonlyArray<ReadonlyArray<string>>): Uint8Array {
  const objects: string[] = [];
  const pageObjectIds: number[] = [];
  const fontObjectId = 3;

  // Object 1: Catalog, Object 2: Pages (placeholder filled later), Object 3: Helvetica Font
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(''); // placeholder for 2 0 obj
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');

  let nextId = 4;
  for (const lines of pageLines) {
    const contentId = nextId++;
    const pageId = nextId++;
    pageObjectIds.push(pageId);

    const streamLines: string[] = ['BT', '/F1 12 Tf'];
    let y = 740;
    for (const line of lines) {
      if (line === '') {
        y -= 28; // deliberate paragraph vertical gap
        continue;
      }
      streamLines.push(`1 0 0 1 72 ${y} Tm (${escapePdfLiteral(line)}) Tj`);
      y -= 16;
    }
    streamLines.push('ET');
    const streamBody = streamLines.join('\n');

    objects.push(
      `${contentId} 0 obj\n<< /Length ${Buffer.byteLength(streamBody, 'utf8')} >>\nstream\n${streamBody}\nendstream\nendobj\n`,
    );
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontObjectId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    );
  }

  const kids = pageObjectIds.map((id) => `${id} 0 R`).join(' ');
  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pageObjectIds.length} >>\nendobj\n`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return new Uint8Array(Buffer.from(pdf, 'utf8'));
}

test('1 & 4 & 9: extracts multi-page valid PDF preserving page numbers, paragraphs, and metadata', async () => {
  const bytes = buildTestPdfBytes([
    ['Operating Systems Lecture Notes', 'Process scheduling allocates CPU cycles.', '', 'Shortest Job First minimizes average waiting time.'],
    ['Page Two: Deadlock Theory', 'Mutual exclusion and circular wait cause deadlock.'],
    ['Page Three: Memory Paging', 'Virtual addresses map onto physical page frames.'],
  ]);

  const result = await extractPdfFromBytes(
    bytes,
    {
      originalFileName: 'CSC301_Notes.pdf',
      fileSizeBytes: bytes.byteLength,
      uploadedAt: '2026-11-28T10:00:00.000Z',
    },
    {
      documentTitle: 'Operating Systems Lecture Notes',
      loader: realNodePdfLoader,
      yieldEveryPages: 1,
    },
  );

  assert.equal(result.metadata.originalFileName, 'CSC301_Notes.pdf');
  assert.equal(result.metadata.documentTitle, 'Operating Systems Lecture Notes');
  assert.equal(result.metadata.pageCount, 3);
  assert.equal(result.metadata.extractionStatus, 'completed');
  assert.equal(result.metadata.fileSizeBytes, bytes.byteLength);
  assert.ok(result.metadata.extractedTextLength > 100);
  assert.ok(result.metadata.processingDurationMs >= 1);

  assert.equal(result.pages.length, 3);
  assert.equal(result.pages[0].pageNumber, 1);
  assert.equal(result.pages[1].pageNumber, 2);
  assert.equal(result.pages[2].pageNumber, 3);

  assert.match(result.pages[0].text, /Process scheduling allocates CPU cycles\./);
  assert.match(result.pages[0].text, /\n\n/);
  assert.match(result.pages[1].text, /Page Two: Deadlock Theory/);
  assert.match(result.pages[2].text, /Virtual addresses map onto physical page frames\./);
  assert.ok(result.sectionPlan.length >= 1);
  assert.deepEqual(result.sectionPlan[0].pageNumbers, [1, 2, 3]);
});

test('2: rejects invalid file types and spoofed .pdf extension without %PDF- signature', () => {
  assert.throws(
    () =>
      validatePdfFileSelection({
        fileName: 'lecture.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        fileSizeBytes: 1200,
      }),
    (err: unknown) => err instanceof PdfProcessingError && err.code === 'INVALID_FILE_TYPE',
  );

  const disguisedText = new TextEncoder().encode('This is plain text disguised as a PDF.');
  assert.throws(
    () => validatePdfBinaryHeader(disguisedText),
    (err: unknown) => err instanceof PdfProcessingError && err.code === 'INVALID_PDF_SIGNATURE',
  );
});

test('3: rejects oversized PDFs exceeding configurable 15 MB limit', () => {
  assert.throws(
    () =>
      validatePdfFileSelection({
        fileName: 'textbook.pdf',
        mimeType: 'application/pdf',
        fileSizeBytes: DEFAULT_MAX_PDF_BYTES + 1,
      }),
    (err: unknown) => err instanceof PdfProcessingError && err.code === 'FILE_TOO_LARGE',
  );
});

test('5: rejects empty 0-byte PDFs and zero-page PDFs', async () => {
  assert.throws(
    () => validatePdfBinaryHeader(new Uint8Array(0)),
    (err: unknown) => err instanceof PdfProcessingError && err.code === 'EMPTY_FILE',
  );

  const zeroPageLoader: PdfDocumentLoader = async () => ({
    numPages: 0,
    getPage: async () => {
      throw new Error('Should not be called');
    },
    destroy: () => undefined,
  });

  const headerBytes = new TextEncoder().encode('%PDF-1.4\n%%EOF');
  await assert.rejects(
    () =>
      extractPdfFromBytes(
        headerBytes,
        { originalFileName: 'empty.pdf', fileSizeBytes: headerBytes.byteLength },
        { documentTitle: 'Empty', loader: zeroPageLoader },
      ),
    (err: unknown) => err instanceof PdfProcessingError && err.code === 'EMPTY_FILE',
  );
});

test('6: rejects corrupted PDFs gracefully with CORRUPTED_PDF', async () => {
  const corruptedBytes = new TextEncoder().encode(
    '%PDF-1.4\n1 0 obj\n<< /Broken /Structure\nendobj\nstartxref\n999999\n%%EOF',
  );

  await assert.rejects(
    () =>
      extractPdfFromBytes(
        corruptedBytes,
        { originalFileName: 'corrupt.pdf', fileSizeBytes: corruptedBytes.byteLength },
        { documentTitle: 'Corrupt File', loader: realNodePdfLoader },
      ),
    (err: unknown) => err instanceof PdfProcessingError && err.code === 'CORRUPTED_PDF',
  );
});

test('7: detects scanned PDFs without extractable text and reports OCR unsupported', async () => {
  const scannedPdfBytes = buildTestPdfBytes([[], []]); // 2 valid PDF pages with zero text items

  await assert.rejects(
    () =>
      extractPdfFromBytes(
        scannedPdfBytes,
        { originalFileName: 'scanned_handout.pdf', fileSizeBytes: scannedPdfBytes.byteLength },
        { documentTitle: 'Scanned Handout', loader: realNodePdfLoader },
      ),
    (err: unknown) =>
      err instanceof PdfProcessingError &&
      err.code === 'SCANNED_NO_EXTRACTABLE_TEXT' &&
      /OCR is not currently supported/i.test(err.message),
  );
});

test('8: handles page extraction failures gracefully and releases PDF resources', async () => {
  let destroyed = false;
  let cleanedPage1 = false;

  const failingLoader: PdfDocumentLoader = async () => ({
    numPages: 2,
    getPage: async (pageNumber: number) => {
      if (pageNumber === 1) {
        return {
          getTextContent: async () => ({ items: [{ str: 'Page one ok', hasEOL: true }] }),
          cleanup: () => {
            cleanedPage1 = true;
          },
        };
      }
      return {
        getTextContent: async () => {
          throw new Error('Stream decode failure on page 2');
        },
      };
    },
    destroy: () => {
      destroyed = true;
    },
  });

  const validHeader = new TextEncoder().encode('%PDF-1.4\n');
  await assert.rejects(
    () =>
      extractPdfFromBytes(
        validHeader,
        { originalFileName: 'failing.pdf', fileSizeBytes: validHeader.byteLength },
        { documentTitle: 'Failing Doc', loader: failingLoader },
      ),
    (err: unknown) => err instanceof PdfProcessingError && err.code === 'EXTRACTION_FAILED',
  );

  assert.equal(cleanedPage1, true);
  assert.equal(destroyed, true);
});

test('10: reports sequential processing progress and blocks duplicate concurrent submissions', async () => {
  const bytes = buildTestPdfBytes([
    ['Chapter 1: Algorithms'],
    ['Chapter 2: Complexity'],
  ]);
  const events: DocumentProcessingProgress[] = [];

  await extractPdfFromBytes(
    bytes,
    { originalFileName: 'algo.pdf', fileSizeBytes: bytes.byteLength },
    {
      documentTitle: 'Algorithms',
      loader: realNodePdfLoader,
      onProgress: (p) => events.push(p),
    },
  );

  const stages = events.map((e) => e.stage);
  assert.ok(stages.includes('validating'));
  assert.ok(stages.includes('loading_pdf'));
  assert.ok(stages.includes('extracting_pages'));
  assert.ok(stages.includes('normalizing'));
  assert.equal(stages[stages.length - 1], 'completed');
  assert.equal(events[events.length - 1].processingPercent, 100);

  // Verify section chunking and normalizer preserve structure without duplicating strings
  const normalized = normalizePageTextItems([
    { str: 'Introductory', transform: [12, 0, 0, 12, 72, 740], width: 60, height: 12 },
    { str: 'paragraph.', transform: [12, 0, 0, 12, 138, 740], width: 55, height: 12, hasEOL: true },
    { str: 'Second paragraph.', transform: [12, 0, 0, 12, 72, 700], width: 90, height: 12, hasEOL: true },
  ]);
  assert.equal(normalized, 'Introductory paragraph.\n\nSecond paragraph.');

  const sections = buildSectionPlan(
    [
      { pageNumber: 1, text: 'a'.repeat(12000), characterCount: 12000, wordCount: 1, hasExtractableText: true },
      { pageNumber: 2, text: 'b'.repeat(12000), characterCount: 12000, wordCount: 1, hasExtractableText: true },
    ],
    15000,
  );
  assert.equal(sections.length, 2);
  assert.deepEqual(sections[0].pageNumbers, [1]);
  assert.deepEqual(sections[1].pageNumbers, [2]);

  // Verify duplicate-submission lock on PdfDocumentProcessor
  const processor = new PdfDocumentProcessor();
  assert.equal(processor.isBusy(), false);
  const fileBuffer = new Uint8Array(bytes).buffer;
  const fakeFile = new File([fileBuffer], 'test.pdf', { type: 'application/pdf' });

  let resolveHold!: () => void;
  const slowLoader: PdfDocumentLoader = async () => {
    await new Promise<void>((res) => {
      resolveHold = res;
    });
    return realNodePdfLoader(bytes);
  };

  const firstRun = processor.processFile(fakeFile, {
    documentTitle: 'Test',
    loader: slowLoader,
  });

  // Give FileReader a tick to enter loader
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(processor.isBusy(), true);

  await assert.rejects(
    () =>
      processor.processFile(fakeFile, {
        documentTitle: 'Duplicate',
        loader: realNodePdfLoader,
      }),
    (err: unknown) => err instanceof PdfProcessingError && err.code === 'DUPLICATE_SUBMISSION',
  );

  resolveHold();
  const completed = await firstRun;
  assert.equal(completed.metadata.pageCount, 2);
  assert.equal(processor.isBusy(), false);
});

test('11: handles short 1-page, long >10-page, multi-chapter with equations, multi-column tables, unusual formatting, and password-protected PDFs', async () => {
  // Category A: Short 1-page PDF
  const shortBytes = buildTestPdfBytes([
    ['Lecture 1 Brief', 'Photosynthesis converts light energy into chemical ATP and NADPH.'],
  ]);
  const shortRes = await extractPdfFromBytes(
    shortBytes,
    { originalFileName: 'short_note.pdf', fileSizeBytes: shortBytes.byteLength },
    { documentTitle: 'Short Note', loader: realNodePdfLoader },
  );
  assert.equal(shortRes.metadata.pageCount, 1);
  assert.match(shortRes.pages[0].text, /Photosynthesis converts light energy/);

  // Category B: Long multi-page PDF (12 pages)
  const longPageLines = Array.from({ length: 12 }, (_, idx) => [
    `Chapter ${Math.floor(idx / 4) + 1}: Section ${idx + 1}`,
    `Detailed thermodynamic derivation on page ${idx + 1}: dG = dH - T * dS and E = mc^2.`,
  ]);
  const longBytes = buildTestPdfBytes(longPageLines);
  const longRes = await extractPdfFromBytes(
    longBytes,
    { originalFileName: 'thermo_long.pdf', fileSizeBytes: longBytes.byteLength },
    { documentTitle: 'Thermodynamics Textbook', loader: realNodePdfLoader, yieldEveryPages: 4 },
  );
  assert.equal(longRes.metadata.pageCount, 12);
  assert.equal(longRes.pages[11].pageNumber, 12);
  assert.match(longRes.pages[0].text, /dG = dH - T \* dS/);
  assert.match(longRes.pages[0].text, /E = mc\^2/);

  // Category C: Multi-column table alignment via normalizePageTextItems
  const tableText = normalizePageTextItems([
    { str: 'Parameter', transform: [12, 0, 0, 12, 72, 740], width: 55, height: 12 },
    { str: 'Value', transform: [12, 0, 0, 12, 240, 740], width: 32, height: 12 },
    { str: 'Unit', transform: [12, 0, 0, 12, 360, 740], width: 25, height: 12, hasEOL: true },
    { str: 'Km', transform: [12, 0, 0, 12, 72, 724], width: 20, height: 12 },
    { str: '2.5', transform: [12, 0, 0, 12, 240, 724], width: 18, height: 12 },
    { str: 'mM', transform: [12, 0, 0, 12, 360, 724], width: 20, height: 12, hasEOL: true },
  ]);
  assert.match(tableText, /Parameter \| Value \| Unit/);
  assert.match(tableText, /Km \| 2\.5 \| mM/);

  // Category D: Unusual formatting (control characters + hyphenated wraps)
  const messyText = normalizePageTextItems([
    { str: 'Cell\u0000 photo-', transform: [12, 0, 0, 12, 72, 700], width: 70, height: 12, hasEOL: true },
    { str: 'synthesis pathway.', transform: [12, 0, 0, 12, 72, 686], width: 95, height: 12, hasEOL: true },
  ]);
  assert.equal(messyText, 'Cell photosynthesis pathway.');

  // Category E: Password-protected PDF rejection (mocked PasswordException from PDF.js)
  const passwordLoader: PdfDocumentLoader = async () => {
    const err = new Error('No password given') as Error & { name: string };
    err.name = 'PasswordException';
    throw err;
  };
  const headerOnly = new TextEncoder().encode('%PDF-1.4\n%%EOF');
  await assert.rejects(
    () =>
      extractPdfFromBytes(
        headerOnly,
        { originalFileName: 'locked.pdf', fileSizeBytes: headerOnly.byteLength },
        { documentTitle: 'Locked PDF', loader: passwordLoader },
      ),
    (err: unknown) =>
      err instanceof PdfProcessingError &&
      err.code === 'PASSWORD_PROTECTED_PDF' &&
      /password-protected/i.test(err.message),
  );
});

