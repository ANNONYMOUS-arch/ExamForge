import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookMarked,
  BookOpen,
  CheckCircle2,
  FileText,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import type {
  DocumentRecord,
  FreeUsageLimits,
  ServerUsageStatusResponse,
  SummaryFormat,
  SummaryGenerationResponse,
  SummaryLength,
  SummaryPipelineProgressEvent,
  SummaryRecord,
  UserProfile,
} from '../../types/domain';
import { ExamApiError, generateSmartSummary } from '../../services/api/examApi';
import { hasDocumentExtractableText } from '../../utils/authIsolation';
import { formatCharacterCount, formatDurationMs } from '../../utils/formatters';
import {
  detectDocumentSections,
  formatSummaryFormatLabel,
} from '../../utils/summaryStructure';

interface GenerateSummaryModalProps {
  isOpen: boolean;
  initialDocumentId?: string | null;
  documents: DocumentRecord[];
  profile: UserProfile;
  limits: FreeUsageLimits;
  serverUsage?: ServerUsageStatusResponse | null;
  isCloudSyncActive?: boolean;
  onEnsureDocumentChunks?: (doc: DocumentRecord) => Promise<DocumentRecord>;
  onUsageRefresh?: () => void;
  onClose: () => void;
  onRequestUpload: () => void;
  onGenerated: (result: SummaryGenerationResponse) => void;
  onOpenSummary: (summary: SummaryRecord) => void;
}

type ModalStage = 'configure' | 'generating' | 'completed';

const SUMMARY_FORMATS: Array<{
  value: SummaryFormat;
  label: string;
  description: string;
}> = [
  {
    value: 'quick',
    label: 'Quick Summary',
    description: 'Concise overview of main subject, central ideas, and major conclusions.',
  },
  {
    value: 'detailed',
    label: 'Detailed Summary',
    description: 'Comprehensive study guide with explanations, definitions, examples, and concept links.',
  },
  {
    value: 'chapter_by_chapter',
    label: 'Chapter-by-Chapter Summary',
    description: 'Structured by detected chapters and headings with section overviews and page citations.',
  },
  {
    value: 'revision_notes',
    label: 'Revision Notes',
    description: 'High-yield definitions, verbatim formulas, processes, comparisons, and exam checklist.',
  },
  {
    value: 'simplified',
    label: 'Simplified Explanation',
    description: 'Accessible step-by-step explanations preserving technical terminology and meaning.',
  },
];

const SUMMARY_LENGTHS: Array<{ value: SummaryLength; label: string }> = [
  { value: 'short', label: 'Short' },
  { value: 'medium', label: 'Medium' },
  { value: 'detailed', label: 'Detailed' },
];

