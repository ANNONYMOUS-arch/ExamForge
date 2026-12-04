import React, { useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, FileText, Loader2, Upload, X } from 'lucide-react';
import type {
  DocumentProcessingProgress,
  DocumentRecord,
  FreeUsageLimits,
} from '../../types/domain';
import { evaluateUploadAllowance } from '../../config/usagePolicy';
import { validateUploadWithServerPolicy } from '../../services/api/examApi';
import { PdfProcessingError } from '../../services/pdf/pdfErrors';
import { pdfDocumentProcessor } from '../../services/pdf/pdfProcessor';
import { validatePdfFileSelection } from '../../services/pdf/pdfValidation';
import { formatCourseCode, formatFileSize } from '../../utils/formatters';
import { validatePdfUploadInput } from '../../utils/validation';

interface UploadPdfModalProps {
  isOpen: boolean;
  ownerId: string;
  isCloudSyncActive?: boolean;
  onClose: () => void;
  onAddDocument: (doc: DocumentRecord) => void;
  onPreviewDocument?: (doc: DocumentRecord) => void;
  currentMonthlyUploads: number;
  limits: FreeUsageLimits;
}

export const UploadPdfModal: React.FC<UploadPdfModalProps> = ({
  isOpen,
  ownerId,
  isCloudSyncActive = false,
  onClose,
  onAddDocument,
  onPreviewDocument,
  currentMonthlyUploads,
  limits,
}) => {
  const [documentName, setDocumentName] = useState('');
  const [courseCode, setCourseCode] = useState('');
  const [courseName, setCourseName] = useState('');
  const [department, setDepartment] = useState('Computer Science');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<{
    documentName?: string;
    courseName?: string;
    courseCode?: string;
    file?: string;
  }>({});
  const [processingError, setProcessingError] = useState<string | null>(null);
  const [progress, setProgress] = useState<DocumentProcessingProgress | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const allowance = evaluateUploadAllowance(currentMonthlyUploads, limits);
  const maxMb = Math.round(limits.maxUploadFileSizeBytes / (1024 * 1024));

  const clearFileInputElement = () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const resetForm = () => {
    setDocumentName('');
    setCourseCode('');
    setCourseName('');
    setSelectedFile(null);
    setErrors({});
    setProcessingError(null);
    setProgress(null);
    clearFileInputElement();
  };

  const handleClose = () => {
    if (isProcessing) return;
    resetForm();
    onClose();
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (isProcessing) return;
    const file = event.target.files?.[0] ?? null;
    setSelectedFile(file);
    setProcessingError(null);
    setProgress(null);

    if (!file) {
      setErrors((prev) => ({ ...prev, file: undefined }));
      return;
    }

    try {
      validatePdfFileSelection({
        fileName: file.name,
        mimeType: file.type,
        fileSizeBytes: file.size,
        maxFileSizeBytes: limits.maxUploadFileSizeBytes,
      });
      setErrors((prev) => ({ ...prev, file: undefined }));
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Invalid PDF file selected.';
      setErrors((prev) => ({ ...prev, file: message }));
    }

    if (!documentName.trim()) {
      const stripped = file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ');
      setDocumentName(stripped);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isProcessing || pdfDocumentProcessor.isBusy()) {
      return;
    }

    setProcessingError(null);

    if (!allowance.allowed) {
      setProcessingError(allowance.reason ?? 'Monthly upload limit reached.');
      return;
    }

    const validation = validatePdfUploadInput({
      documentName,
      courseName,
      courseCode,
      fileName: selectedFile?.name ?? '',
      fileSizeBytes: selectedFile?.size ?? 0,
      maxFileSizeBytes: limits.maxUploadFileSizeBytes,
    });

    if (!validation.isValid || !selectedFile) {
      setErrors(validation.errors);
      return;
    }

    setErrors({});
    setIsProcessing(true);

    try {
      const serverPolicy = await validateUploadWithServerPolicy({
        fileSizeBytes: selectedFile.size,
        currentMonthlyUploads,
      });

      if (!serverPolicy.allowed) {
        setProcessingError(
          serverPolicy.error ?? 'Upload blocked by configured usage policy.',
        );
        return;
      }

      const result = await pdfDocumentProcessor.processFile(selectedFile, {
        documentTitle: documentName.trim(),
        maxFileSizeBytes: limits.maxUploadFileSizeBytes,
        yieldEveryPages: 3,
        onProgress: (nextProgress) => {
          setProgress(nextProgress);
        },
      });

      const newDoc: DocumentRecord = {
        id: `doc-${Date.now()}`,
        ownerId,
        name: result.metadata.documentTitle,
        fileName: result.metadata.originalFileName,
        courseCode: formatCourseCode(courseCode),
        courseName: courseName.trim(),
        department: department.trim() || 'General Studies',
        pageCount: result.metadata.pageCount,
        fileSizeBytes: result.metadata.fileSizeBytes,
        uploadDate: result.metadata.uploadedAt.slice(0, 10),
        status: 'ready',
        isDemonstrationData: false,
        metadata: result.metadata,
        pages: result.pages,
        sectionPlan: result.sectionPlan,
      };

      onAddDocument(newDoc);
      resetForm();
      onClose();
      onPreviewDocument?.(newDoc);
    } catch (error) {
      const classified =
        error instanceof PdfProcessingError
          ? error
          : new PdfProcessingError(
              'EXTRACTION_FAILED',
              error instanceof Error
                ? error.message
                : 'Unable to process the uploaded PDF document.',
            );

      setProcessingError(classified.message);

      if (classified.code === 'SCANNED_NO_EXTRACTABLE_TEXT' && selectedFile) {
        const scannedDoc: DocumentRecord = {
          id: `doc-scanned-${Date.now()}`,
          ownerId,
          name: documentName.trim(),
          fileName: selectedFile.name,
          courseCode: formatCourseCode(courseCode),
          courseName: courseName.trim(),
          department: department.trim() || 'General Studies',
          pageCount: progress?.totalPages || 1,
          fileSizeBytes: selectedFile.size,
          uploadDate: new Date().toISOString().slice(0, 10),
          status: 'no_text_ocr_required',
          isDemonstrationData: false,
          extractionError: classified.message,
          metadata: {
            originalFileName: selectedFile.name,
            documentTitle: documentName.trim(),
            fileSizeBytes: selectedFile.size,
            pageCount: progress?.totalPages || 1,
            extractionStatus: 'no_text_ocr_required',
            uploadedAt: new Date().toISOString(),
            extractedTextLength: 0,
            processingDurationMs: 0,
          },
        };
        onAddDocument(scannedDoc);
      }
    } finally {
      clearFileInputElement();
      setIsProcessing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-2.5 sm:p-4 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-pdf-title"
    >
      <div className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-6 sm:py-4 dark:border-slate-800">
          <div className="min-w-0">
            <h2
              id="upload-pdf-title"
              className="font-display text-lg font-semibold text-slate-900 dark:text-slate-50"
            >
              Upload & Extract Course PDF
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
              Extracts multi-page text locally with PDF.js while preserving page numbers and paragraph structure.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isProcessing}
            aria-label="Close upload dialog"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form
          id="upload-pdf-form"
          onSubmit={handleSubmit}
          noValidate
          className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5"
        >
          {processingError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{processingError}</span>
            </div>
          )}

          <div>
            <label
              htmlFor="pdf-file-input"
              className="block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Course PDF File
            </label>
            <label
              htmlFor="pdf-file-input"
              className={`mt-1.5 flex min-h-32 flex-col items-center justify-center rounded-lg border border-dashed px-4 py-6 text-center transition-colors ${
                isProcessing
                  ? 'cursor-not-allowed border-slate-200 bg-slate-100 opacity-70 dark:border-slate-800 dark:bg-slate-950/40'
                  : 'cursor-pointer border-slate-300 bg-slate-50 hover:border-blue-600 hover:bg-slate-100/70 dark:border-slate-700 dark:bg-slate-950/60 dark:hover:border-blue-400 dark:hover:bg-slate-800/60'
              }`}
            >
              {selectedFile ? (
                <FileText className="h-6 w-6 text-blue-700 dark:text-blue-400" aria-hidden="true" />
              ) : (
                <Upload className="h-6 w-6 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              )}
              <span className="mt-2 max-w-full break-all text-sm font-medium text-slate-800 dark:text-slate-200">
                {selectedFile ? selectedFile.name : 'Choose a PDF file from your device'}
              </span>
              <span className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {selectedFile
                  ? `${formatFileSize(selectedFile.size)} · Verified extension & size`
                  : `PDF format only (.pdf), up to ${maxMb} MB per document`}
              </span>
              <input
                ref={fileInputRef}
                id="pdf-file-input"
                type="file"
                accept=".pdf,application/pdf"
                disabled={isProcessing}
                onChange={handleFileChange}
                className="sr-only"
              />
            </label>
            {errors.file && (
              <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
                {errors.file}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="upload-course-code"
                className="block text-sm font-medium text-slate-700 dark:text-slate-200"
              >
                Course Code
              </label>
              <input
                id="upload-course-code"
                type="text"
                disabled={isProcessing}
                value={courseCode}
                onChange={(e) => {
                  setCourseCode(e.target.value);
                  setErrors((prev) => ({ ...prev, courseCode: undefined }));
                }}
                placeholder="e.g. CSC 301"
                className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
              />
              {errors.courseCode && (
                <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
                  {errors.courseCode}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="upload-department"
                className="block text-sm font-medium text-slate-700 dark:text-slate-200"
              >
                Department
              </label>
              <input
                id="upload-department"
                type="text"
                disabled={isProcessing}
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="e.g. Computer Science"
                className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="upload-course-name"
              className="block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Course Title
            </label>
            <input
              id="upload-course-name"
              type="text"
              disabled={isProcessing}
              value={courseName}
              onChange={(e) => {
                setCourseName(e.target.value);
                setErrors((prev) => ({ ...prev, courseName: undefined }));
              }}
              placeholder="e.g. Operating Systems"
              className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
            />
            {errors.courseName && (
              <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
                {errors.courseName}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="upload-document-name"
              className="block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Document Title
            </label>
            <input
              id="upload-document-name"
              type="text"
              disabled={isProcessing}
              value={documentName}
              onChange={(e) => {
                setDocumentName(e.target.value);
                setErrors((prev) => ({ ...prev, documentName: undefined }));
              }}
              placeholder="e.g. Week 5 — Memory Management Lecture"
              className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
            />
            {errors.documentName && (
              <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
                {errors.documentName}
              </p>
            )}
          </div>

          {/* Upload & Processing Progress Feedback */}
          {progress && (
            <div
              role="status"
              aria-live="polite"
              className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/70"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                  {progress.stage === 'completed' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  ) : progress.stage === 'failed' ? (
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />
                  ) : (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-700 dark:text-blue-400" aria-hidden="true" />
                  )}
                  <span className="break-words">{progress.message}</span>
                </span>
                {progress.totalPages > 0 && (
                  <span className="shrink-0 font-mono text-slate-500 tabular-nums dark:text-slate-400">
                    {progress.currentPage}/{progress.totalPages} pages
                  </span>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Upload</span>
                  <span className="font-mono tabular-nums">{progress.uploadPercent}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div
                    className="h-full bg-blue-700 transition-all duration-150 dark:bg-blue-500"
                    style={{ width: `${progress.uploadPercent}%` }}
                  />
                </div>

                <div className="flex items-center justify-between pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Text Extraction</span>
                  <span className="font-mono tabular-nums">{progress.processingPercent}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div
                    className="h-full bg-emerald-600 transition-all duration-150 dark:bg-emerald-500"
                    style={{ width: `${progress.processingPercent}%` }}
                  />
                </div>
              </div>
            </div>
          )}
        </form>

        <div className="flex flex-col gap-2.5 border-t border-slate-200 bg-slate-50 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-4 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="min-w-0">
            <span className="block font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
              Uploads: {currentMonthlyUploads} / {limits.maxMonthlyPdfUploads} monthly limit
            </span>
            {isCloudSyncActive && (
              <span className="mt-0.5 block text-[11px] text-emerald-700 dark:text-emerald-400">
                Extracted text saves to your active workspace; raw PDF binary stays browser-local.
              </span>
            )}
          </div>
          <div className="flex w-full items-center gap-2.5 sm:w-auto">
            <button
              type="button"
              onClick={handleClose}
              disabled={isProcessing}
              className="flex-1 sm:flex-initial min-h-11 sm:min-h-10 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="upload-pdf-form"
              disabled={isProcessing}
              className="flex-1 sm:flex-initial min-h-11 sm:min-h-10 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-60 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
            >
              {isProcessing ? 'Processing PDF...' : 'Upload & Extract'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
