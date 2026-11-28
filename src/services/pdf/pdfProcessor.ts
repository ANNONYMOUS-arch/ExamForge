import type {
  DocumentMetadata,
  DocumentProcessingProgress,
  ExtractedPdfPage,
  ExtractedPdfSectionChunk,
} from '../../types/domain';
import { classifyPdfError, PdfProcessingError } from './pdfErrors';
import { loadBrowserPdfDocument, type PdfDocumentHandle, type PdfDocumentLoader } from './pdfLoader';
import { buildSectionPlan, countWords, normalizePageTextItems } from './pdfNormalizer';
import {
  DEFAULT_MAX_PDF_BYTES,
  validatePdfBinaryHeader,
  validatePdfFileSelection,
} from './pdfValidation';

export interface ProcessPdfOptions {
  documentTitle: string;
  maxFileSizeBytes?: number;
  yieldEveryPages?: number;
  loader?: PdfDocumentLoader;
  onProgress?: (progress: DocumentProcessingProgress) => void;
}

export interface ProcessPdfResult {
  metadata: DocumentMetadata;
  pages: ExtractedPdfPage[];
  sectionPlan: ExtractedPdfSectionChunk[];
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

async function readFileBytesWithProgress(
  file: File,
  onUploadProgress: (percent: number) => void,
): Promise<Uint8Array> {
  if (typeof FileReader === 'undefined') {
    onUploadProgress(25);
    const buffer = await file.arrayBuffer();
    onUploadProgress(100);
    return new Uint8Array(buffer);
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        const pct = Math.min(99, Math.round((event.loaded / event.total) * 100));
        onUploadProgress(pct);
      }
    };

    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        onUploadProgress(100);
        resolve(new Uint8Array(reader.result));
      } else {
        reject(
          new PdfProcessingError(
            'EXTRACTION_FAILED',
            'Unable to read binary PDF contents from the selected file.',
          ),
        );
      }
    };

    reader.onerror = () => {
      reject(
        new PdfProcessingError(
          'EXTRACTION_FAILED',
          'Reading the PDF file failed. Please verify file permissions and retry.',
          reader.error,
        ),
      );
    };

    reader.readAsArrayBuffer(file);
  });
}

/**
 * Extracts text, page numbers, and metadata from a PDF byte buffer.
 * Handles multi-page documents sequentially in yielding batches and releases PDF resources cleanly.
 */
