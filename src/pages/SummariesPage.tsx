import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookMarked,
  BookOpen,
  Download,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  DocumentRecord,
  FreeUsageLimits,
  ServerUsageStatusResponse,
  SummaryFormat,
  SummaryRecord,
} from '../types/domain';
import { DemoNoticeBanner } from '../components/ui/DemoNoticeBanner';
import { SummaryReaderView } from '../components/summaries/SummaryReaderView';
import { needsDocumentChunkHydration } from '../utils/authIsolation';
import { formatAcademicDate } from '../utils/formatters';
import { downloadSummaryAsPdf } from '../utils/summaryPdfExport';
import {
  formatSummaryFormatLabel,
  formatSummaryLengthLabel,
} from '../utils/summaryStructure';

interface SummariesPageProps {
  summaries: SummaryRecord[];
  documents: DocumentRecord[];
  activeSummaryId: string | null;
  limits?: FreeUsageLimits;
  serverUsage?: ServerUsageStatusResponse | null;
  isAuthenticated?: boolean;
  isCloudSyncActive?: boolean;
  isLoadingCloud?: boolean;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  onEnsureDocumentChunks?: (doc: DocumentRecord) => Promise<DocumentRecord>;
  onSelectSummary: (id: string | null) => void;
  onOpenGenerateSummaryModal: (docId?: string) => void;
  onDeleteSummary: (id: string) => void;
  onRestoreDemoSummaries: () => void;
}

