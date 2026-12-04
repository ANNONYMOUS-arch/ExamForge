import React, { useMemo, useState } from 'react';
import { BookMarked, BookOpen, Eye, FileText, Loader2, RotateCcw, Search, Trash2, Upload } from 'lucide-react';
import type { AppRoute, DocumentRecord, ProcessingStatus } from '../types/domain';
import { DemoNoticeBanner } from '../components/ui/DemoNoticeBanner';
import { StatusText } from '../components/ui/StatusText';
import { hasDocumentExtractableText } from '../utils/authIsolation';
import {
  formatAcademicDate,
  formatCharacterCount,
  formatFileSize,
} from '../utils/formatters';

interface DocumentsPageProps {
  documents: DocumentRecord[];
  isAuthenticated?: boolean;
  isCloudSyncActive?: boolean;
  isLoadingCloud?: boolean;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  onOpenUploadModal: () => void;
  onPreviewDocument: (doc: DocumentRecord) => void;
  onGenerateObj: (doc: DocumentRecord) => void;
  onGenerateTheory: (doc: DocumentRecord) => void;
  onSummarizeDocument: (doc: DocumentRecord) => void;
  onDeleteDocument: (id: string) => void;
  onRestoreDemoDocuments: () => void;
  onNavigate: (to: AppRoute) => void;
}

type StatusFilter = 'all' | ProcessingStatus;