export async function extractPdfFromBytes(
  bytes: Uint8Array,
  fileMeta: {
    originalFileName: string;
    fileSizeBytes: number;
    uploadedAt?: string;
  },
  options: ProcessPdfOptions,
): Promise<ProcessPdfResult> {
  const startedAt = Date.now();
  const uploadedAt = fileMeta.uploadedAt ?? new Date().toISOString();
  const maxBytes = options.maxFileSizeBytes ?? DEFAULT_MAX_PDF_BYTES;
  const yieldBatchSize = Math.max(1, options.yieldEveryPages ?? 3);
  const loader = options.loader ?? loadBrowserPdfDocument;

  const emit = (progress: DocumentProcessingProgress) => {
    options.onProgress?.(progress);
  };

  emit({
    stage: 'validating',
    uploadPercent: 100,
    processingPercent: 5,
    currentPage: 0,
    totalPages: 0,
    message: 'Verifying PDF header signature...',
  });

  validatePdfBinaryHeader(bytes, maxBytes);

  emit({
    stage: 'loading_pdf',
    uploadPercent: 100,
    processingPercent: 12,
    currentPage: 0,
    totalPages: 0,
    message: 'Loading PDF structure...',
  });

  let pdfDoc: PdfDocumentHandle | null = null;

  try {
    try {
      pdfDoc = await loader(bytes);
    } catch (loadErr) {
      throw classifyPdfError(loadErr);
    }

    const totalPages = pdfDoc.numPages;
    if (!Number.isFinite(totalPages) || totalPages <= 0) {
      throw new PdfProcessingError(
        'EMPTY_FILE',
        'This PDF contains zero pages and cannot be processed.',
      );
    }

    const pages: ExtractedPdfPage[] = [];
    let totalExtractedChars = 0;

    for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
      let pageHandle = null;
      try {
        pageHandle = await pdfDoc.getPage(pageNum);
        const textContent = await pageHandle.getTextContent();
        const normalizedText = normalizePageTextItems(textContent.items);
        const characterCount = normalizedText.length;
        const hasExtractableText = characterCount > 0;
        totalExtractedChars += characterCount;

        pages.push({
          pageNumber: pageNum,
          text: normalizedText,
          characterCount,
          wordCount: countWords(normalizedText),
          hasExtractableText,
        });
      } catch (pageErr) {
        throw classifyPdfError(pageErr);
      } finally {
        try {
          pageHandle?.cleanup?.();
        } catch {
          // Ignore cleanup errors on individual page release
        }
      }

      const processingPercent = Math.min(
        92,
        15 + Math.round((pageNum / totalPages) * 77),
      );
      emit({
        stage: 'extracting_pages',
        uploadPercent: 100,
        processingPercent,
        currentPage: pageNum,
        totalPages,
        message: `Extracting text from page ${pageNum} of ${totalPages}...`,
      });

      if (pageNum % yieldBatchSize === 0 && pageNum < totalPages) {
        await yieldToMainThread();
      }
    }

    emit({
      stage: 'normalizing',
      uploadPercent: 100,
      processingPercent: 96,
      currentPage: totalPages,
      totalPages,
      message: 'Organizing page index and metadata...',
    });

    if (totalExtractedChars === 0) {
      throw new PdfProcessingError(
        'SCANNED_NO_EXTRACTABLE_TEXT',
        'No selectable text was found in this PDF. It appears to be a scanned or image-only document; OCR is not currently supported.',
      );
    }

    const sectionPlan = buildSectionPlan(pages);
    const processingDurationMs = Math.max(1, Date.now() - startedAt);

    const metadata: DocumentMetadata = {
      originalFileName: fileMeta.originalFileName,
      documentTitle: options.documentTitle.trim() || fileMeta.originalFileName,
      fileSizeBytes: fileMeta.fileSizeBytes,
      pageCount: totalPages,
      extractionStatus: 'completed',
      uploadedAt,
      extractedTextLength: totalExtractedChars,
      processingDurationMs,
    };

    emit({
      stage: 'completed',
      uploadPercent: 100,
      processingPercent: 100,
      currentPage: totalPages,
      totalPages,
      message: `Extracted ${totalPages} page${totalPages === 1 ? '' : 's'} successfully.`,
    });

    return {
      metadata,
      pages,
      sectionPlan,
    };
  } finally {
    if (pdfDoc) {
      try {
        await pdfDoc.destroy();
      } catch {
        // Ignore teardown failures
      }
    }
  }
}

/**
 * Coordinates browser File validation, byte reading with upload progress,
 * and PDF.js multi-page text extraction with duplicate-submission protection.
 */
export class PdfDocumentProcessor {
  private activeJob = false;

  isBusy(): boolean {
    return this.activeJob;
  }

  async processFile(file: File, options: ProcessPdfOptions): Promise<ProcessPdfResult> {
    if (this.activeJob) {
      throw new PdfProcessingError(
        'DUPLICATE_SUBMISSION',
        'Another PDF document is currently being processed. Please wait until it finishes.',
      );
    }

    this.activeJob = true;
    try {
      options.onProgress?.({
        stage: 'validating',
        uploadPercent: 0,
        processingPercent: 0,
        currentPage: 0,
        totalPages: 0,
        message: 'Validating file type and size...',
      });

      validatePdfFileSelection({
        fileName: file.name,
        mimeType: file.type,
        fileSizeBytes: file.size,
        maxFileSizeBytes: options.maxFileSizeBytes,
      });

      const bytes = await readFileBytesWithProgress(file, (uploadPercent) => {
        options.onProgress?.({
          stage: 'uploading',
          uploadPercent,
          processingPercent: 0,
          currentPage: 0,
          totalPages: 0,
          message: `Reading PDF file (${uploadPercent}%)...`,
        });
      });

      return await extractPdfFromBytes(
        bytes,
        {
          originalFileName: file.name,
          fileSizeBytes: file.size,
        },
        options,
      );
    } catch (error) {
      const classified = classifyPdfError(error);
      options.onProgress?.({
        stage: 'failed',
        uploadPercent: 0,
        processingPercent: 0,
        currentPage: 0,
        totalPages: 0,
        message: classified.message,
      });
      throw classified;
    } finally {
      this.activeJob = false;
    }
  }
}

export const pdfDocumentProcessor = new PdfDocumentProcessor();
