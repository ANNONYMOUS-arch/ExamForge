import React from 'react';
import { ArrowRight, BookMarked, BookOpen, FileText, Upload } from 'lucide-react';
import { DEMO_WORKSPACE_NAME } from '../config/authConfig';
import type {
  ActivityEntry,
  AppRoute,
  DocumentRecord,
  FreeUsageLimits,
  QuestionSet,
  UserProfile,
} from '../types/domain';
import { DemoNoticeBanner } from '../components/ui/DemoNoticeBanner';
import { GettingStartedSection } from '../components/dashboard/GettingStartedSection';
import {
  countNonDemoDocuments,
  countNonDemoQuestionSets,
} from '../utils/authIsolation';
import { formatAcademicDate } from '../utils/formatters';

interface DashboardPageProps {
  profile: UserProfile;
  documents: DocumentRecord[];
  questionSets: QuestionSet[];
  recentActivity: ActivityEntry[];
  limits: FreeUsageLimits;
  isAuthenticated?: boolean;
  isCloudSyncActive?: boolean;
  onNavigate: (to: AppRoute) => void;
  onOpenUploadModal: () => void;
  onOpenGenerateModal: (docId?: string) => void;
  onOpenGenerateTheoryModal: (docId?: string) => void;
  onOpenGenerateSummaryModal: (docId?: string) => void;
  onOpenQuestionSet: (set: QuestionSet) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  profile,
  documents,
  questionSets,
  recentActivity,
  limits,
  isAuthenticated = false,
  isCloudSyncActive = false,
  onNavigate,
  onOpenUploadModal,
  onOpenGenerateModal,
  onOpenGenerateTheoryModal,
  onOpenGenerateSummaryModal,
  onOpenQuestionSet,
}) => {
  const uploadedDocumentsCount = countNonDemoDocuments(documents);
  const savedQuestionSetsCount = countNonDemoQuestionSets(questionSets);
  const totalObjQuestions = questionSets.reduce((sum, s) => sum + s.objCount, 0);
  const totalTheoryQuestions = questionSets.reduce((sum, s) => sum + s.theoryCount, 0);
  const totalQuestionsGenerated = totalObjQuestions + totalTheoryQuestions;
  const firstQuestionSet = questionSets[0] ?? null;

  return (
    <div className="space-y-8">
      <DemoNoticeBanner
        title={
          isAuthenticated && isCloudSyncActive
            ? 'Authenticated Study Workspace · Cloud Sync Active'
            : `${DEMO_WORKSPACE_NAME} · Private Demo Workspace`
        }
        description={
          isAuthenticated && isCloudSyncActive
            ? 'Upload a text-based PDF to extract pages, generate OBJ or Theory questions, verify answers against extracted pages, or create Smart PDF Summaries. Your extracted text, question sets, verifications, and summaries are saved privately in Firestore across sessions and devices (raw binary PDFs remain browser-session-only).'
            : `You're using the ${DEMO_WORKSPACE_NAME} Demo Workspace. Your documents and generated materials are private to your session. Uploads, extracted pages, question sets, verifications, and summaries persist across page refreshes for up to 24 hours of inactivity, while sample previews remain excluded from your workspace limits.`
        }
      />

      {/* Welcome Header */}
      <section className="flex flex-col gap-4 border-b border-slate-200 pb-6 xl:flex-row xl:items-center xl:justify-between dark:border-slate-800">
        <div className="min-w-0">
          <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
            {profile.faculty} · {profile.department}
          </p>
          <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            {isAuthenticated ? `Welcome back, ${profile.fullName}` : `Welcome to ${DEMO_WORKSPACE_NAME}`}
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Prepare grounded objective and theory examination sets from your uploaded lecture materials.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap sm:items-center sm:gap-3">
          <button
            type="button"
            onClick={onOpenUploadModal}
            className="order-first col-span-2 sm:order-last sm:col-span-1 inline-flex min-h-11 sm:min-h-10 items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            <span>Upload PDF</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenGenerateModal()}
            className="inline-flex min-h-11 sm:min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <BookOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Generate OBJ</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenGenerateTheoryModal()}
            className="inline-flex min-h-11 sm:min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Generate Theory</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenGenerateSummaryModal()}
            className="col-span-2 sm:col-span-1 inline-flex min-h-11 sm:min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <BookMarked className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Smart Summary</span>
          </button>
        </div>
      </section>

      {/* Summary Metrics (Compact Single-Column on Phones, Multi-Column Grid on Tablet/Desktop) */}
      <section aria-label="Workspace summary metrics">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:block sm:p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Uploaded Documents
              </p>
              <p className="mt-0.5 sm:mt-1 text-xs text-slate-500 sm:hidden dark:text-slate-400">
                Allowance: {limits.maxMonthlyPdfUploads} PDFs / month
              </p>
            </div>
            <p className="shrink-0 font-mono text-2xl font-semibold text-slate-900 tabular-nums sm:mt-2 dark:text-slate-50">
              {uploadedDocumentsCount}
            </p>
            <p className="mt-1 hidden text-xs text-slate-500 sm:block dark:text-slate-400">
              Allowance: {limits.maxMonthlyPdfUploads} PDFs / month
            </p>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:block sm:p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Total Questions Available
              </p>
              <p className="mt-0.5 text-xs text-slate-500 tabular-nums sm:hidden dark:text-slate-400">
                {totalObjQuestions} OBJ · {totalTheoryQuestions} Theory
              </p>
            </div>
            <p className="shrink-0 font-mono text-2xl font-semibold text-slate-900 tabular-nums sm:mt-2 dark:text-slate-50">
              {totalQuestionsGenerated}
            </p>
            <p className="mt-1 hidden text-xs text-slate-500 tabular-nums sm:block dark:text-slate-400">
              {totalObjQuestions} OBJ · {totalTheoryQuestions} Theory
            </p>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:block sm:p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Saved Question Sets
              </p>
              <p className="mt-0.5 text-xs text-slate-500 tabular-nums sm:hidden dark:text-slate-400">
                Limit: {limits.maxSavedQuestionSets} sets (samples excluded)
              </p>
            </div>
            <p className="shrink-0 font-mono text-2xl font-semibold text-slate-900 tabular-nums sm:mt-2 dark:text-slate-50">
              {savedQuestionSetsCount}
            </p>
            <p className="mt-1 hidden text-xs text-slate-500 tabular-nums sm:block dark:text-slate-400">
              Limit: {limits.maxSavedQuestionSets} sets (samples excluded)
            </p>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:block sm:p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Configured Generation Cap
              </p>
              <p className="mt-0.5 text-xs text-slate-500 sm:hidden dark:text-slate-400">
                Max OBJ / Theory per request
              </p>
            </div>
            <p className="shrink-0 font-mono text-2xl font-semibold text-slate-900 tabular-nums sm:mt-2 dark:text-slate-50">
              {limits.maxObjQuestionsPerGeneration} / {limits.maxTheoryQuestionsPerGeneration}
            </p>
            <p className="mt-1 hidden text-xs text-slate-500 sm:block dark:text-slate-400">
              Max OBJ / Theory per request
            </p>
          </div>
        </div>
      </section>

      <GettingStartedSection
        documents={documents}
        limits={limits}
        onNavigate={onNavigate}
        onOpenUploadModal={onOpenUploadModal}
        onOpenGenerateModal={onOpenGenerateModal}
        onOpenGenerateTheoryModal={onOpenGenerateTheoryModal}
        onOpenGenerateSummaryModal={onOpenGenerateSummaryModal}
      />

      {/* Quick Access + Recent Activity */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Quick Access Generation */}
        <section className="space-y-4 lg:col-span-5">
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-50">
            Quick Access
          </h3>

          <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-50">
                  Objective Questions (OBJ)
                </h4>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  Generate up to {limits.maxObjQuestionsPerGeneration} four-option (A–D) questions grounded in your extracted PDF with explanations and page citations.
                </p>
              </div>
              <BookOpen className="h-5 w-5 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onOpenGenerateModal()}
                className="inline-flex min-h-11 sm:min-h-10 w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
              >
                <span>Generate OBJ Questions</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() =>
                  firstQuestionSet
                    ? onOpenQuestionSet(firstQuestionSet)
                    : onNavigate('/library')
                }
                className="inline-flex min-h-10 items-center text-xs font-medium text-blue-700 hover:underline dark:text-blue-400 whitespace-nowrap"
              >
                {firstQuestionSet
                  ? firstQuestionSet.isDemonstrationData
                    ? 'Preview Sample Set'
                    : 'Open Recent Set'
                  : 'Open Question Library'}
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-50">
                  Theory & Essay Questions
                </h4>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  Generate up to {limits.maxTheoryQuestionsPerGeneration} short-answer, structured (a/b/c), or essay questions with suggested marking guides.
                </p>
              </div>
              <FileText className="h-5 w-5 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onOpenGenerateTheoryModal()}
                className="inline-flex min-h-11 sm:min-h-10 w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
              >
                <span>Generate Theory Questions</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/library')}
                className="inline-flex min-h-10 items-center text-xs font-medium text-blue-700 hover:underline dark:text-blue-400 whitespace-nowrap"
              >
                Open Question Library
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-50">
                  Smart PDF Summaries
                </h4>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  Condense long lecture PDFs into Quick, Detailed, Chapter-by-Chapter, Revision Notes, or Simplified study summaries with PDF export.
                </p>
              </div>
              <BookMarked className="h-5 w-5 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onOpenGenerateSummaryModal()}
                className="inline-flex min-h-11 sm:min-h-10 w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
              >
                <span>Create Smart Summary</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/summaries')}
                className="inline-flex min-h-10 items-center text-xs font-medium text-blue-700 hover:underline dark:text-blue-400 whitespace-nowrap"
              >
                Open Summary Library
              </button>
            </div>
          </div>
        </section>

        {/* Recent Activity */}
        <section className="space-y-4 lg:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-50">
              {isAuthenticated && isCloudSyncActive ? 'Recent Activity' : 'Recent Activity (Private Session)'}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('/library')}
              className="inline-flex min-h-10 items-center text-xs font-medium text-blue-700 hover:underline dark:text-blue-400 whitespace-nowrap"
            >
              View all sets
            </button>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {recentActivity.length === 0 ? (
                <li className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  No activity recorded yet. Upload a course PDF or generate questions to begin.
                </li>
              ) : (
                recentActivity.map((entry) => (
                  <li
                    key={entry.id}
                    className="flex flex-col gap-1 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 break-words dark:text-slate-100">
                        {entry.action}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono text-slate-700 dark:text-slate-300">
                          {entry.courseCode}
                        </span>{' '}
                        · {entry.target}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                      {formatAcademicDate(entry.timestamp)}
                    </span>
                  </li>
                ))
              )}
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
};
