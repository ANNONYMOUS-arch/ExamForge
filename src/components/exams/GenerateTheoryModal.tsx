import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileText,
  Loader2,
  Play,
  Upload,
  X,
} from 'lucide-react';
import type {
  DocumentRecord,
  FreeUsageLimits,
  ObjDifficulty,
  QuestionSet,
  ServerUsageStatusResponse,
  TheoryGenerationResponse,
  TheoryQuestionCount,
  TheoryQuestionFormat,
  UserProfile,
} from '../../types/domain';
import { ExamApiError, generateTheoryExam } from '../../services/api/examApi';
import { hasDocumentExtractableText } from '../../utils/authIsolation';
import { formatCharacterCount, formatDurationMs } from '../../utils/formatters';
import { validateTheoryGenerationConfig } from '../../utils/validation';

interface GenerateTheoryModalProps {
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
  onGenerated: (result: TheoryGenerationResponse) => void;
  onLaunchExam: (questionSet: QuestionSet) => void;
}

type ModalStage = 'configure' | 'generating' | 'completed';

const THEORY_FORMATS: Array<{
  value: TheoryQuestionFormat;
  label: string;
  description: string;
}> = [
  {
    value: 'short_answer',
    label: 'Short Answer',
    description: 'Concise analytical prompts with marking points',
  },
  {
    value: 'structured',
    label: 'Structured Theory',
    description: 'Multi-part (a), (b), (c) questions with part marks',
  },
  {
    value: 'essay',
    label: 'Essay',
    description: 'Extended questions with headed answers & guide',
  },
  {
    value: 'mixed',
    label: 'Mixed',
    description: 'Balanced blend across all three theory formats',
  },
];

const QUESTION_COUNTS: TheoryQuestionCount[] = [1, 3, 5, 10];
const DIFFICULTIES: ObjDifficulty[] = ['Easy', 'Medium', 'Hard', 'Mixed'];
const MARK_OPTIONS: Array<{ label: string; value: string }> = [
  { label: 'Automatic by format (Recommended)', value: '' },
  { label: '5 marks per question', value: '5' },
  { label: '10 marks per question', value: '10' },
  { label: '15 marks per question', value: '15' },
  { label: '20 marks per question', value: '20' },
];

function extractCandidateTopics(document: DocumentRecord | null): string[] {
  if (!document?.pages) return [];
  const candidates: string[] = [];
  const seen = new Set<string>();

  for (const page of document.pages) {
    if (!page.hasExtractableText) continue;
    const lines = page.text.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (line.length < 6 || line.length > 72) continue;
      if (/[.!?,;]$/.test(line)) continue;
      // Match section headings like "1.2 Process Scheduling", "Chapter 4: Deadlocks", or Title Case headings
      const isNumberedHeading = /^(\d+(\.\d+)*|chapter\s+\d+|module\s+\d+|section\s+\d+|unit\s+\d+)[:.\s-]+/i.test(
        line,
      );
      const wordCount = line.split(/\s+/).length;
      const isShortTitleLine =
        wordCount >= 2 &&
        wordCount <= 8 &&
        /^[A-Z]/.test(line) &&
        !/^(Page|Figure|Table|Slide|Lecture)\s+\d+/i.test(line);

      if (isNumberedHeading || isShortTitleLine) {
        const cleaned = line.replace(/^(\d+(\.\d+)*)[:.\s-]+/, '').trim();
        const key = cleaned.toLowerCase();
        if (cleaned.length >= 5 && !seen.has(key)) {
          seen.add(key);
          candidates.push(cleaned);
          if (candidates.length >= 8) return candidates;
        }
      }
    }
  }

  return candidates;
}

