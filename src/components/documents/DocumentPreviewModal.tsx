import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookMarked,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FileText,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import type { DocumentRecord } from '../../types/domain';
import { StatusText } from '../ui/StatusText';
import {
  formatAcademicDate,
  formatCharacterCount,
  formatDurationMs,
  formatFileSize,
} from '../../utils/formatters';

interface DocumentPreviewModalProps {
  document: DocumentRecord | null;
  isHydratingChunks?: boolean;
  onClose: () => void;
  onGenerateObj?: (doc: DocumentRecord) => void;
  onGenerateTheory?: (doc: DocumentRecord) => void;
  onSummarizeDocument?: (doc: DocumentRecord) => void;
}

export const DocumentPreviewModal: React.FC<DocumentPreviewModalProps> = ({
  document,
  isHydratingChunks = false,
  onClose,
  onGenerateObj,
  onGenerateTheory,
  onSummarizeDocument,
}) => {
  const [selectedPageNumber, setSelectedPageNumber] = useState(1);
  const [pageSearch, setPageSearch] = useState('');

  useEffect(() => {
    setSelectedPageNumber(1);
    setPageSearch('');
  }, [document?.id]);

  const pages = document?.pages ?? [];

  const matchingPages = useMemo(() => {
    const query = pageSearch.trim().toLowerCase();
    if (!query) return pages;
    return pages.filter((p) => p.text.toLowerCase().includes(query));
  }, [pages, pageSearch]);

  if (!document) return null;

  const activePage =
    pages.find((p) => p.pageNumber === selectedPageNumber) ?? pages[0] ?? null;

  const totalPages = document.metadata?.pageCount ?? document.pageCount;
  const extractedLength = document.metadata?.extractedTextLength ?? 0;
  const durationMs = document.metadata?.processingDurationMs ?? 0;
  const uploadedAt = document.metadata?.uploadedAt ?? document.uploadDate;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-2 sm:p-6 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="doc-preview-title"
    >
      <div className="flex max-h-[92dvh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex flex-col gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-6 sm:py-4 md:flex-row md:items-start md:justify-between dark:border-slate-800">
          <div className="flex items-start justify-between gap-3 min-w-0">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-mono font-medium text-blue-700 dark:text-blue-400">
                  {document.courseCode}
                </span>
                <span aria-hidden="true">·</span>
                <span className="break-words">{document.courseName}</span>
                <span aria-hidden="true">·</span>
                <span>{document.department}</span>
              </div>
              <h2
                id="doc-preview-title"
                className="mt-1 break-words sm:truncate font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-50"
              >
                {document.name}
              </h2>
              <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                Original file: {document.fileName}
                {document.persistenceStatus === 'firestore_saved'
                  ? ' · Extracted text synced in Cloud (original binary PDF stays session-only)'
                  : ''}
              </p>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close document preview"
              className="md:hidden inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onGenerateObj &&
              document.status === 'ready' &&
              !document.isDemonstrationData &&
              (pages.length > 0 || document.persistenceStatus === 'firestore_saved') && (
                <button
                  type="button"
                  onClick={() => onGenerateObj(document)}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
                >
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Generate OBJ</span>
                </button>
              )}
            {onGenerateTheory &&
              document.status === 'ready' &&
              !document.isDemonstrationData &&
              (pages.length > 0 || document.persistenceStatus === 'firestore_saved') && (
                <button
                  type="button"
                  onClick={() => onGenerateTheory(document)}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-blue-700 bg-white px-3 py-2 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-50 dark:border-blue-400 dark:bg-slate-950 dark:text-blue-400 dark:hover:bg-blue-950/40 whitespace-nowrap"
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Generate Theory</span>
                </button>
              )}
            {onSummarizeDocument &&
              document.status === 'ready' &&
              !document.isDemonstrationData &&
              (pages.length > 0 || document.persistenceStatus === 'firestore_saved') && (
                <button
                  type="button"
                  onClick={() => onSummarizeDocument(document)}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <BookMarked className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Smart Summary</span>
                </button>
              )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close document preview"
              className="hidden md:inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Metadata Strip */}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-b border-slate-200 bg-slate-50 px-4 py-3 text-xs sm:grid-cols-3 sm:px-6 sm:py-3.5 lg:grid-cols-6 dark:border-slate-800 dark:bg-slate-950/60">
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Extraction Status</dt>
            <dd className="mt-1">
              <StatusText status={document.status} isDemo={document.isDemonstrationData} />
            </dd>
          </div>
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Pages</dt>
            <dd className="mt-1 font-mono font-medium text-slate-900 tabular-nums dark:text-slate-100">
              {totalPages} pages
            </dd>
          </div>
          <div>
            <dt className="text-slate-500 dark:text-slate-400">File Size</dt>
            <dd className="mt-1 font-mono font-medium text-slate-900 tabular-nums dark:text-slate-100">
              {formatFileSize(document.fileSizeBytes)}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Extracted Length</dt>
            <dd className="mt-1 font-mono font-medium text-slate-900 tabular-nums dark:text-slate-100">
              {document.isDemonstrationData
                ? 'Demo record'
                : formatCharacterCount(document.extractedTextLength ?? extractedLength)}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Processing Time</dt>
            <dd className="mt-1 font-mono font-medium text-slate-900 tabular-nums dark:text-slate-100">
              {document.isDemonstrationData ? '—' : formatDurationMs(durationMs)}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Uploaded</dt>
            <dd className="mt-1 font-mono font-medium text-slate-900 tabular-nums dark:text-slate-100">
              {formatAcademicDate(uploadedAt)}
            </dd>
          </div>
        </dl>

        {/* Body */}
        {document.status === 'no_text_ocr_required' ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 py-14 text-center">
            <AlertTriangle className="h-9 w-9 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <h3 className="mt-3 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              No Selectable Text Found (OCR Not Supported)
            </h3>
            <p className="mt-1.5 max-w-lg text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              {document.extractionError ??
                'This PDF appears to be a scanned or image-only document. ExamForge extracts embedded text layers only and does not run OCR.'}
            </p>
          </div>
        ) : isHydratingChunks && pages.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 py-14 text-center">
            <Loader2 className="h-8 w-8 animate-spin text-blue-700 dark:text-blue-400" aria-hidden="true" />
            <h3 className="mt-3 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Loading Saved Document Pages
            </h3>
            <p className="mt-1.5 max-w-lg text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Retrieving extracted text chunks from your cloud workspace...
            </p>
          </div>
        ) : pages.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 py-14 text-center">
            <FileText className="h-9 w-9 text-slate-400 dark:text-slate-500" aria-hidden="true" />
            <h3 className="mt-3 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              {document.isDemonstrationData
                ? 'Sample Demonstration Document'
                : 'No Extracted Pages Available'}
            </h3>
            <p className="mt-1.5 max-w-lg text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              {document.isDemonstrationData
                ? 'This entry is a labelled demonstration record. Upload a real PDF lecture document using "Upload Document" to extract and inspect page-by-page text.'
                : 'No extracted page text is stored for this record.'}
            </p>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col md:flex-row">
            {/* Page Navigation Sidebar */}
            <aside
              aria-label="Extracted document pages"
              className="w-full shrink-0 border-b border-slate-200 bg-slate-50/70 md:w-64 md:border-b-0 md:border-r dark:border-slate-800 dark:bg-slate-950/40 flex flex-col"
            >
              <div className="border-b border-slate-200 p-3 dark:border-slate-800">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={pageSearch}
                    onChange={(e) => setPageSearch(e.target.value)}
                    placeholder="Find text in pages..."
                    aria-label="Search extracted pages"
                    className="min-h-10 sm:min-h-9 w-full rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 py-1.5 text-base sm:text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-blue-400"
                  />
                </div>
                {document.sectionPlan && document.sectionPlan.length > 0 && (
                  <p className="mt-2 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                    Gemini-ready sections: {document.sectionPlan.length}
                  </p>
                )}
              </div>

              <div className="max-h-32 overflow-y-auto p-2 space-y-1 md:max-h-none md:flex-1">
                {matchingPages.length === 0 ? (
                  <p className="px-2 py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                    No pages match "{pageSearch}".
                  </p>
                ) : (
                  matchingPages.map((p) => {
                    const active = activePage?.pageNumber === p.pageNumber;
                    return (
                      <button
                        key={p.pageNumber}
                        type="button"
                        onClick={() => setSelectedPageNumber(p.pageNumber)}
                        aria-current={active ? 'page' : undefined}
                        className={`flex min-h-10 sm:min-h-0 w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs transition-colors ${
                          active
                            ? 'bg-blue-50 font-semibold text-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                            : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <span className="font-mono tabular-nums">Page {p.pageNumber}</span>
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                          {p.hasExtractableText ? `${p.wordCount}w` : 'Blank'}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </aside>

            {/* Page Content Reader */}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5 sm:px-5 sm:py-3 dark:border-slate-800">
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                    Page {activePage?.pageNumber ?? 1} of {pages.length}
                  </span>
                  {activePage && (
                    <span className="ml-2 text-slate-500 tabular-nums dark:text-slate-400">
                      · {activePage.wordCount} words · {formatCharacterCount(activePage.characterCount)}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!activePage || activePage.pageNumber <= 1}
                    onClick={() =>
                      setSelectedPageNumber((prev) => Math.max(1, prev - 1))
                    }
                    aria-label="Previous page"
                    className="inline-flex min-h-10 sm:min-h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Prev</span>
                  </button>
                  <button
                    type="button"
                    disabled={!activePage || activePage.pageNumber >= pages.length}
                    onClick={() =>
                      setSelectedPageNumber((prev) => Math.min(pages.length, prev + 1))
                    }
                    aria-label="Next page"
                    className="inline-flex min-h-10 sm:min-h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <span>Next</span>
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
                {activePage && activePage.hasExtractableText ? (
                  <div className="max-w-3xl break-words whitespace-pre-line text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                    {activePage.text}
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-400">
                    Page {activePage?.pageNumber ?? 1} contains no extractable text layer.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
