import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  FileText,
  Loader2,
  Play,
  Upload,
  X,
} from 'lucide-react';
import type {
  DocumentRecord,
  ExamGenerationResponse,
  FreeUsageLimits,
  ObjDifficulty,
  ObjQuestionCount,
  ObjQuestionStyle,
  QuestionSet,
  ServerUsageStatusResponse,
  UserProfile,
} from '../../types/domain';
import { ExamApiError, generateObjectiveExam } from '../../services/api/examApi';
import { hasDocumentExtractableText } from '../../utils/authIsolation';
import { formatCharacterCount, formatDurationMs } from '../../utils/formatters';
import { validateExamGenerationConfig } from '../../utils/validation';

interface GenerateObjModalProps {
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
  onGenerated: (result: ExamGenerationResponse) => void;
  onLaunchExam: (questionSet: QuestionSet) => void;
}

type ModalStage = 'configure' | 'generating' | 'completed';

const QUESTION_COUNTS: ObjQuestionCount[] = [5, 10, 15, 20];
const DIFFICULTIES: ObjDifficulty[] = ['Easy', 'Medium', 'Hard', 'Mixed'];
const STYLES: ObjQuestionStyle[] = ['Recall', 'Understanding', 'Application', 'Mixed'];

export const GenerateObjModal: React.FC<GenerateObjModalProps> = ({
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
  onLaunchExam,
}) => {
  const readyDocuments = useMemo(
    () => documents.filter((doc) => hasDocumentExtractableText(doc)),
    [documents],
  );

  const [selectedDocId, setSelectedDocId] = useState<string>('');
  const [questionCount, setQuestionCount] = useState<ObjQuestionCount>(10);
  const [difficulty, setDifficulty] = useState<ObjDifficulty>('Mixed');
  const [questionStyle, setQuestionStyle] = useState<ObjQuestionStyle>('Mixed');

  const [stage, setStage] = useState<ModalStage>('configure');
  const [activeWorkflowStep, setActiveWorkflowStep] = useState<number>(0);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [generationResult, setGenerationResult] = useState<ExamGenerationResponse | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setStage('configure');
    setActiveWorkflowStep(0);
    setElapsedSeconds(0);
    setErrorMessage(null);
    setGenerationResult(null);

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

  useEffect(() => {
    if (stage !== 'generating') return;
    const started = Date.now();
    setElapsedSeconds(0);
    const interval = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => clearInterval(interval);
  }, [stage]);

  const selectedDocument = useMemo(
    () => readyDocuments.find((d) => d.id === selectedDocId) ?? null,
    [readyDocuments, selectedDocId],
  );

  if (!isOpen) return null;

  const isBusy = stage === 'generating';
  const remainingGenerations =
    serverUsage?.usage.generationsRemaining ?? limits.maxMonthlyGenerations;
  const usedGenerations = serverUsage?.usage.generationsUsed ?? 0;
  const quotaExhausted = remainingGenerations <= 0;

  const handleGenerate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isBusy) return;

    if (quotaExhausted) {
      setErrorMessage(
        `Monthly AI generation limit reached (${limits.maxMonthlyGenerations} generations/month). Allowance resets at the start of next month (UTC).`,
      );
      return;
    }

    if (!selectedDocument) {
      setErrorMessage('Select an extracted PDF document to continue.');
      return;
    }

    setErrorMessage(null);
    setStage('generating');
    setActiveWorkflowStep(1);

    // Advance UI step indicators honestly as the client prepares payload and awaits the server
    const stepTimer = setTimeout(() => {
      setActiveWorkflowStep((prev) => (prev === 1 ? 2 : prev));
    }, 500);

    try {
      const hydratedDocument =
        (!selectedDocument.pages || selectedDocument.pages.length === 0) && onEnsureDocumentChunks
          ? await onEnsureDocumentChunks(selectedDocument)
          : selectedDocument;

      const validation = validateExamGenerationConfig({
        documentId: hydratedDocument.id,
        hasExtractedPages: Boolean(hydratedDocument.pages?.length),
        questionCount,
        maxObjQuestionsPerGeneration: limits.maxObjQuestionsPerGeneration,
      });

      if (!validation.isValid || !hydratedDocument.pages) {
        clearTimeout(stepTimer);
        setErrorMessage(
          validation.errors.documentId ??
            validation.errors.questionCount ??
            'Extracted pages for this document could not be loaded.',
        );
        setStage('configure');
        setActiveWorkflowStep(0);
        return;
      }

      const response = await generateObjectiveExam({
        userId: profile.id,
        documentId: hydratedDocument.id,
        documentTitle: hydratedDocument.name,
        courseCode: hydratedDocument.courseCode,
        courseName: hydratedDocument.courseName,
        pages: hydratedDocument.pages,
        sectionPlan: hydratedDocument.sectionPlan,
        config: {
          questionCount,
          difficulty,
          questionStyle,
          includeExplanations: true,
          includeSourcePageReferences: true,
        },
      });

      clearTimeout(stepTimer);
      setActiveWorkflowStep(4);
      setGenerationResult(response);
      setStage('completed');
      onGenerated(response);
    } catch (error) {
      clearTimeout(stepTimer);
      onUsageRefresh?.();
      const baseMessage =
        error instanceof ExamApiError || error instanceof Error
          ? error.message
          : 'Exam generation failed. Please retry.';
      const isTimeout =
        error instanceof ExamApiError && (error.code === 'TIMEOUT' || error.status === 504);
      const isRetryable = error instanceof ExamApiError && Boolean(error.retryable);
      const guidanceSuffix = isTimeout
        ? ' Tip: select fewer questions (e.g., 5 OBJ) or retry shortly.'
        : '';
      const message =
        isRetryable && error.status !== 429
          ? `${baseMessage}${guidanceSuffix} This failed attempt did not consume your monthly generation allowance.`
          : `${baseMessage}${guidanceSuffix}`;
      setErrorMessage(message);
      setStage('configure');
      setActiveWorkflowStep(0);
    }
  };

  const workflowSteps = [
    'Validating request, student quota, and spending ceiling',
    'Analyzing PDF section chunks and course topics with Gemini AI',
    'Verifying 4-option structure, explanations, and source page citations',
    'Deduplicating questions and preparing session practice set',
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-2.5 sm:p-4 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="generate-obj-modal-title"
    >
      <div className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-6 sm:py-4 dark:border-slate-800">
          <div className="min-w-0">
            <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
              Grounded Objective Question Generation
            </p>
            <h2
              id="generate-obj-modal-title"
              className="mt-0.5 font-display text-lg font-semibold text-slate-900 dark:text-slate-50"
            >
              Generate Objective Questions (OBJ)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Questions are generated strictly from your extracted PDF pages with verified page references.
            </p>
            <p className="mt-1 font-mono text-[11px] text-slate-600 tabular-nums dark:text-slate-300">
              Monthly generation allowance: {remainingGenerations} of {limits.maxMonthlyGenerations} remaining ({usedGenerations} used{serverUsage?.monthKey ? ` · ${serverUsage.monthKey} UTC` : ''})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Close objective generation modal"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
          {stage === 'configure' && (
            <form id="generate-obj-form" onSubmit={handleGenerate} className="space-y-5">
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
                    Demonstration documents do not contain extracted lecture pages. Upload and extract a text-based PDF first to generate grounded OBJ questions.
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
                  {/* Document Selector */}
                  <div>
                    <label
                      htmlFor="gen-source-doc"
                      className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                    >
                      Processed Course Document
                    </label>
                    <select
                      id="gen-source-doc"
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
                      <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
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
                          {selectedDocument.sectionPlan?.length ?? 1} section chunk
                          {(selectedDocument.sectionPlan?.length ?? 1) === 1 ? '' : 's'}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Question Count */}
                  <div>
                    <span className="block text-sm font-medium text-slate-700 dark:text-slate-200">
                      Number of OBJ Questions
                    </span>
                    <div
                      role="radiogroup"
                      aria-label="Number of objective questions"
                      className="mt-1.5 grid grid-cols-4 gap-2"
                    >
                      {QUESTION_COUNTS.map((count) => {
                        const disabled = count > limits.maxObjQuestionsPerGeneration;
                        const active = questionCount === count;
                        return (
                          <button
                            key={count}
                            type="button"
                            disabled={disabled}
                            onClick={() => setQuestionCount(count)}
                            aria-checked={active}
                            role="radio"
                            className={`min-h-11 sm:min-h-10 rounded-lg border px-3 py-2 font-mono text-sm font-medium tabular-nums disabled:opacity-40 ${
                              active
                                ? 'border-blue-700 bg-blue-700 text-white dark:border-blue-500 dark:bg-blue-600 dark:text-white'
                                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800'
                            }`}
                          >
                            {count}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Difficulty & Question Style */}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="gen-difficulty"
                        className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                      >
                        Difficulty Level
                      </label>
                      <select
                        id="gen-difficulty"
                        value={difficulty}
                        onChange={(e) => setDifficulty(e.target.value as ObjDifficulty)}
                        className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-base sm:text-sm text-slate-900 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
                      >
                        {DIFFICULTIES.map((item) => (
                          <option key={item} value={item}>
                            {item}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="gen-style"
                        className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                      >
                        Question Style
                      </label>
                      <select
                        id="gen-style"
                        value={questionStyle}
                        onChange={(e) => setQuestionStyle(e.target.value as ObjQuestionStyle)}
                        className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-base sm:text-sm text-slate-900 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
                      >
                        {STYLES.map((item) => (
                          <option key={item} value={item}>
                            {item}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Included Grounding & Format Guarantees */}
                  <dl className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-slate-50/70 px-4 text-xs dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950/40">
                    <div className="flex items-center justify-between gap-3 py-2.5">
                      <dt className="text-slate-600 dark:text-slate-300">Include detailed explanations</dt>
                      <dd className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                        Yes
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-3 py-2.5">
                      <dt className="text-slate-600 dark:text-slate-300">Include source page references</dt>
                      <dd className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                        Yes
                      </dd>
                    </div>
                    <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                      <dt className="shrink-0 text-slate-600 dark:text-slate-300">Question format</dt>
                      <dd className="font-medium text-slate-900 sm:text-right dark:text-slate-100">
                        Objective A–D only (use Generate Theory for Essay/Structured)
                      </dd>
                    </div>
                  </dl>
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
                  {questionCount} OBJ · {difficulty} difficulty · {questionStyle} style
                </p>
              </div>

              <ol className="space-y-3" aria-label="Exam generation workflow progress">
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
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-700 dark:text-blue-400" aria-hidden="true" />
                      ) : isDone ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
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

          {stage === 'completed' && generationResult && (
            <div className="space-y-5">
              <div className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3.5 text-sm text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                <div>
                  <p className="font-semibold">
                    Generated {generationResult.questionSet.objCount} grounded OBJ question
                    {generationResult.questionSet.objCount === 1 ? '' : 's'}
                  </p>
                  <p className="mt-0.5 text-xs text-emerald-800 dark:text-emerald-300">
                    {isCloudSyncActive
                      ? 'Saving automatically to your cloud question library.'
                      : 'Stored in your current browser session (Session Only · cleared on reload).'}
                  </p>
                </div>
              </div>

              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/50">
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Questions</dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {generationResult.metadata.generatedCount} / {generationResult.metadata.requestedCount}
                  </dd>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/50">
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Sections Processed</dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {generationResult.metadata.chunksProcessed} / {generationResult.metadata.chunksPlanned}
                  </dd>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/50">
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Tokens Used</dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {(generationResult.metadata.inputTokens + generationResult.metadata.outputTokens).toLocaleString()}
                  </dd>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/50">
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Duration</dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatDurationMs(generationResult.metadata.durationMs)}
                  </dd>
                </div>
              </dl>

              {generationResult.metadata.topicsIdentified.length > 0 && (
                <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950/40">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Topics Covered from Source Material
                  </p>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                    {generationResult.metadata.topicsIdentified.join(' · ')}
                  </p>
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
                  form="generate-obj-form"
                  disabled={!selectedDocument || isBusy || quotaExhausted}
                  className="inline-flex w-full sm:w-auto min-h-11 sm:min-h-10 items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  <BookOpen className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {quotaExhausted
                      ? 'Monthly Limit Reached'
                      : `Generate ${questionCount} OBJ Questions`}
                  </span>
                </button>
              )}
            </>
          )}

          {stage === 'generating' && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Generating questions from your course material. Duplicate submissions are paused.
            </p>
          )}

          {stage === 'completed' && generationResult && (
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
                  const set = generationResult.questionSet;
                  onClose();
                  onLaunchExam(set);
                }}
                className="inline-flex w-full sm:w-auto min-h-11 sm:min-h-10 items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                <span>Start Practice Exam</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