export const GenerateTheoryModal: React.FC<GenerateTheoryModalProps> = ({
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
  const [format, setFormat] = useState<TheoryQuestionFormat>('mixed');
  const [questionCount, setQuestionCount] = useState<TheoryQuestionCount>(3);
  const [difficulty, setDifficulty] = useState<ObjDifficulty>('Mixed');
  const [topicFocus, setTopicFocus] = useState<string>('');
  const [marksOption, setMarksOption] = useState<string>('');

  const [stage, setStage] = useState<ModalStage>('configure');
  const [activeWorkflowStep, setActiveWorkflowStep] = useState<number>(0);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [generationResult, setGenerationResult] =
    useState<TheoryGenerationResponse | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setStage('configure');
    setActiveWorkflowStep(0);
    setElapsedSeconds(0);
    setErrorMessage(null);
    setGenerationResult(null);
    setTopicFocus('');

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

  const extractedTopics = useMemo(
    () => extractCandidateTopics(selectedDocument),
    [selectedDocument],
  );

  if (!isOpen) return null;

  const isBusy = stage === 'generating';
  const parsedMarks = marksOption ? Number(marksOption) : undefined;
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

    const stepTimer = setTimeout(() => {
      setActiveWorkflowStep((prev) => (prev === 1 ? 2 : prev));
    }, 500);

    try {
      const hydratedDocument =
        (!selectedDocument.pages || selectedDocument.pages.length === 0) && onEnsureDocumentChunks
          ? await onEnsureDocumentChunks(selectedDocument)
          : selectedDocument;

      const validation = validateTheoryGenerationConfig({
        documentId: hydratedDocument.id,
        hasExtractedPages: Boolean(hydratedDocument.pages?.length),
        questionCount,
        maxTheoryQuestionsPerGeneration: limits.maxTheoryQuestionsPerGeneration,
        marksPerQuestion: parsedMarks,
      });

      if (!validation.isValid || !hydratedDocument.pages) {
        clearTimeout(stepTimer);
        setErrorMessage(
          validation.errors.documentId ??
            validation.errors.questionCount ??
            validation.errors.marksPerQuestion ??
            'Extracted pages for this document could not be loaded.',
        );
        setStage('configure');
        setActiveWorkflowStep(0);
        return;
      }

      const response = await generateTheoryExam({
        userId: profile.id,
        documentId: hydratedDocument.id,
        documentTitle: hydratedDocument.name,
        courseCode: hydratedDocument.courseCode,
        courseName: hydratedDocument.courseName,
        pages: hydratedDocument.pages,
        sectionPlan: hydratedDocument.sectionPlan,
        config: {
          format,
          questionCount,
          difficulty,
          topicFocus: topicFocus.trim() || undefined,
          marksPerQuestion: parsedMarks,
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
          : 'Theory question generation failed. Please retry.';
      const isTimeout =
        error instanceof ExamApiError && (error.code === 'TIMEOUT' || error.status === 504);
      const isRetryable = error instanceof ExamApiError && Boolean(error.retryable);
      const guidanceSuffix = isTimeout
        ? ' Tip: try 1–3 questions or narrow the topic focus, then retry.'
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
    'Validating theory settings, quota, and spending cap',
    'Analyzing PDF section chunks and topic scope with Gemini AI',
    'Verifying model answers, subsections, mark totals, and page citations',
    'Deduplicating prompts and assembling suggested marking guides',
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-2.5 sm:p-4 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="generate-theory-modal-title"
    >
      <div className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-6 sm:py-4 dark:border-slate-800">
          <div className="min-w-0">
            <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
              Grounded Theory &amp; Essay Generation
            </p>
            <h2
              id="generate-theory-modal-title"
              className="mt-0.5 font-display text-lg font-semibold text-slate-900 dark:text-slate-50"
            >
              Generate Theory Questions
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Short-answer, structured (a/b/c), and essay questions with suggested model answers and marking guides.
            </p>
            <p className="mt-1 font-mono text-[11px] text-slate-600 tabular-nums dark:text-slate-300">
              Monthly generation allowance: {remainingGenerations} of {limits.maxMonthlyGenerations} remaining ({usedGenerations} used{serverUsage?.monthKey ? ` · ${serverUsage.monthKey} UTC` : ''})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Close theory generation modal"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
          {stage === 'configure' && (
            <form id="generate-theory-form" onSubmit={handleGenerate} className="space-y-5">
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
                    Demonstration documents do not store full extracted lecture pages. Upload and extract a text-based PDF first to generate grounded theory questions.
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
                      htmlFor="theory-source-doc"
                      className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                    >
                      Source Course Document
                    </label>
                    <select
                      id="theory-source-doc"
                      value={selectedDocId}
                      onChange={(e) => {
                        setSelectedDocId(e.target.value);
                        setTopicFocus('');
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

                  {/* Question Format */}
                  <div>
                    <span className="block text-sm font-medium text-slate-700 dark:text-slate-200">
                      Question Format
                    </span>
                    <div
                      role="radiogroup"
                      aria-label="Theory question format"
                      className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-2"
                    >
                      {THEORY_FORMATS.map((item) => {
                        const active = format === item.value;
                        return (
                          <button
                            key={item.value}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => setFormat(item.value)}
                            className={`min-h-11 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                              active
                                ? 'border-blue-700 bg-blue-50/70 text-slate-900 dark:border-blue-400 dark:bg-blue-950/50 dark:text-slate-100'
                                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800'
                            }`}
                          >
                            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {item.label}
                            </p>
                            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                              {item.description}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Question Count */}
                  <div>
                    <span className="block text-sm font-medium text-slate-700 dark:text-slate-200">
                      Number of Theory Questions
                    </span>
                    <div
                      role="radiogroup"
                      aria-label="Number of theory questions"
                      className="mt-1.5 grid grid-cols-4 gap-2"
                    >
                      {QUESTION_COUNTS.map((count) => {
                        const disabled = count > limits.maxTheoryQuestionsPerGeneration;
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

                  {/* Difficulty & Marks Allocation */}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="theory-difficulty"
                        className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                      >
                        Difficulty Level
                      </label>
                      <select
                        id="theory-difficulty"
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
                        htmlFor="theory-marks"
                        className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                      >
                        Marks per Question
                      </label>
                      <select
                        id="theory-marks"
                        value={marksOption}
                        onChange={(e) => setMarksOption(e.target.value)}
                        className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-base sm:text-sm text-slate-900 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
                      >
                        {MARK_OPTIONS.map((opt) => (
                          <option key={opt.label} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Optional Topic Focus */}
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="theory-topic-focus"
                        className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                      >
                        Topic Focus (Optional)
                      </label>
                      {topicFocus.trim() && (
                        <button
                          type="button"
                          onClick={() => setTopicFocus('')}
                          className="text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
                        >
                          Reset to all topics
                        </button>
                      )}
                    </div>
                    <input
                      id="theory-topic-focus"
                      type="text"
                      maxLength={120}
                      value={topicFocus}
                      onChange={(e) => setTopicFocus(e.target.value)}
                      placeholder="Leave blank to cover the whole document, or select/type a topic"
                      className="mt-1.5 min-h-11 sm:min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
                    />
                    {extractedTopics.length > 0 && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Detected headings:
                        </span>
                        {extractedTopics.map((heading) => (
                          <button
                            key={heading}
                            type="button"
                            onClick={() => setTopicFocus(heading)}
                            className={`min-h-9 sm:min-h-0 rounded-md border px-2.5 py-1 text-xs sm:text-[11px] font-medium transition-colors ${
                              topicFocus.trim().toLowerCase() === heading.toLowerCase()
                                ? 'border-blue-700 bg-blue-50 text-blue-800 dark:border-blue-400 dark:bg-blue-950/50 dark:text-blue-300'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                            }`}
                          >
                            {heading}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Grounding & Suggested Marking Notice */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-300">
                    Questions are grounded strictly in your extracted PDF pages. Model answers and mark breakdowns are provided as{' '}
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      suggested marking guides
                    </span>{' '}
                    for revision rather than official university grading schemes.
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
                  {questionCount} Theory · {format.replace('_', ' ')} · {difficulty}
                  {topicFocus.trim() ? ` · Topic: ${topicFocus.trim()}` : ''}
                </p>
              </div>

              <ol className="space-y-3" aria-label="Theory generation workflow progress">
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

          {stage === 'completed' && generationResult && (
            <div className="space-y-5">
              <div className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3.5 text-sm text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
                <CheckCircle2
                  className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700 dark:text-emerald-400"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-semibold">
                    Generated {generationResult.questionSet.theoryCount} grounded theory question
                    {generationResult.questionSet.theoryCount === 1 ? '' : 's'}
                  </p>
                  <p className="mt-0.5 text-xs text-emerald-800 dark:text-emerald-300">
                    {isCloudSyncActive
                      ? 'Saving automatically to your cloud question library.'
                      : 'Stored in your current browser session (Session Only · cleared on reload).'}
                  </p>
                </div>
              </div>

              {generationResult.metadata.warnings.length > 0 && (
                <div
                  role="status"
                  className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div className="space-y-1">
                    <p className="font-semibold">Source Coverage & Grounding Notice</p>
                    {generationResult.metadata.warnings.map((w) => (
                      <p key={w}>{w}</p>
                    ))}
                  </div>
                </div>
              )}

              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/50">
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Questions</dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {generationResult.metadata.generatedCount} /{' '}
                    {generationResult.metadata.requestedCount}
                  </dd>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/50">
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Sections Processed</dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {generationResult.metadata.chunksProcessed} /{' '}
                    {generationResult.metadata.chunksPlanned}
                  </dd>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/50">
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Tokens Used</dt>
                  <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {(
                      generationResult.metadata.inputTokens +
                      generationResult.metadata.outputTokens
                    ).toLocaleString()}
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
                  form="generate-theory-form"
                  disabled={!selectedDocument || isBusy || quotaExhausted}
                  className="inline-flex w-full sm:w-auto min-h-11 sm:min-h-10 items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  <FileText className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {quotaExhausted
                      ? 'Monthly Limit Reached'
                      : `Generate ${questionCount} Theory Question${questionCount === 1 ? '' : 's'}`}
                  </span>
                </button>
              )}
            </>
          )}

          {stage === 'generating' && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Generating theory questions from your course material. Duplicate submissions are paused.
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
                <span>Start Theory Practice</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