export const SummariesPage: React.FC<SummariesPageProps> = ({
  summaries,
  documents,
  activeSummaryId,
  limits,
  serverUsage,
  isAuthenticated = false,
  isCloudSyncActive = false,
  isLoadingCloud = false,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  onEnsureDocumentChunks,
  onSelectSummary,
  onOpenGenerateSummaryModal,
  onDeleteSummary,
  onRestoreDemoSummaries,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [formatFilter, setFormatFilter] = useState<'all' | SummaryFormat>('all');

  const activeSummary = useMemo(
    () => summaries.find((s) => s.id === activeSummaryId) ?? null,
    [summaries, activeSummaryId],
  );

  const linkedDocument = useMemo(() => {
    if (!activeSummary) return null;
    return documents.find((d) => d.id === activeSummary.documentId) ?? null;
  }, [activeSummary, documents]);

  useEffect(() => {
    if (
      activeSummary &&
      linkedDocument &&
      needsDocumentChunkHydration(linkedDocument) &&
      onEnsureDocumentChunks
    ) {
      void onEnsureDocumentChunks(linkedDocument).catch(() => {
        // Summary reading stays functional even if source chunk hydration is unavailable
      });
    }
  }, [activeSummary, linkedDocument, onEnsureDocumentChunks]);

  const sourceDocOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const s of summaries) {
      if (!seen.has(s.documentId)) {
        seen.set(s.documentId, s.sourceDocumentName);
      }
    }
    return Array.from(seen.entries()).map(([id, name]) => ({ id, name }));
  }, [summaries]);

  const filteredSummaries = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return summaries.filter((s) => {
      const matchesDoc = sourceFilter === 'all' || s.documentId === sourceFilter;
      const matchesFormat = formatFilter === 'all' || s.format === formatFilter;
      const matchesQuery =
        !query ||
        s.title.toLowerCase().includes(query) ||
        s.courseCode.toLowerCase().includes(query) ||
        s.courseName.toLowerCase().includes(query) ||
        s.sourceDocumentName.toLowerCase().includes(query) ||
        s.consolidation.overview.toLowerCase().includes(query);
      return matchesDoc && matchesFormat && matchesQuery;
    });
  }, [summaries, searchQuery, sourceFilter, formatFilter]);

  if (activeSummary) {
    return (
      <SummaryReaderView
        summary={activeSummary}
        sourceDocument={linkedDocument}
        onBackToLibrary={() => onSelectSummary(null)}
      />
    );
  }

  const maxMonthlySummaries = limits?.maxMonthlySummaries ?? 20;
  const remainingSummaries = serverUsage?.usage.summariesRemaining ?? maxMonthlySummaries;

  return (
    <div className="space-y-6">
      {activeSummaryId && !isLoadingCloud && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-100"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
            <div>
              <p className="font-semibold">
                Summary “{activeSummaryId}” is unavailable right now
              </p>
              <p className="mt-0.5 text-xs text-amber-900/90 dark:text-amber-200/90">
                {isAuthenticated && isCloudSyncActive
                  ? 'This summary ID was not found in your cloud library or has been deleted.'
                  : 'This summary ID was not found in your active Abdullahi session or may have expired after 24 hours of inactivity.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onSelectSummary(null)}
            className="inline-flex min-h-9 shrink-0 items-center justify-center rounded-lg border border-amber-300 bg-white px-3.5 py-1.5 text-xs font-medium text-amber-950 transition-colors hover:bg-amber-100 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-100 dark:hover:bg-slate-800"
          >
            Return to Summary Library
          </button>
        </div>
      )}

      <DemoNoticeBanner
        title={
          isAuthenticated && isCloudSyncActive
            ? 'Smart PDF Summaries · Cloud Sync Active'
            : 'Abdullahi · Private Smart PDF Summaries'
        }
        description={
          isAuthenticated && isCloudSyncActive
            ? `Generate concise, detailed, chapter-by-chapter, revision-note, or simplified study summaries from extracted PDFs. Summaries sync automatically to your Firestore account. Remaining monthly summary allowance: ${remainingSummaries} of ${maxMonthlySummaries} summaries.`
            : `Generate concise, detailed, chapter-by-chapter, revision-note, or simplified study summaries from extracted PDFs. Summaries are saved privately to your active Abdullahi workspace session across page refreshes. Remaining monthly summary allowance: ${remainingSummaries} of ${maxMonthlySummaries} summaries.`
        }
      />

      {/* Toolbar */}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative flex-1 sm:min-w-[200px] sm:max-w-xs">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search summaries or course..."
              aria-label="Search smart summaries"
              className="min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-blue-400"
            />
          </div>

          <select
            aria-label="Filter summaries by source document"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="min-h-11 sm:min-h-10 w-full sm:w-auto sm:max-w-[220px] max-w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs text-slate-700 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:focus:border-blue-400"
          >
            <option value="all">All Source Documents</option>
            {sourceDocOptions.map((doc) => (
              <option key={doc.id} value={doc.id}>
                {doc.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter summaries by format"
            value={formatFilter}
            onChange={(e) => setFormatFilter(e.target.value as 'all' | SummaryFormat)}
            className="min-h-11 sm:min-h-10 w-full sm:w-auto max-w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs text-slate-700 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:focus:border-blue-400"
          >
            <option value="all">All Formats</option>
            <option value="quick">Quick Summary</option>
            <option value="detailed">Detailed Summary</option>
            <option value="chapter_by_chapter">Chapter-by-Chapter</option>
            <option value="revision_notes">Revision Notes</option>
            <option value="simplified">Simplified Explanation</option>
          </select>
        </div>

        <button
          type="button"
          onClick={() => onOpenGenerateSummaryModal()}
          className="inline-flex min-h-11 sm:min-h-10 w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>New Smart Summary</span>
        </button>
      </div>

      {/* Loading / Empty State vs Summary List */}
      {isLoadingCloud && summaries.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-14 text-center dark:border-slate-800 dark:bg-slate-900">
          <Loader2
            className="mx-auto h-7 w-7 animate-spin text-blue-700 dark:text-blue-400"
            aria-hidden="true"
          />
          <p className="mt-3 text-sm font-medium text-slate-700 dark:text-slate-300">
            Loading your saved smart summaries...
          </p>
        </div>
      ) : filteredSummaries.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center dark:border-slate-700 dark:bg-slate-900">
          <BookMarked
            className="mx-auto h-9 w-9 text-slate-400 dark:text-slate-500"
            aria-hidden="true"
          />
          <h2 className="mt-3 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            {summaries.length === 0
              ? isAuthenticated
                ? 'No saved smart summaries yet'
                : 'No smart summaries in this session yet'
              : 'No summaries match your filters'}
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600 dark:text-slate-400">
            {summaries.length === 0
              ? 'Upload an academic PDF and generate a Quick, Detailed, Chapter-by-Chapter, Revision Notes, or Simplified summary.'
              : 'Clear your search query or reset the document and format filters.'}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => onOpenGenerateSummaryModal()}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Generate Smart Summary</span>
            </button>
            {!isAuthenticated && summaries.length === 0 && (
              <button
                type="button"
                onClick={onRestoreDemoSummaries}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>Restore Demo Summary</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4">
            {filteredSummaries.map((summary) => (
              <article
                key={summary.id}
                className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5 transition-colors hover:border-slate-300 sm:flex-row sm:items-center dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                    <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">
                      {summary.courseCode}
                    </span>
                    <span className="text-slate-400" aria-hidden="true">·</span>
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {formatSummaryFormatLabel(summary.format)}
                    </span>
                    <span className="text-slate-400" aria-hidden="true">·</span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {formatSummaryLengthLabel(summary.length)}
                    </span>
                    <span className="text-slate-400" aria-hidden="true">·</span>
                    <span
                      className={`font-medium ${
                        summary.persistenceStatus === 'firestore_saved'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : summary.isDemonstrationData
                            ? 'text-slate-500 dark:text-slate-400'
                            : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {summary.isDemonstrationData
                        ? 'Demo Summary'
                        : summary.persistenceStatus === 'firestore_saved'
                          ? isAuthenticated
                            ? 'Saved in Cloud'
                            : 'Saved in Session'
                          : 'Session Workspace'}
                    </span>
                  </div>

                  <h2 className="font-display text-base font-semibold text-slate-900 break-words dark:text-slate-50">
                    {summary.title}
                  </h2>

                  <p className="line-clamp-2 text-sm text-slate-600 dark:text-slate-300">
                    {summary.consolidation.overview}
                  </p>

                  <p className="text-xs text-slate-500 tabular-nums break-words dark:text-slate-400">
                    Source PDF: {summary.sourceDocumentName} · {summary.sections.length} section
                    {summary.sections.length === 1 ? '' : 's'} · Generated{' '}
                    {formatAcademicDate(summary.createdAt)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onSelectSummary(summary.id)}
                    className="inline-flex min-h-11 sm:min-h-10 flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
                  >
                    <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Open Summary</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadSummaryAsPdf(summary)}
                    aria-label={`Download PDF for ${summary.title}`}
                    className="inline-flex min-h-11 sm:min-h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteSummary(summary.id)}
                    aria-label={`Delete ${summary.title}`}
                    className="inline-flex min-h-11 sm:min-h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-red-700 transition-colors hover:border-red-200 hover:bg-red-50 dark:border-slate-700 dark:bg-slate-950 dark:text-red-400 dark:hover:border-red-900 dark:hover:bg-red-950/40 whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Delete</span>
                  </button>
                </div>
              </article>
            ))}
          </div>

          {hasMore && onLoadMore && (
            <div className="pt-2 text-center">
              <button
                type="button"
                onClick={onLoadMore}
                disabled={isLoadingMore}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
              >
                {isLoadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                <span>{isLoadingMore ? 'Loading more...' : 'Load More Summaries'}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