export const GenerateSummaryModal: React.FC<GenerateSummaryModalProps> = ({
  isOpen,
  initialDocumentId,
  documents,
  profile,
  limits,
  serverUsage,
  isCloudSyncActive = false,
  onEnsureDocumentChunks,
  onUsageRefresh,
  onClose,
  onRequestUpload,
  onGenerated,
  onOpenSummary,
}) => {
  const readyDocuments = useMemo(
    () => documents.filter((doc) => hasDocumentExtractableText(doc)),
    [documents],
  );

  const [selectedDocId, setSelectedDocId] = useState<string>('');
  const [format, setFormat] = useState<SummaryFormat>('chapter_by_chapter');
  const [length, setLength] = useState<SummaryLength>('medium');
  const [targetSectionId, setTargetSectionId] = useState<string>('all');
  const [includeDefinitions, setIncludeDefinitions] = useState(true);
  const [includeFormulas, setIncludeFormulas] = useState(true);
  const [includeExamples, setIncludeExamples] = useState(true);
  const [includeRevisionPoints, setIncludeRevisionPoints] = useState(true);

  const [stage, setStage] = useState<ModalStage>('configure');
  const [activeWorkflowStep, setActiveWorkflowStep] = useState<number>(0);
  const [liveProgress, setLiveProgress] = useState<SummaryPipelineProgressEvent | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<SummaryGenerationResponse | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setStage('configure');
    setActiveWorkflowStep(0);
    setLiveProgress(null);
    setElapsedSeconds(0);
    setErrorMessage(null);
    setResult(null);
    setTargetSectionId('all');

    if (initialDocumentId && readyDocuments.some((d) => d.id === initialDocumentId)) {
      setSelectedDocId(initialDocumentId);
    } else if (readyDocuments.length > 0) {
      setSelectedDocId((prev) =>
        readyDocuments.some((d) => d.id === prev) ? prev : readyDocuments[0].id,
      );
    } else {
      setSelectedDocId('');
    }
  }, [isOpen, initialDocumentId, readyDocuments]);

  const selectedDocument = useMemo(
    () => readyDocuments.find((d) => d.id === selectedDocId) ?? null,
    [readyDocuments, selectedDocId],
  );

  const detectedSections = useMemo(() => {
    if (!selectedDocument?.pages) return [];
    return detectDocumentSections(selectedDocument.pages);
  }, [selectedDocument]);

  useEffect(() => {
    setTargetSectionId('all');
  }, [selectedDocId]);

  useEffect(() => {
    if (stage !== 'generating') return;
    const started = Date.now();
    setElapsedSeconds(0);
    const interval = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => clearInterval(interval);
  }, [stage]);

  if (!isOpen) return null;

  const isBusy = stage === 'generating';
  const remainingSummaries =
    serverUsage?.usage.summariesRemaining ?? limits.maxMonthlySummaries;
  const usedSummaries = serverUsage?.usage.summariesUsed ?? 0;
  const quotaExhausted = remainingSummaries <= 0;
  const sectionsExceedCap =
    targetSectionId === 'all' && detectedSections.length > limits.maxSummarySections;

  const handleGenerate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isBusy) return;

    if (quotaExhausted) {
      setErrorMessage(
        `Monthly smart summary limit reached (${limits.maxMonthlySummaries} summaries/month). Allowance resets at the start of next month (UTC).`,
      );
      return;
    }

    if (!selectedDocument) {
      setErrorMessage('Select an extracted PDF document to summarize.');
      return;
    }

    setErrorMessage(null);
    setLiveProgress(null);
    setElapsedSeconds(0);
    setStage('generating');
    setActiveWorkflowStep(1);

    try {
      const hydratedDocument =
        (!selectedDocument.pages || selectedDocument.pages.length === 0) && onEnsureDocumentChunks
          ? await onEnsureDocumentChunks(selectedDocument)
          : selectedDocument;

      if (!hydratedDocument.pages || hydratedDocument.pages.length === 0) {
        setErrorMessage('Extracted pages for this document could not be loaded.');
        setStage('configure');
        setActiveWorkflowStep(0);
        return;
      }

      const response = await generateSmartSummary(
        {
          userId: profile.id,
          documentId: hydratedDocument.id,
          documentTitle: hydratedDocument.name,
          sourceFileName: hydratedDocument.fileName,
          courseCode: hydratedDocument.courseCode,
          courseName: hydratedDocument.courseName,
          pages: hydratedDocument.pages,
          config: {
            format,
            length,
            targetSectionId,
            includeDefinitions,
            includeFormulas,
            includeExamples,
            includeRevisionPoints,
          },
        },
        {
          onProgress: (progressEvent) => {
            setLiveProgress(progressEvent);
            setActiveWorkflowStep(progressEvent.stepNumber);
          },
        },
      );

      setActiveWorkflowStep(5);
      setResult(response);
      setStage('completed');
      onGenerated(response);
    } catch (error) {
      onUsageRefresh?.();
      const baseMessage =
        error instanceof ExamApiError || error instanceof Error
          ? error.message
          : 'Smart summary generation failed. Please retry.';
      const isTimeout = error instanceof ExamApiError && (error.code === 'TIMEOUT' || error.status === 504);
      const isRetryable = error instanceof ExamApiError && Boolean(error.retryable);
      const guidanceSuffix = isTimeout
        ? ' Tip: select a specific chapter/section above or retry shortly.'
        : '';
      const message =
        isRetryable && error.status !== 429
          ? `${baseMessage}${guidanceSuffix} This failed attempt did not consume your monthly summary allowance.`
          : `${baseMessage}${guidanceSuffix}`;
      setErrorMessage(message);
      setStage('configure');
      setActiveWorkflowStep(0);
      setLiveProgress(null);
    }
  };

  const workflowSteps = [
    'Stage 1: Analyzing document structure, headings, and source equations',
    'Stage 2: Summarising detected sections with Gemini AI and verifying page bounds',
    'Stage 3: Consolidating cross-section concepts and eliminating repetition',
    'Stage 4: Auditing formula preservation and source citation reliability',
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-2.5 sm:p-4 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="generate-summary-modal-title"
    >
      <div className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-6 sm:py-4 dark:border-slate-800">
          <div className="min-w-0">
            <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
              Smart PDF Summaries · Structured 4-Stage Pipeline
            </p>
            <h2
              id="generate-summary-modal-title"
              className="mt-0.5 font-display text-lg font-semibold text-slate-900 dark:text-slate-50"
            >
              Create Smart Study Summary
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Transform extracted lecture notes into organised study summaries with verifiable page citations.
            </p>
            <p className="mt-1 font-mono text-[11px] text-slate-600 tabular-nums dark:text-slate-300">
              Monthly summary allowance: {remainingSummaries} of {limits.maxMonthlySummaries} remaining ({usedSummaries} used{serverUsage?.monthKey ? ` · ${serverUsage.monthKey} UTC` : ''})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Close smart summary modal"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
          {stage === 'configure' && (
            <form id="generate-summary-form" onSubmit={handleGenerate} className="space-y-5">
              {readyDocuments.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center dark:border-slate-700 dark:bg-slate-950/60">
                  <FileText
                    className="mx-auto h-8 w-8 text-slate-400 dark:text-slate-500"
                    aria-hidden="true"
                  />
                  <h3 className="mt-3 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    No extracted PDF available yet
                  </h3>
                  <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    Demonstration documents do not contain extracted lecture pages. Upload and extract a text-based PDF first to generate a Smart Summary.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onRequestUpload();
                    }}
                    className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Upload Course PDF</span>
                  </button>
                </div>
              ) : (
                <>
                  {/* Source Document */}
                  <div>
                    <label
                      htmlFor="sum-source-doc"
                      className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                    >
                      Source Course PDF
                    </label>
                    <select
                      id="sum-source-doc"
                      value={selectedDocId}
                      onChange={(e) => {
                        setSelectedDocId(e.target.value);
                        setErrorMessage(null);
                      }}
                      className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
                    >
                      {readyDocuments.map((doc) => (
                        <option key={doc.id} value={doc.id}>
                          {doc.courseCode} — {doc.name} ({doc.pageCount} pages)
                        </option>
                      ))}
                    </select>

                    {selectedDocument && (
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                        <span className="font-mono font-medium text-slate-900 tabular-nums dark:text-slate-100">
                          {selectedDocument.pages && selectedDocument.pages.length > 0
                            ? `${selectedDocument.pages.filter((p) => p.hasExtractableText).length} extractable pages`
                            : `${selectedDocument.pageCount} cloud pages`}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatCharacterCount(
                            selectedDocument.extractedTextLength ??
                              selectedDocument.metadata?.extractedTextLength ??
                              0,
                          )}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {detectedSections.length > 0
                            ? `${detectedSections.length} detected section${detectedSections.length === 1 ? '' : 's'}`
                            : `${selectedDocument.sectionPlan?.length ?? 1} section chunk${(selectedDocument.sectionPlan?.length ?? 1) === 1 ? '' : 's'}`}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Summary Format */}
                  <div>
                    <span className="block text-sm font-medium text-slate-700 dark:text-slate-200">
                      Summary Format
                    </span>
                    <div
                      role="radiogroup"
                      aria-label="Summary format"
                      className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-2"
                    >
                      {SUMMARY_FORMATS.map((item) => {
                        const active = format === item.value;
                        return (
                          <button
                            key={item.value}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => setFormat(item.value)}
                            className={`min-h-11 rounded-lg border p-3 text-left transition-colors ${
                              active
                                ? 'border-blue-700 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/40'
                                : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:hover:bg-slate-800/60'
                            }`}
                          >
                            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {item.label}
                            </p>
                            <p className="mt-0.5 text-[11px] leading-snug text-slate-600 dark:text-slate-400">
                              {item.description}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Length + Target Section */}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <span className="block text-sm font-medium text-slate-700 dark:text-slate-200">
                        Summary Length
                      </span>
                      <div
                        role="radiogroup"
                        aria-label="Summary length"
                        className="mt-1.5 grid grid-cols-3 gap-2"
                      >
                        {SUMMARY_LENGTHS.map((item) => {
                          const active = length === item.value;
                          return (
                            <button
                              key={item.value}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              onClick={() => setLength(item.value)}
                              className={`min-h-11 sm:min-h-10 rounded-lg border px-2 py-2 text-xs font-medium ${
                                active
                                  ? 'border-blue-700 bg-blue-700 text-white dark:border-blue-500 dark:bg-blue-600'
                                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800'
                              }`}
                            >
                              {item.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="sum-target-section"
                        className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                      >
                        Specific Chapter or Section
                      </label>
                      <select
                        id="sum-target-section"
                        value={targetSectionId}
                        onChange={(e) => setTargetSectionId(e.target.value)}
                        className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-xs text-slate-900 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
                      >
                        <option value="all">
                          Entire Document (All {detectedSections.length} detected sections)
                        </option>
                        {detectedSections.map((sec) => (
                          <option key={sec.sectionId} value={sec.sectionId}>
                            {sec.title} (pp. {sec.startPage}–{sec.endPage})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {sectionsExceedCap && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                      This document has {detectedSections.length} sections, which exceeds the current cap of {limits.maxSummarySections} sections per summary. Sections beyond #{limits.maxSummarySections} will be clearly marked as omitted, or you can select a specific chapter above.
                    </div>
                  )}

                  {/* Inclusion Toggles */}
                  <div>
                    <span className="block text-sm font-medium text-slate-700 dark:text-slate-200">
                      Study Elements to Include
                    </span>
                    <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {(
                        [
                          {
                            id: 'inc-definitions',
                            label: 'Include key definitions',
                            checked: includeDefinitions,
                            onChange: setIncludeDefinitions,
                          },
                          {
                            id: 'inc-formulas',
                            label: 'Include formulas & equations',
                            checked: includeFormulas,
                            onChange: setIncludeFormulas,
                          },
                          {
                            id: 'inc-examples',
                            label: 'Include examples',
                            checked: includeExamples,
                            onChange: setIncludeExamples,
                          },
                          {
                            id: 'inc-revision',
                            label: 'Include key revision points',
                            checked: includeRevisionPoints,
                            onChange: setIncludeRevisionPoints,
                          },
                        ] as const
                      ).map((toggle) => (
                        <label
                          key={toggle.id}
                          htmlFor={toggle.id}
                          className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs font-medium text-slate-800 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-200"
                        >
                          <input
                            id={toggle.id}
                            type="checkbox"
                            checked={toggle.checked}
                            onChange={(e) => toggle.onChange(e.target.checked)}
                            className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                          />
                          <span>{toggle.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {errorMessage && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{errorMessage}</span>
                </div>
              )}
            </form>
          )}

          {stage === 'generating' && (
            <div className="space-y-5 py-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium text-slate-900 dark:text-slate-100">
                    {selectedDocument?.name}
                  </p>
                  <span className="font-mono text-[11px] font-medium tabular-nums text-blue-700 dark:text-blue-400">
                    Elapsed: {elapsedSeconds}s
                  </span>
                </div>
                <p className="mt-0.5 font-mono tabular-nums">
                  {formatSummaryFormatLabel(format)} · {length} length ·{' '}
                  {liveProgress
                    ? `${liveProgress.sectionsCompleted} / ${liveProgress.totalSections} sections`
                    : targetSectionId === 'all'
                      ? `${detectedSections.length} sections`
                      : 'Single section'}
                </p>
                {liveProgress?.message && (
                  <p className="mt-1 text-[11px] text-slate-700 dark:text-slate-200">
                    {liveProgress.message}
                  </p>
                )}
              </div>

              <ol className="space-y-3" aria-label="Smart summary pipeline progress">
                {workflowSteps.map((label, idx) => {
                  const stepNumber = idx + 1;
                  const isDone = activeWorkflowStep > stepNumber;
                  const isActive = activeWorkflowStep === stepNumber;
                  return (
                    <li
                      key={label}
                      className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm ${
                        isActive
                          ? 'border-blue-300 bg-blue-50/60 text-slate-900 dark:border-blue-800 dark:bg-blue-950/30 dark:text-slate-100'
                          : isDone
                            ? 'border-emerald-200 bg-emerald-50/40 text-slate-800 dark:border-emerald-900/60 dark:bg-emerald-950/20 dark:text-slate-200'
                            : 'border-slate-200 bg-white text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
                      }`}
                    >
                      {isActive ? (
                        <Loader2
                          className="h-4 w-4 shrink-0 animate-spin text-blue-700 dark:text-blue-400"
                          aria-hidden="true"
                        />
                      ) : isDone ? (
                        <CheckCircle2
                          className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400"
                          aria-hidden="true"
                        />
                      ) : (
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center font-mono text-xs tabular-nums">
                          {stepNumber}.
                        </span>
                      )}
                      <span>{label}</span>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}

          {stage === 'completed' && result && (
            <div className="space-y-5">
              <div className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3.5 text-sm text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
                <CheckCircle2
                  className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700 dark:text-emerald-400"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-semibold">
                    {result.summary.overallStatus === 'partial'
                      ? 'Smart Summary Ready (Partial Coverage)'
                      : 'Smart Summary Ready'}
                  </p>
                  <p className="mt-0.5 text-xs text-emerald-800 dark:text-emerald-300">
                    {isCloudSyncActive
                      ? 'Saving automatically to your cloud summary library.'
                      : 'Stored in this browser session (Session Only · cleared on page reload).'}
                  </p>
                </div>
              </div>

              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/50">
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Sections</dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {result.metadata.sectionsProcessed} / {result.metadata.sectionsDetected}
                  </dd>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/50">
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Formulas Checked</dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {result.metadata.formulaPreservation.preservedCount} /{' '}
                    {result.metadata.formulaPreservation.sourceFormulasDetected}
                  </dd>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/50">
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Tokens Used</dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {(result.metadata.inputTokens + result.metadata.outputTokens).toLocaleString()}
                  </dd>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/50">
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Duration</dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatDurationMs(result.metadata.durationMs)}
                  </dd>
                </div>
              </dl>

              {result.metadata.warnings.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                  <p className="font-semibold">Validation & Coverage Notes</p>
                  <ul className="mt-1 list-disc space-y-1 pl-4">
                    {result.metadata.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-col-reverse gap-2.5 border-t border-slate-200 bg-slate-50 px-4 py-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end sm:gap-3 sm:px-6 sm:py-4 dark:border-slate-800 dark:bg-slate-950/60">
          {stage === 'configure' && (
            <>
              <button
                type="button"
                onClick={onClose}
                className="w-full sm:w-auto min-h-11 sm:min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              {readyDocuments.length > 0 && (
                <button
                  type="submit"
                  form="generate-summary-form"
                  disabled={!selectedDocument || isBusy || quotaExhausted}
                  className="inline-flex w-full sm:w-auto min-h-11 sm:min-h-10 items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  <BookMarked className="h-4 w-4" aria-hidden="true" />
                  <span>{quotaExhausted ? 'Monthly Limit Reached' : 'Generate Smart Summary'}</span>
                </button>
              )}
            </>
          )}

          {stage === 'generating' && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Running 4-stage summary pipeline. Duplicate submissions are blocked.
            </p>
          )}

          {stage === 'completed' && result && (
            <>
              <button
                type="button"
                onClick={onClose}
                className="w-full sm:w-auto min-h-11 sm:min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  const created = result.summary;
                  onClose();
                  onOpenSummary(created);
                }}
                className="inline-flex w-full sm:w-auto min-h-11 sm:min-h-10 items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                <BookOpen className="h-4 w-4" aria-hidden="true" />
                <span>Open Reading Workspace</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