export const DocumentsPage: React.FC<DocumentsPageProps> = ({
  documents,
  isAuthenticated = false,
  isCloudSyncActive = false,
  isLoadingCloud = false,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  onOpenUploadModal,
  onPreviewDocument,
  onGenerateObj,
  onGenerateTheory,
  onSummarizeDocument,
  onDeleteDocument,
  onRestoreDemoDocuments,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const filteredDocuments = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return documents.filter((doc) => {
      const matchesStatus = statusFilter === 'all' || doc.status === statusFilter;
      const matchesQuery =
        !query ||
        doc.name.toLowerCase().includes(query) ||
        doc.courseName.toLowerCase().includes(query) ||
        doc.courseCode.toLowerCase().includes(query) ||
        doc.department.toLowerCase().includes(query);
      return matchesStatus && matchesQuery;
    });
  }, [documents, searchQuery, statusFilter]);

  return (
    <div className="space-y-6">
      <DemoNoticeBanner
        title={
          isAuthenticated && isCloudSyncActive
            ? 'Course Materials & Cloud-Synced Text Extraction'
            : 'Abdullahi · Private Course Materials & PDF Extraction'
        }
        description={
          isAuthenticated && isCloudSyncActive
            ? 'Upload a course PDF to extract multi-page text with PDF.js. Document metadata and extracted text chunks sync to your private Firestore account across devices; original binary PDF files remain browser-session-only.'
            : 'Upload a course PDF to extract multi-page text with PDF.js, inspect extracted pages, and generate OBJ questions, Theory questions, or Smart Summaries. Uploaded documents are saved privately to your active Abdullahi workspace session across page refreshes (demo preview entries remain labelled).'
        }
      />

      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1 sm:max-w-xs">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search course code or document..."
              aria-label="Search uploaded PDF documents"
              className="min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-blue-400"
            />
          </div>

          <div
            role="group"
            aria-label="Filter documents by status"
            className="flex w-full sm:w-auto max-w-full overflow-x-auto rounded-lg bg-slate-100 p-1 dark:bg-slate-800"
          >
            {(
              [
                { value: 'all', label: 'All' },
                { value: 'ready', label: 'Extracted' },
                { value: 'no_text_ocr_required', label: 'OCR Needed' },
                { value: 'preview_only', label: 'Demo Preview' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.value}
                type="button"
                onClick={() => setStatusFilter(tab.value)}
                className={`min-h-10 sm:min-h-0 flex-1 sm:flex-initial rounded-md px-2.5 sm:px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  statusFilter === tab.value
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-50'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenUploadModal}
          className="inline-flex min-h-11 sm:min-h-10 w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
        >
          <Upload className="h-4 w-4" aria-hidden="true" />
          <span>Upload Document</span>
        </button>
      </div>

      {/* Loading / Empty State vs Populated Table */}
      {isLoadingCloud && documents.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-14 text-center dark:border-slate-800 dark:bg-slate-900">
          <Loader2
            className="mx-auto h-7 w-7 animate-spin text-blue-700 dark:text-blue-400"
            aria-hidden="true"
          />
          <p className="mt-3 text-sm font-medium text-slate-700 dark:text-slate-300">
            Loading your saved documents...
          </p>
        </div>
      ) : filteredDocuments.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center dark:border-slate-700 dark:bg-slate-900">
          <FileText
            className="mx-auto h-9 w-9 text-slate-400 dark:text-slate-500"
            aria-hidden="true"
          />
          <h2 className="mt-3 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            {documents.length === 0
              ? 'No PDF documents uploaded yet'
              : 'No documents match your filter'}
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600 dark:text-slate-400">
            {documents.length === 0
              ? 'Upload your first lecture PDF to extract pages and inspect normalized course text.'
              : 'Try clearing your search query or switching the status filter.'}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onOpenUploadModal}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>Upload PDF</span>
            </button>
            {!isAuthenticated && documents.length === 0 && (
              <button
                type="button"
                onClick={onRestoreDemoDocuments}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>Restore Demo Documents</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          {/* Desktop Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3.5">Document Name</th>
                  <th className="px-4 py-3.5">Course</th>
                  <th className="px-4 py-3.5">Upload Date</th>
                  <th className="px-4 py-3.5">Processing Status</th>
                  <th className="px-4 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredDocuments.map((doc) => (
                  <tr
                    key={doc.id}
                    className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-4 py-3.5">
                      <p className="font-medium text-slate-900 dark:text-slate-100">
                        {doc.name}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                        {doc.fileName} · {doc.pageCount} pages · {formatFileSize(doc.fileSizeBytes)}
                        {(doc.extractedTextLength ?? doc.metadata?.extractedTextLength ?? 0) > 0 && (
                          <> · {formatCharacterCount(doc.extractedTextLength ?? doc.metadata?.extractedTextLength ?? 0)}</>
                        )}
                        {doc.isDemonstrationData
                          ? ' · Demo Preview'
                          : doc.persistenceStatus === 'firestore_saved'
                            ? isAuthenticated
                              ? ' · Saved in Cloud'
                              : ' · Saved in Session'
                            : ' · Session Workspace'}
                      </p>
                    </td>
                    <td className="px-4 py-3.5">
                      <p className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100">
                        {doc.courseCode}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                        {doc.courseName}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-slate-600 tabular-nums dark:text-slate-300 whitespace-nowrap">
                      {formatAcademicDate(doc.uploadDate)}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <StatusText status={doc.status} isDemo={doc.isDemonstrationData} />
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {hasDocumentExtractableText(doc) && (
                          <>
                            <button
                              type="button"
                              onClick={() => onGenerateObj(doc)}
                              aria-label={`Generate OBJ for ${doc.name}`}
                              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-blue-700 px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
                            >
                              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Generate OBJ</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onGenerateTheory(doc)}
                              aria-label={`Generate Theory for ${doc.name}`}
                              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-blue-700 bg-white px-2.5 py-1.5 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-50 dark:border-blue-400 dark:bg-slate-950 dark:text-blue-400 dark:hover:bg-blue-950/40 whitespace-nowrap"
                            >
                              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Generate Theory</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onSummarizeDocument(doc)}
                              aria-label={`Summarize ${doc.name}`}
                              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                            >
                              <BookMarked className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Summarize</span>
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => onPreviewDocument(doc)}
                          aria-label={`Preview ${doc.name}`}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Preview</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteDocument(doc.id)}
                          aria-label={`Delete ${doc.name}`}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 transition-colors hover:border-red-200 hover:bg-red-50 dark:border-slate-700 dark:bg-slate-950 dark:text-red-400 dark:hover:border-red-900 dark:hover:bg-red-950/40 whitespace-nowrap"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked List */}
          <ul className="divide-y divide-slate-200 md:hidden dark:divide-slate-800">
            {filteredDocuments.map((doc) => (
              <li key={doc.id} className="space-y-3 p-4">
                <div>
                  <p className="text-sm font-medium text-slate-900 break-words dark:text-slate-100">
                    {doc.name}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 tabular-nums break-words dark:text-slate-400">
                    <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                      {doc.courseCode}
                    </span>{' '}
                    · {doc.courseName} · {doc.pageCount}p · {formatAcademicDate(doc.uploadDate)}
                  </p>
                </div>
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusText status={doc.status} isDemo={doc.isDemonstrationData} />
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      ·{' '}
                      {doc.isDemonstrationData
                        ? 'Demo Preview'
                        : doc.persistenceStatus === 'firestore_saved'
                          ? isAuthenticated
                            ? 'Saved in Cloud'
                            : 'Saved in Session'
                          : 'Session Workspace'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {hasDocumentExtractableText(doc) && (
                      <>
                        <button
                          type="button"
                          onClick={() => onGenerateObj(doc)}
                          aria-label={`Generate OBJ for ${doc.name}`}
                          className="min-h-11 rounded-lg bg-blue-700 px-3 py-2 text-xs font-medium text-white dark:bg-blue-600"
                        >
                          Generate OBJ
                        </button>
                        <button
                          type="button"
                          onClick={() => onGenerateTheory(doc)}
                          aria-label={`Generate Theory for ${doc.name}`}
                          className="min-h-11 rounded-lg border border-blue-700 bg-white px-3 py-2 text-xs font-medium text-blue-700 dark:border-blue-400 dark:bg-slate-950 dark:text-blue-400"
                        >
                          Generate Theory
                        </button>
                        <button
                          type="button"
                          onClick={() => onSummarizeDocument(doc)}
                          aria-label={`Summarize ${doc.name}`}
                          className="col-span-2 min-h-11 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        >
                          Summarize
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => onPreviewDocument(doc)}
                      aria-label={`Preview ${doc.name}`}
                      className="min-h-11 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteDocument(doc.id)}
                      aria-label={`Delete ${doc.name}`}
                      className="min-h-11 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-red-700 dark:border-slate-700 dark:text-red-400"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>

          {hasMore && onLoadMore && (
            <div className="border-t border-slate-200 bg-slate-50 px-4 py-3 text-center dark:border-slate-800 dark:bg-slate-950/60">
              <button
                type="button"
                onClick={onLoadMore}
                disabled={isLoadingMore}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
              >
                {isLoadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                <span>{isLoadingMore ? 'Loading more...' : 'Load More Documents'}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
