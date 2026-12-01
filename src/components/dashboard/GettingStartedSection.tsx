import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookMarked,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  FileText,
  Upload,
  X,
} from 'lucide-react';
import type {
  AppRoute,
  DocumentRecord,
  FreeUsageLimits,
} from '../../types/domain';
import {
  buildGettingStartedTutorials,
  countReadyExtractableDocuments,
  getAdjacentTutorialId,
  getCompletedTutorialsCount,
  type GettingStartedTutorial,
  type TutorialActionId,
  type TutorialId,
} from '../../utils/gettingStartedTutorials';

interface GettingStartedSectionProps {
  documents: DocumentRecord[];
  limits: FreeUsageLimits;
  onNavigate: (to: AppRoute) => void;
  onOpenUploadModal: () => void;
  onOpenGenerateModal: (docId?: string) => void;
  onOpenGenerateTheoryModal: (docId?: string) => void;
  onOpenGenerateSummaryModal: (docId?: string) => void;
}

function renderTutorialIcon(actionId: TutorialActionId): React.ReactNode {
  const iconClass = 'h-4 w-4 shrink-0 text-blue-700 dark:text-blue-400';
  switch (actionId) {
    case 'upload_pdf':
      return <Upload className={iconClass} aria-hidden="true" />;
    case 'generate_obj':
      return <BookOpen className={iconClass} aria-hidden="true" />;
    case 'generate_theory':
      return <FileText className={iconClass} aria-hidden="true" />;
    case 'generate_summary':
      return <BookMarked className={iconClass} aria-hidden="true" />;
  }
}

