export type PdfErrorCode =
  | 'INVALID_FILE_TYPE'
  | 'EMPTY_FILE'
  | 'FILE_TOO_LARGE'
  | 'INVALID_PDF_SIGNATURE'
  | 'CORRUPTED_PDF'
  | 'PASSWORD_PROTECTED_PDF'
  | 'SCANNED_NO_EXTRACTABLE_TEXT'
  | 'EXTRACTION_FAILED'
  | 'DUPLICATE_SUBMISSION';

export class PdfProcessingError extends Error {
  readonly code: PdfErrorCode;
  readonly causeError?: unknown;

  constructor(code: PdfErrorCode, message: string, causeError?: unknown) {
    super(message);
    this.name = 'PdfProcessingError';
    this.code = code;
    this.causeError = causeError;
  }
}

export function classifyPdfError(error: unknown): PdfProcessingError {
  if (error instanceof PdfProcessingError) {
    return error;
  }

  const name =
    typeof error === 'object' && error !== null && 'name' in error
      ? String((error as { name?: unknown }).name)
      : '';
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Unknown PDF processing error';

  const lower = message.toLowerCase();

  if (name === 'PasswordException' || lower.includes('password')) {
    return new PdfProcessingError(
      'PASSWORD_PROTECTED_PDF',
      'This PDF is password-protected or encrypted. Remove password protection and upload an unlocked copy.',
      error,
    );
  }

  if (
    name === 'InvalidPDFException' ||
    name === 'FormatError' ||
    lower.includes('invalid pdf') ||
    lower.includes('xref') ||
    lower.includes('corrupt') ||
    lower.includes('missing pdf') ||
    lower.includes('unexpected end')
  ) {
    return new PdfProcessingError(
      'CORRUPTED_PDF',
      'This PDF appears corrupted or malformed and could not be parsed. Try re-exporting the document as a standard PDF.',
      error,
    );
  }

  return new PdfProcessingError(
    'EXTRACTION_FAILED',
    `Unable to extract text from this PDF: ${message}`,
    error,
  );
}
