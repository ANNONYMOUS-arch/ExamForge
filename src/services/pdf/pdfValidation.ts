import { PdfProcessingError } from './pdfErrors';

export const DEFAULT_MAX_PDF_BYTES = 15 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['application/pdf', 'application/x-pdf', '']);

export interface FileSelectionCheckInput {
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  maxFileSizeBytes?: number;
}

export function validatePdfFileSelection(input: FileSelectionCheckInput): void {
  const maxBytes = input.maxFileSizeBytes ?? DEFAULT_MAX_PDF_BYTES;
  const trimmedName = input.fileName.trim();

  if (!trimmedName) {
    throw new PdfProcessingError('INVALID_FILE_TYPE', 'Select a PDF document to upload.');
  }

  if (!trimmedName.toLowerCase().endsWith('.pdf')) {
    throw new PdfProcessingError(
      'INVALID_FILE_TYPE',
      'Only PDF (.pdf) documents are supported. Please choose a valid PDF file.',
    );
  }

  const normalizedMime = input.mimeType.trim().toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(normalizedMime)) {
    throw new PdfProcessingError(
      'INVALID_FILE_TYPE',
      `Unsupported file MIME type (${input.mimeType}). Only standard PDF files are accepted.`,
    );
  }

  if (!Number.isFinite(input.fileSizeBytes) || input.fileSizeBytes <= 0) {
    throw new PdfProcessingError(
      'EMPTY_FILE',
      'The selected PDF file is empty (0 bytes) and cannot be processed.',
    );
  }

  if (input.fileSizeBytes > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    throw new PdfProcessingError(
      'FILE_TOO_LARGE',
      `This file exceeds the ${maxMb} MB maximum upload size.`,
    );
  }
}

/**
 * Verifies the PDF header signature (`%PDF-`) within the first 1024 bytes
 * instead of trusting filename extensions alone.
 */
export function validatePdfBinaryHeader(
  bytes: Uint8Array,
  maxFileSizeBytes: number = DEFAULT_MAX_PDF_BYTES,
): void {
  if (!bytes || bytes.byteLength === 0) {
    throw new PdfProcessingError(
      'EMPTY_FILE',
      'The uploaded document contains no bytes.',
    );
  }

  if (bytes.byteLength > maxFileSizeBytes) {
    const maxMb = Math.round(maxFileSizeBytes / (1024 * 1024));
    throw new PdfProcessingError(
      'FILE_TOO_LARGE',
      `This file exceeds the ${maxMb} MB maximum upload size.`,
    );
  }

  const scanLimit = Math.min(bytes.byteLength, 1024);
  let headerAscii = '';
  for (let i = 0; i < scanLimit; i += 1) {
    headerAscii += String.fromCharCode(bytes[i]);
  }

  if (!headerAscii.includes('%PDF-')) {
    throw new PdfProcessingError(
      'INVALID_PDF_SIGNATURE',
      'File contents do not match a valid PDF header (%PDF-). Renamed non-PDF files are rejected.',
    );
  }
}