export const GettingStartedSection: React.FC<GettingStartedSectionProps> = ({
  documents,
  limits,
  onNavigate,
  onOpenUploadModal,
  onOpenGenerateModal,
  onOpenGenerateTheoryModal,
  onOpenGenerateSummaryModal,
}) => {
  const readyDocCount = useMemo(
    () => countReadyExtractableDocuments(documents),
    [documents],
  );

  const tutorials = useMemo(
    () => buildGettingStartedTutorials(limits, readyDocCount),
    [limits, readyDocCount],
  );

  const [isCollapsed, setIsCollapsed] = useState(false);
  const [activeTutorialId, setActiveTutorialId] = useState<TutorialId | null>(null);
  const [completedIds, setCompletedIds] = useState<Set<TutorialId>>(() => new Set());

  const activeTutorial: GettingStartedTutorial | null = useMemo(
    () => tutorials.find((item) => item.id === activeTutorialId) ?? null,
    [tutorials, activeTutorialId],
  );

  const prevTutorialId = activeTutorial
    ? getAdjacentTutorialId(tutorials, activeTutorial.id, 'prev')
    : null;
  const nextTutorialId = activeTutorial
    ? getAdjacentTutorialId(tutorials, activeTutorial.id, 'next')
    : null;

  const completedCount = useMemo(
    () => getCompletedTutorialsCount(tutorials, completedIds),
    [tutorials, completedIds],
  );

  useEffect(() => {
    if (!activeTutorial) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setActiveTutorialId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeTutorial]);

  const markTutorialCompleted = (id: TutorialId) => {
    setCompletedIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  };

  const toggleTutorialCompleted = (id: TutorialId) => {
    setCompletedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleOpenTutorial = (tutorialId: TutorialId) => {
    setActiveTutorialId(tutorialId);
  };

  const handleLaunchTutorialAction = (tutorial: GettingStartedTutorial) => {
    markTutorialCompleted(tutorial.id);
    setActiveTutorialId(null);

    switch (tutorial.actionId) {
      case 'upload_pdf':
        onOpenUploadModal();
        break;
      case 'generate_obj':
        onOpenGenerateModal();
        break;
      case 'generate_theory':
        onOpenGenerateTheoryModal();
        break;
      case 'generate_summary':
        onOpenGenerateSummaryModal();
        break;
    }
  };

  const handleOpenSecondaryRoute = (tutorial: GettingStartedTutorial) => {
    if (!tutorial.secondaryRoute) return;
    markTutorialCompleted(tutorial.id);
    setActiveTutorialId(null);
    onNavigate(tutorial.secondaryRoute);
  };

  return (
    <>
      <section aria-labelledby="getting-started-heading" className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h3
              id="getting-started-heading"
              className="font-display text-base font-semibold text-slate-900 dark:text-slate-50"
            >
              Getting Started
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
              <span className="font-mono">
                {completedCount}/{tutorials.length}
              </span>{' '}
              reviewed · Click a walkthrough for step-by-step instructions and direct launch
            </p>
          </div>

          <button
            type="button"
            onClick={() => setIsCollapsed((prev) => !prev)}
            aria-expanded={!isCollapsed}
            aria-controls="getting-started-tutorials-grid"
            className="inline-flex min-h-10 w-fit items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 whitespace-nowrap shrink-0"
          >
            <span>{isCollapsed ? 'Show tutorials' : 'Hide tutorials'}</span>
            {isCollapsed ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>

        {!isCollapsed && (
          <div
            id="getting-started-tutorials-grid"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4"
          >
            {tutorials.map((tutorial) => {
              const isCompleted = completedIds.has(tutorial.id);
              return (
                <button
                  key={tutorial.id}
                  type="button"
                  onClick={() => handleOpenTutorial(tutorial.id)}
                  className="group flex h-full w-full min-w-0 flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-blue-600/60 hover:bg-slate-50/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 sm:p-5 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-blue-500/60 dark:hover:bg-slate-800/50"
                >
                  <div className="w-full min-w-0">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono tabular-nums">
                        {tutorial.indexLabel} · {tutorial.estimatedTime}
                      </span>
                      {renderTutorialIcon(tutorial.actionId)}
                    </div>

                    <h4 className="mt-2.5 font-display text-sm font-semibold text-slate-900 group-hover:text-blue-700 dark:text-slate-50 dark:group-hover:text-blue-400">
                      {tutorial.title}
                    </h4>

                    <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                      {tutorial.shortDescription}
                    </p>
                  </div>

                  <div className="mt-4 flex w-full items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs dark:border-slate-800/80">
                    <span className="inline-flex items-center gap-1 font-medium text-blue-700 dark:text-blue-400">
                      <span>Read guide</span>
                      <ChevronRight
                        className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </span>
                    {isCompleted && (
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Reviewed</span>
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {activeTutorial && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-2.5 sm:p-4 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="tutorial-dialog-title"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setActiveTutorialId(null);
            }
          }}
        >
          <div className="flex max-h-[90dvh] w-full max-w-[740px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            {/* Dialog Header */}
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-6 sm:py-4 dark:border-slate-800">
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  <span className="font-mono tabular-nums">
                    Tutorial {activeTutorial.indexLabel}
                  </span>{' '}
                  · {activeTutorial.estimatedTime} · {activeTutorial.prerequisite}
                </p>
                <h2
                  id="tutorial-dialog-title"
                  className="mt-1 font-display text-lg font-semibold text-slate-900 sm:text-xl dark:text-slate-50"
                >
                  {activeTutorial.title}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 sm:text-sm dark:text-slate-400">
                  {activeTutorial.overview}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTutorialId(null)}
                aria-label="Close tutorial dialog"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {/* Dialog Body */}
            <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
              <ol className="divide-y divide-slate-200 dark:divide-slate-800">
                {activeTutorial.steps.map((step) => (
                  <li
                    key={step.stepNumber}
                    className="flex items-start gap-3.5 py-3.5 first:pt-0 last:pb-0"
                  >
                    <span
                      aria-hidden="true"
                      className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-slate-50 font-mono text-xs font-semibold text-slate-700 tabular-nums dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      {step.stepNumber}
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {step.title}
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-slate-600 sm:text-sm dark:text-slate-400">
                        {step.description}
                      </p>
                      {step.tip && (
                        <p className="mt-1.5 text-xs leading-relaxed text-blue-700 dark:text-blue-400">
                          Tip: {step.tip}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ol>

              <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-800">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Good to know
                </p>
                <ul className="mt-2 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                  {activeTutorial.checklistNotes.map((note) => (
                    <li key={note} className="flex items-start gap-2">
                      <span aria-hidden="true" className="mt-0.5 text-slate-400">
                        ·
                      </span>
                      <span>{note}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* Dialog Footer */}
            <div className="flex flex-col gap-3 border-t border-slate-200 bg-slate-50/70 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-6 dark:border-slate-800 dark:bg-slate-900/80">
              <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                <button
                  type="button"
                  disabled={!prevTutorialId}
                  onClick={() => prevTutorialId && setActiveTutorialId(prevTutorialId)}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Previous</span>
                </button>
                <button
                  type="button"
                  disabled={!nextTutorialId}
                  onClick={() => nextTutorialId && setActiveTutorialId(nextTutorialId)}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <span>Next</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-pressed={completedIds.has(activeTutorial.id)}
                  onClick={() => toggleTutorialCompleted(activeTutorial.id)}
                  className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    completedIds.has(activeTutorial.id)
                      ? 'border-emerald-600/40 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-950/50 dark:text-emerald-300'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
                  }`}
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {completedIds.has(activeTutorial.id)
                      ? 'Reviewed'
                      : 'Mark reviewed'}
                  </span>
                </button>
              </div>

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:shrink-0">
                {activeTutorial.secondaryRoute && activeTutorial.secondaryActionLabel && (
                  <button
                    type="button"
                    onClick={() => handleOpenSecondaryRoute(activeTutorial)}
                    className="inline-flex min-h-10 items-center justify-center rounded-lg px-3 py-2 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    {activeTutorial.secondaryActionLabel}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleLaunchTutorialAction(activeTutorial)}
                  className="inline-flex min-h-11 sm:min-h-10 items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                >
                  <span>{activeTutorial.actionLabel}</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
