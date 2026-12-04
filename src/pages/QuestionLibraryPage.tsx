import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Eye,
  FileText,
  Loader2,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type { FreeUsageLimits, QuestionSet } from '../types/domain';
import { DemoNoticeBanner } from '../components/ui/DemoNoticeBanner';
import { countNonDemoQuestionSets } from '../utils/authIsolation';
import { formatAcademicDate } from '../utils/formatters';

interface QuestionLibraryPageProps {
  questionSets: QuestionSet[];
  limits: FreeUsageLimits;
  isAuthenticated?: boolean;
  isCloudSyncActive?: boolean;
  isLoadingCloud?: boolean;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  onOpenQuestionSet: (set: QuestionSet) => void;
  onOpenGenerateModal: () => void;
  onOpenGenerateTheoryModal: () => void;
  onDeleteQuestionSet: (id: string) => void;
  onRestoreDemoQuestionSets: () => void;
}

export const QuestionLibraryPage: React.FC<QuestionLibraryPageProps> = ({
  questionSets,
  limits,
  isAuthenticated = false,
  isCloudSyncActive = false,
  isLoadingCloud = false,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  onOpenQuestionSet,
  onOpenGenerateModal,
  onOpenGenerateTheoryModal,
  onDeleteQuestionSet,
  onRestoreDemoQuestionSets,
}) => {
  const [searchQuery, setSearchQuery] = useState('');

  const filteredSets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return questionSets;
    return questionSets.filter(
      (set) =>
        set.name.toLowerCase().includes(q) ||
        set.sourceDocumentName.toLowerCase().includes(q) ||
        set.courseCode.toLowerCase().includes(q) ||
        set.courseName.toLowerCase().includes(q),
    );
  }, [questionSets, searchQuery]);

  const renderVerificationCell = (set: QuestionSet) => {
    const summary = set.verificationSummary;
    if (!summary) {
      return (
        <span className="text-xs text-slate-500 dark:text-slate-400">Not verified</span>
      );
    }

    const parts: string[] = [];
    if (summary.verifiedCount > 0) parts.push(`${summary.verifiedCount} Verified`);
    if (summary.needsReviewCount > 0) parts.push(`${summary.needsReviewCount} Review`);
    if (summary.unsupportedCount > 0) parts.push(`${summary.unsupportedCount} Unsupported`);
    if (summary.failedCount > 0) parts.push(`${summary.failedCount} Failed`);
    if (parts.length === 0) parts.push('Not verified');

    const hasCritical = summary.unsupportedCount > 0 || summary.failedCount > 0;
    const hasReview = summary.needsReviewCount > 0;

    return (
      <span
        className={`inline-flex items-center gap-1.5 font-mono text-xs tabular-nums ${
          hasCritical
            ? 'text-red-700 dark:text-red-400'
            : hasReview
              ? 'text-amber-700 dark:text-amber-400'
              : 'text-emerald-700 dark:text-emerald-400'
        }`}
      >
        {hasCritical ? (
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ) : hasReview ? (
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        )}
        <span>{parts.join(' · ')}</span>
      </span>
    );
  };

  return (
    <div className="space-y-6">
      <DemoNoticeBanner
        title={
          isAuthenticated && isCloudSyncActive
            ? 'Question Library · Cloud Sync Active'
            : 'Abdullahi · Private Question Library'
        }
        description={
          isAuthenticated && isCloudSyncActive
            ? 'Generated OBJ sets, Theory sets, model answers, and verification results are saved automatically to your private Firestore account across sessions and devices.'
            : 'Generated OBJ sets, Theory sets, model answers, and verification results are saved privately to your active Abdullahi workspace session across page refreshes, while sample demonstration sets remain labelled and excluded from your saved-set limit.'
        }
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-sm">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search question set or source PDF..."
            aria-label="Search question library"
            className="min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-blue-400"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
          <p className="w-full sm:w-auto font-mono text-xs text-slate-600 tabular-nums dark:text-slate-400">
            Saved Sets: {countNonDemoQuestionSets(questionSets)} / {limits.maxSavedQuestionSets} limit
          </p>
          <button
            type="button"
            onClick={onOpenGenerateModal}
            className="inline-flex min-h-11 sm:min-h-10 flex-1 sm:flex-initial items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Generate OBJ</span>
          </button>
          <button
            type="button"
            onClick={onOpenGenerateTheoryModal}
            className="inline-flex min-h-11 sm:min-h-10 flex-1 sm:flex-initial items-center justify-center gap-2 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
          >
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Generate Theory</span>
          </button>
        </div>
      </div>

      {isLoadingCloud && questionSets.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-14 text-center dark:border-slate-800 dark:bg-slate-900">
          <Loader2
            className="mx-auto h-7 w-7 animate-spin text-blue-700 dark:text-blue-400"
            aria-hidden="true"
          />
          <p className="mt-3 text-sm font-medium text-slate-700 dark:text-slate-300">
            Loading your saved question sets...
          </p>
        </div>
      ) : filteredSets.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center dark:border-slate-700 dark:bg-slate-900">
          <BookOpen
            className="mx-auto h-9 w-9 text-slate-400 dark:text-slate-500"
            aria-hidden="true"
          />
          <h2 className="mt-3 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            {questionSets.length === 0
              ? 'Your Question Library is empty'
              : 'No question sets match your search'}
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600 dark:text-slate-400">
            {questionSets.length === 0
              ? 'Generated OBJ and theory sets saved from course PDFs will appear here.'
              : 'Adjust your search query to view saved sets.'}
          </p>
          {!isAuthenticated && questionSets.length === 0 && (
            <button
              type="button"
              onClick={onRestoreDemoQuestionSets}
              className="mt-6 inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>Restore Demo Question Sets</span>
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          {/* Desktop Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-3.5">Question Set Name</th>
                  <th className="px-5 py-3.5">Source Document</th>
                  <th className="px-5 py-3.5 text-right">OBJ</th>
                  <th className="px-5 py-3.5 text-right">Theory</th>
                  <th className="px-5 py-3.5">Verification</th>
                  <th className="px-5 py-3.5">Date Generated</th>
                  <th className="px-5 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredSets.map((set) => (
                  <tr
                    key={set.id}
                    className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-5 py-4">
                      <p className="font-medium text-slate-900 dark:text-slate-100">
                        {set.name}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono">{set.courseCode}</span> · {set.courseName} ·{' '}
                        <span
                          className={`font-medium ${
                            set.persistenceStatus === 'firestore_saved'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {set.isDemonstrationData || set.persistenceStatus === 'demonstration'
                            ? 'Demo Set'
                            : set.persistenceStatus === 'firestore_saved'
                              ? isAuthenticated
                                ? 'Saved in Firestore'
                                : 'Saved in Session'
                              : 'Session Workspace'}
                        </span>
                      </p>
                    </td>
                    <td className="px-5 py-4 text-xs text-slate-600 dark:text-slate-300">
                      {set.sourceDocumentName}
                    </td>
                    <td className="px-5 py-4 text-right font-mono text-sm font-medium text-slate-900 tabular-nums dark:text-slate-100">
                      {set.objCount}
                    </td>
                    <td className="px-5 py-4 text-right font-mono text-sm font-medium text-slate-900 tabular-nums dark:text-slate-100">
                      {set.theoryCount}
                    </td>
                    <td className="px-5 py-4 whitespace-nowrap">
                      {renderVerificationCell(set)}
                    </td>
                    <td className="px-5 py-4 font-mono text-xs text-slate-600 tabular-nums dark:text-slate-300 whitespace-nowrap">
                      {formatAcademicDate(set.dateGenerated)}
                    </td>
                    <td className="px-5 py-4 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenQuestionSet(set)}
                          aria-label={`Open ${set.name}`}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Open</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteQuestionSet(set.id)}
                          aria-label={`Delete ${set.name}`}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 transition-colors hover:border-red-200 hover:bg-red-50 dark:border-slate-700 dark:bg-slate-950 dark:text-red-400 dark:hover:border-red-900 dark:hover:bg-red-950/40 whitespace-nowrap"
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

          {/* Mobile Card List */}
          <ul className="divide-y divide-slate-200 md:hidden dark:divide-slate-800">
            {filteredSets.map((set) => (
              <li key={set.id} className="space-y-3 p-4">
                <div>
                  <p className="text-sm font-medium text-slate-900 break-words dark:text-slate-100">
                    {set.name}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 break-words dark:text-slate-400">
                    Source: {set.sourceDocumentName} ·{' '}
                    {set.isDemonstrationData || set.persistenceStatus === 'demonstration'
                      ? 'Demo Set'
                      : set.persistenceStatus === 'firestore_saved'
                        ? isAuthenticated
                          ? 'Saved in Firestore'
                          : 'Saved in Session'
                        : 'Session Workspace'}
                  </p>
                  <p className="mt-1 font-mono text-xs text-slate-600 tabular-nums dark:text-slate-300">
                    {set.objCount} OBJ · {set.theoryCount} Theory · {formatAcademicDate(set.dateGenerated)}
                  </p>
                  <div className="mt-1.5">{renderVerificationCell(set)}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenQuestionSet(set)}
                    aria-label={`Open ${set.name}`}
                    className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3 py-2 text-xs font-medium text-white dark:bg-blue-600"
                  >
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Open Set</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteQuestionSet(set.id)}
                    aria-label={`Delete ${set.name}`}
                    className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-red-700 dark:border-slate-700 dark:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Delete</span>
                  </button>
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
                <span>{isLoadingMore ? 'Loading more...' : 'Load More Question Sets'}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
