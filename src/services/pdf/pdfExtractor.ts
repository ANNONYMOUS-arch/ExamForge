export { PdfProcessingError, classifyPdfError } from './pdfErrors';
export type { PdfErrorCode } from './pdfErrors';
export {
  DEFAULT_MAX_PDF_BYTES,
  validatePdfBinaryHeader,
  validatePdfFileSelection,
} from './pdfValidation';
export { buildSectionPlan, countWords, normalizePageTextItems } from './pdfNormalizer';
export {
  extractPdfFromBytes,
  PdfDocumentProcessor,
  pdfDocumentProcessor,
} from './pdfProcessor';
export type { ProcessPdfOptions, ProcessPdfResult } from './pdfProcessor';
