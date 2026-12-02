import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Loader2,
  Printer,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { ExamApiError, verifyQuestionSet } from '../../services/api/examApi';
import type {
  AnswerOptionKey,
  ConcreteTheoryType,
  DocumentRecord,
  FreeUsageLimits,
  ObjectiveQuestion,
  QuestionSet,
  QuestionVerificationRecord,
  ServerUsageStatusResponse,
  TheoryQuestion,
  VerificationResponse,
  VerificationStatus,
} from '../../types/domain';
import { needsDocumentChunkHydration } from '../../utils/authIsolation';
import { formatAcademicDate } from '../../utils/formatters';
import {
  acceptProposedCorrectionInSet,
  applyVerificationResultsToSet,
  computeVerificationSummary,
  getObjCheckDisplayRows,
  getTheoryCheckDisplayRows,
  isQuestionNeedingAttention,
  rejectProposedCorrectionInSet,
  type VerificationCheckDisplayRow,
} from '../../utils/verification';

interface QuestionSetModalProps {
  questionSet: QuestionSet | null;
  sourceDocument?: DocumentRecord | null;
  userId?: string;
  limits?: FreeUsageLimits;
  serverUsage?: ServerUsageStatusResponse | null;
  isCloudSyncActive?: boolean;
  onEnsureDocumentChunks?: (doc: DocumentRecord) => Promise<DocumentRecord>;
  onPersistVerification?: (
    updatedSet: QuestionSet,
    response: VerificationResponse,
    mode: 'set' | 'single',
    targetQuestionId?: string,
  ) => void;
  onUsageRefresh?: () => void;
  onUpdateQuestionSet?: (updated: QuestionSet, options?: { skipCloudSave?: boolean }) => void;
  onVerificationLogged?: (setName: string, courseCode: string, summaryText: string) => void;
  onClose: () => void;
}

type ExamTab = 'obj' | 'theory';
type ViewMode = 'practice' | 'review_all';

function formatTheoryTypeBadge(type: ConcreteTheoryType): string {
  switch (type) {
    case 'short_answer':
      return 'Short Answer';
    case 'structured':
      return 'Structured Theory';
    case 'essay':
      return 'Essay';
  }
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function renderFormattedModelAnswer(text: string): React.ReactNode {
  const lines = text.split(/\r?\n/);
  return (
    <div className="space-y-2 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
      {lines.map((line, index) => {
        const trimmed = line.trim();
        if (!trimmed) return null;
        if (trimmed.startsWith('## ')) {
          return (
            <h5
              key={`h-${index}`}
              className="pt-2 font-display text-sm font-semibold text-slate-900 first:pt-0 dark:text-slate-100"
            >
              {trimmed.slice(3)}
            </h5>
          );
        }
        if (trimmed.startsWith('### ')) {
          return (
            <h6
              key={`h3-${index}`}
              className="pt-1 text-xs font-semibold uppercase tracking-wide text-slate-800 dark:text-slate-200"
            >
              {trimmed.slice(4)}
            </h6>
          );
        }
        return <p key={`p-${index}`}>{trimmed}</p>;
      })}
    </div>
  );
}

function getVerificationStatusMeta(status?: VerificationStatus): {
  label: string;
  colorClass: string;
  Icon: React.ComponentType<{ className?: string }>;
} {
  switch (status) {
    case 'VERIFIED':
      return {
        label: 'Verified against source',
        colorClass: 'text-emerald-700 dark:text-emerald-400',
        Icon: ShieldCheck,
      };
    case 'NEEDS_REVIEW':
      return {
        label: 'Needs Review',
        colorClass: 'text-amber-700 dark:text-amber-400',
        Icon: AlertTriangle,
      };
    case 'UNSUPPORTED':
      return {
        label: 'Unsupported by source',
        colorClass: 'text-red-700 dark:text-red-400',
        Icon: ShieldAlert,
      };
    case 'VERIFICATION_FAILED':
      return {
        label: 'Verification Failed',
        colorClass: 'text-red-700 dark:text-red-400',
        Icon: XCircle,
      };
    default:
      return {
        label: 'Not verified yet',
        colorClass: 'text-slate-500 dark:text-slate-400',
        Icon: ShieldCheck,
      };
  }
}

export const QuestionSetModal: React.FC<QuestionSetModalProps> = ({
  questionSet,
  sourceDocument,
  userId,
  limits,
  serverUsage,
  isCloudSyncActive = false,
  onEnsureDocumentChunks,
  onPersistVerification,
  onUsageRefresh,
  onUpdateQuestionSet,
  onVerificationLogged,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<ExamTab>('obj');
  const [objMode, setObjMode] = useState<ViewMode>('practice');
  const [theoryMode, setTheoryMode] = useState<ViewMode>('practice');
  const [currentIndex, setCurrentIndex] = useState(0);
  const [currentTheoryIndex, setCurrentTheoryIndex] = useState(0);

  // OBJ Practice Exam state (locked/graded on submit)
  const [practiceAnswers, setPracticeAnswers] = useState<Record<string, AnswerOptionKey>>({});
  const [examSubmitted, setExamSubmitted] = useState(false);

  // OBJ Review All quick-check state
  const [reviewAnswers, setReviewAnswers] = useState<Record<string, AnswerOptionKey>>({});
  const [revealedObj, setRevealedObj] = useState<Record<string, boolean>>({});
  const [expandedSources, setExpandedSources] = useState<Record<string, boolean>>({});

  // Theory Practice & Review state
  const [theoryDrafts, setTheoryDrafts] = useState<Record<string, string>>({});
  const [revealedTheoryAnswers, setRevealedTheoryAnswers] = useState<Record<string, boolean>>({});
  const [revealedTheoryGuides, setRevealedTheoryGuides] = useState<Record<string, boolean>>({});
  const [expandedTheoryReview, setExpandedTheoryReview] = useState<Record<string, boolean>>({});

  // Phase 5 Verification state
  const [verifyingScope, setVerifyingScope] = useState<string | null>(null);
  const [verificationError, setVerificationError] = useState<string | null>(null);
  const [verificationNotice, setVerificationNotice] = useState<string | null>(null);
  const [attentionFilter, setAttentionFilter] = useState<'all' | 'needs_attention'>('all');
  const [expandedEvidence, setExpandedEvidence] = useState<Record<string, boolean>>({});
  const [expandedOriginals, setExpandedOriginals] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const hasObj = (questionSet?.objectiveQuestions.length ?? 0) > 0;
    const hasTheory = (questionSet?.theoryQuestions.length ?? 0) > 0;
    setActiveTab(!hasObj && hasTheory ? 'theory' : 'obj');
    setObjMode('practice');
    setTheoryMode('practice');
    setCurrentIndex(0);
    setCurrentTheoryIndex(0);
    setPracticeAnswers({});
    setExamSubmitted(false);
    setReviewAnswers({});
    setRevealedObj({});
    setExpandedSources({});
    setTheoryDrafts({});
    setRevealedTheoryAnswers({});
    setRevealedTheoryGuides({});
    setExpandedTheoryReview({});
    setVerifyingScope(null);
    setVerificationError(null);
    setVerificationNotice(null);
    setAttentionFilter('all');
    setExpandedEvidence({});
    setExpandedOriginals({});
  }, [questionSet?.id, questionSet?.objectiveQuestions.length, questionSet?.theoryQuestions.length]);

  const objQuestions = questionSet?.objectiveQuestions ?? [];
  const theoryQuestions = questionSet?.theoryQuestions ?? [];

  useEffect(() => {
    if (
      questionSet &&
      sourceDocument &&
      needsDocumentChunkHydration(sourceDocument) &&
      onEnsureDocumentChunks
    ) {
      void onEnsureDocumentChunks(sourceDocument).catch(() => {
        // Explicit verification surfaces any hydration error clearly
      });
    }
  }, [questionSet, sourceDocument, onEnsureDocumentChunks]);

  const pageTextLookup = useMemo(() => {
    const map = new Map<number, string>();
    if (sourceDocument?.pages) {
      for (const page of sourceDocument.pages) {
        map.set(page.pageNumber, page.text);
      }
    }
    return map;
  }, [sourceDocument]);

  const practiceStats = useMemo(() => {
    let answered = 0;
    let correct = 0;
    for (const q of objQuestions) {
      const chosen = practiceAnswers[q.id];
      if (chosen) {
        answered += 1;
        if (chosen === q.correctAnswer) {
          correct += 1;
        }
      }
    }
    const total = objQuestions.length;
    const percentage = total > 0 ? Math.round((correct / total) * 100) : 0;
    return { answered, correct, total, percentage };
  }, [objQuestions, practiceAnswers]);

  const theoryDraftStats = useMemo(() => {
    let draftedCount = 0;
    for (const q of theoryQuestions) {
      if (q.questionType === 'structured' && q.subsections?.length) {
        const anyPartDrafted = q.subsections.some(
          (sub) => (theoryDrafts[`${q.id}:${sub.label}`] ?? '').trim().length > 0,
        );
        if (anyPartDrafted) draftedCount += 1;
      } else if ((theoryDrafts[q.id] ?? '').trim().length > 0) {
        draftedCount += 1;
      }
    }
    return { draftedCount, total: theoryQuestions.length };
  }, [theoryQuestions, theoryDrafts]);

  const verificationSummary = useMemo(
    () => (questionSet ? computeVerificationSummary(questionSet) : undefined),
    [questionSet],
  );

  const displayedObjQuestions = useMemo(
    () =>
      attentionFilter === 'needs_attention'
        ? objQuestions.filter((q) => isQuestionNeedingAttention(q.verification))
        : objQuestions,
    [objQuestions, attentionFilter],
  );

  const displayedTheoryQuestions = useMemo(
    () =>
      attentionFilter === 'needs_attention'
        ? theoryQuestions.filter((q) => isQuestionNeedingAttention(q.verification))
        : theoryQuestions,
    [theoryQuestions, attentionFilter],
  );

  if (!questionSet) return null;

  const needsAttentionCount =
    (verificationSummary?.needsReviewCount ?? 0) +
    (verificationSummary?.unsupportedCount ?? 0) +
    (verificationSummary?.failedCount ?? 0);

  const activeQuestion: ObjectiveQuestion | null =
    objQuestions[currentIndex] ?? objQuestions[0] ?? null;
  const activeTheoryQuestion: TheoryQuestion | null =
    theoryQuestions[currentTheoryIndex] ?? theoryQuestions[0] ?? null;

  const persistenceLabel =
    questionSet.persistenceStatus === 'firestore_saved'
      ? 'Saved in Firestore'
      : questionSet.isDemonstrationData || questionSet.persistenceStatus === 'demonstration'
        ? 'Demonstration Set'
        : isCloudSyncActive
          ? 'Syncing to Cloud'
          : 'Session Only (Unsaved to Cloud)';

  const handlePracticeOptionSelect = (questionId: string, key: AnswerOptionKey) => {
    if (examSubmitted) return;
    setPracticeAnswers((prev) => ({ ...prev, [questionId]: key }));
  };

  const handleReviewOptionSelect = (questionId: string, key: AnswerOptionKey) => {
    setReviewAnswers((prev) => ({ ...prev, [questionId]: key }));
    setRevealedObj((prev) => ({ ...prev, [questionId]: true }));
  };

  const handleRetakePractice = () => {
    setPracticeAnswers({});
    setExamSubmitted(false);
    setCurrentIndex(0);
    setExpandedSources({});
  };

  const toggleSourceExcerpt = (key: string) => {
    setExpandedSources((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleRunVerification = async (
    mode: 'set' | 'single',
    targetQuestionId?: string,
  ) => {
    if (!questionSet || verifyingScope !== null) return;
    const scopeKey = mode === 'set' ? 'set' : targetQuestionId ?? 'single';
    setVerifyingScope(scopeKey);
    setVerificationError(null);
    setVerificationNotice(null);

    try {
      let sourcePages = sourceDocument?.pages ?? [];
      if (sourceDocument && needsDocumentChunkHydration(sourceDocument) && onEnsureDocumentChunks) {
        const hydratedDoc = await onEnsureDocumentChunks(sourceDocument);
        sourcePages = hydratedDoc.pages ?? [];
      }

      const response = await verifyQuestionSet({
        userId: userId ?? questionSet.ownerId ?? 'demo-student-01',
        questionSetId: questionSet.id,
        documentId: questionSet.documentId,
        documentTitle: questionSet.sourceDocumentName,
        pages: sourcePages,
        mode,
        targetQuestionId,
        objectiveQuestions: questionSet.objectiveQuestions,
        theoryQuestions: questionSet.theoryQuestions,
      });

      const updated = applyVerificationResultsToSet(
        questionSet,
        response.results,
        response.metadata.model,
      );
      onUpdateQuestionSet?.(updated, { skipCloudSave: true });
      onPersistVerification?.(updated, response, mode, targetQuestionId);

      // Automatically expand flagged questions so warnings and proposed fixes are visible right away
      setExpandedEvidence((prev) => {
        const next = { ...prev };
        for (const r of response.results) {
          if (isQuestionNeedingAttention(r.verification) || mode === 'single') {
            next[r.questionId] = true;
          }
        }
        return next;
      });

      if (response.overallStatus === 'failed') {
        setVerificationError(
          response.failureReason ??
            'Verification failed for the selected question(s). Original answers were preserved.',
        );
        onUsageRefresh?.();
      } else {
        const summaryParts: string[] = [];
        if (response.metadata.verifiedCount > 0) {
          summaryParts.push(`${response.metadata.verifiedCount} verified`);
        }
        if (response.metadata.needsReviewCount > 0) {
          summaryParts.push(`${response.metadata.needsReviewCount} needs review`);
        }
        if (response.metadata.unsupportedCount > 0) {
          summaryParts.push(`${response.metadata.unsupportedCount} unsupported`);
        }
        if (response.metadata.failedCount > 0) {
          summaryParts.push(`${response.metadata.failedCount} failed`);
        }
        const summaryMsg = `Verification complete (${summaryParts.join(', ') || '0 items'}).`;
        setVerificationNotice(summaryMsg);
        if (response.failureReason) {
          setVerificationError(response.failureReason);
        }
        onVerificationLogged?.(
          questionSet.name,
          questionSet.courseCode,
          mode === 'set'
            ? `Verified ${response.results.length} questions (${summaryParts.join(', ')})`
            : `Verified 1 question (${summaryParts.join(', ')})`,
        );
        onUsageRefresh?.();
      }
    } catch (error) {
      onUsageRefresh?.();
      const baseMessage =
        error instanceof ExamApiError
          ? error.message
          : error instanceof Error
            ? error.message
            : 'Unable to complete verification right now. Original answers were preserved.';
      const isTimeout =
        error instanceof ExamApiError && (error.code === 'TIMEOUT' || error.status === 504);
      const guidanceSuffix = isTimeout
        ? ' Tip: verify a single question or retry shortly.'
        : '';
      const message =
        error instanceof ExamApiError && error.retryable && error.status !== 429
          ? `${baseMessage}${guidanceSuffix} This attempt did not consume your monthly verification allowance.`
          : `${baseMessage}${guidanceSuffix}`;
      setVerificationError(message);
    } finally {
      setVerifyingScope(null);
    }
  };

  const handleAcceptCorrection = (questionId: string) => {
    if (!questionSet) return;
    const updated = acceptProposedCorrectionInSet(questionSet, questionId);
    onUpdateQuestionSet?.(updated);
    setVerificationNotice('Proposed correction applied. Original generated answer remains preserved.');
  };

  const handleRejectCorrection = (questionId: string) => {
    if (!questionSet) return;
    const updated = rejectProposedCorrectionInSet(questionSet, questionId);
    onUpdateQuestionSet?.(updated);
    setVerificationNotice('Proposed correction rejected. Original generated answer retained.');
  };

  const handleToggleAttentionFilter = (nextFilter: 'all' | 'needs_attention') => {
    setAttentionFilter(nextFilter);
    if (nextFilter === 'needs_attention') {
      if (activeTab === 'obj' && objMode === 'practice') {
        setObjMode('review_all');
      } else if (activeTab === 'theory' && theoryMode === 'practice') {
        setTheoryMode('review_all');
      }
    }
  };

  const renderSourceCitationBlock = (question: ObjectiveQuestion) => {
    const pages =
      question.sourcePageNumbers && question.sourcePageNumbers.length > 0
        ? question.sourcePageNumbers
        : typeof question.sourcePageNumber === 'number'
          ? [question.sourcePageNumber]
          : [];
    const hasCitation = pages.length > 0 || Boolean(question.sourceExcerpt);
    if (!hasCitation) return null;

    const isExpanded = Boolean(expandedSources[question.id]);
    const matchingPageTexts = pages
      .map((pageNum) => ({ pageNum, text: pageTextLookup.get(pageNum) }))
      .filter((entry): entry is { pageNum: number; text: string } => Boolean(entry.text));

    return (
      <div className="mt-3 border-t border-slate-200 pt-2.5 dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-mono text-slate-600 tabular-nums dark:text-slate-300">
            <BookOpen className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" aria-hidden="true" />
            <span>
              Source: {question.sourceDocumentName}
              {pages.length > 0
                ? ` · Page${pages.length === 1 ? '' : 's'} ${pages.join(', ')}`
                : ''}
            </span>
          </span>

          {(question.sourceExcerpt || matchingPageTexts.length > 0) && (
            <button
              type="button"
              onClick={() => toggleSourceExcerpt(question.id)}
              aria-expanded={isExpanded}
              className="font-medium text-blue-700 hover:underline dark:text-blue-400"
            >
              {isExpanded ? 'Hide source reference' : 'Inspect source reference'}
            </button>
          )}
        </div>

        {isExpanded && (
          <div className="mt-2 space-y-2 rounded-lg border border-slate-200 bg-white p-3 text-xs leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
            {question.sourceExcerpt && (
              <p>
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  Cited excerpt:{' '}
                </span>
                “{question.sourceExcerpt}”
              </p>
            )}
            {matchingPageTexts.map((entry) => (
              <div
                key={entry.pageNum}
                className="border-t border-slate-200 pt-2 dark:border-slate-800"
              >
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  Extracted Page {entry.pageNum} Text
                </p>
                <p className="mt-1 max-h-40 overflow-y-auto whitespace-pre-line text-slate-600 dark:text-slate-400">
                  {entry.text}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  const renderCheckRow = (row: VerificationCheckDisplayRow) => {
    const isPassed = row.outcome === 'passed';
    const isFailed = row.outcome === 'failed';
    return (
      <li
        key={row.key}
        className={`flex items-center gap-1.5 text-xs ${
          isPassed
            ? 'text-slate-700 dark:text-slate-300'
            : isFailed
              ? 'font-medium text-amber-900 dark:text-amber-200'
              : 'italic text-slate-500 dark:text-slate-400'
        }`}
      >
        {isPassed ? (
          <CheckCircle2
            className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
            aria-hidden="true"
          />
        ) : isFailed ? (
          <XCircle
            className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400"
            aria-hidden="true"
          />
        ) : (
          <AlertTriangle
            className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500"
            aria-hidden="true"
          />
        )}
        <span>{row.label}</span>
      </li>
    );
  };

  const renderVerificationBlock = (
    question: ObjectiveQuestion | TheoryQuestion,
    kind: 'obj' | 'theory',
  ) => {
    const verification: QuestionVerificationRecord | undefined = question.verification;
    const statusMeta = getVerificationStatusMeta(verification?.status);
    const StatusIcon = statusMeta.Icon;
    const isExpanded = Boolean(expandedEvidence[question.id]);
    const isThisVerifying = verifyingScope === question.id;
    const isAnyVerifying = verifyingScope !== null;

    const objQ = kind === 'obj' ? (question as ObjectiveQuestion) : null;
    const theoryQ = kind === 'theory' ? (question as TheoryQuestion) : null;
    const hasProposedObj = Boolean(verification?.proposedObjCorrection);
    const hasProposedTheory = Boolean(verification?.proposedTheoryCorrection);
    const hasProposed = hasProposedObj || hasProposedTheory;

    return (
      <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/60">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className={`inline-flex items-center gap-1.5 font-medium ${statusMeta.colorClass}`}>
            <StatusIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{statusMeta.label}</span>
            {verification?.correctionState === 'accepted' && (
              <span className="font-normal text-slate-600 dark:text-slate-400">
                · Correction applied
              </span>
            )}
            {verification?.correctionState === 'rejected' && (
              <span className="font-normal text-slate-600 dark:text-slate-400">
                · Original retained
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {verification && (
              <button
                type="button"
                aria-expanded={isExpanded}
                onClick={() =>
                  setExpandedEvidence((prev) => ({
                    ...prev,
                    [question.id]: !prev[question.id],
                  }))
                }
                className="font-medium text-blue-700 hover:underline dark:text-blue-400"
              >
                {isExpanded ? 'Hide verification & evidence' : 'Inspect verification & evidence'}
              </button>
            )}
            <button
              type="button"
              disabled={isAnyVerifying}
              onClick={() => void handleRunVerification('single', question.id)}
              className="inline-flex min-h-10 sm:min-h-0 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              {isThisVerifying ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  <span>Verifying...</span>
                </>
              ) : (
                <span>{verification ? 'Re-verify Question' : 'Verify Question'}</span>
              )}
            </button>
          </div>
        </div>

        {verification && isExpanded && (
          <div className="mt-3 space-y-3 border-t border-slate-200 pt-3 dark:border-slate-800">
            <p className="leading-relaxed text-slate-700 dark:text-slate-300">
              {verification.summary}
            </p>

            {verification.diagnosticsComplete === false && (
              <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                <span className="font-semibold">Incomplete Diagnostics:</span> Verification checks could not be completed for all fields
                {verification.missingDiagnosticFields?.length
                  ? ` (${verification.missingDiagnosticFields.join(', ')})`
                  : ''}
                . Unavailable checks are shown neutrally and not treated as verified.
              </div>
            )}

            {verification.objChecks && (
              <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {getObjCheckDisplayRows(verification.objChecks).map(renderCheckRow)}
              </ul>
            )}

            {verification.theoryChecks && (
              <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {getTheoryCheckDisplayRows(verification.theoryChecks).map(renderCheckRow)}
              </ul>
            )}

            {verification.subsectionResults && verification.subsectionResults.length > 0 && (
              <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                <p className="font-semibold text-slate-800 dark:text-slate-200">
                  Subsection Verification Breakdown
                </p>
                <div className="space-y-2">
                  {verification.subsectionResults.map((sub) => {
                    const subPassed =
                      sub.verifiedAgainstPages &&
                      sub.modelAnswerSupported === true &&
                      sub.markingPointsCorrespond === true &&
                      sub.coversImportantSourceInfo === true &&
                      sub.markingAllocationConsistent === true &&
                      sub.containsUnsupportedStatements === false;
                    return (
                      <div
                        key={sub.label}
                        className="rounded-md border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/60"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {subPassed ? (
                              <CheckCircle2
                                className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400"
                                aria-hidden="true"
                              />
                            ) : (
                              <AlertTriangle
                                className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400"
                                aria-hidden="true"
                              />
                            )}
                            <span>Part ({sub.label})</span>
                          </span>
                          <span className="font-mono text-[11px] text-slate-600 tabular-nums dark:text-slate-400">
                            {sub.evidencePageNumbers.length > 0
                              ? `Page${sub.evidencePageNumbers.length === 1 ? '' : 's'} ${sub.evidencePageNumbers.join(', ')}`
                              : 'No verified page'}
                          </span>
                        </div>
                        {sub.warning && (
                          <p className="mt-1 text-amber-800 dark:text-amber-300">{sub.warning}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {verification.warnings.length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                <p className="font-semibold">Verification Warnings</p>
                <ul className="mt-1 list-disc space-y-1 pl-4">
                  {verification.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
              <p className="font-mono text-[11px] font-semibold text-slate-700 tabular-nums dark:text-slate-300">
                Evidence: {verification.evidence.documentName}
                {verification.evidence.pageNumbers.length > 0
                  ? ` · Page${verification.evidence.pageNumbers.length === 1 ? '' : 's'} ${verification.evidence.pageNumbers.join(', ')}`
                  : ' · No matching page'}
              </p>
              {verification.evidence.subsectionEvidence &&
              verification.evidence.subsectionEvidence.length > 0 ? (
                <div className="mt-2 space-y-2">
                  {verification.evidence.subsectionEvidence.map((entry) => (
                    <div
                      key={entry.label}
                      className="border-t border-slate-100 pt-1.5 first:border-t-0 first:pt-0 dark:border-slate-800"
                    >
                      <p className="font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                        Part ({entry.label})
                        {entry.pageNumbers.length > 0
                          ? ` · Page${entry.pageNumbers.length === 1 ? '' : 's'} ${entry.pageNumbers.join(', ')}`
                          : ' · No matching page'}
                      </p>
                      {entry.excerpt ? (
                        <p className="mt-0.5 leading-relaxed text-slate-700 dark:text-slate-300">
                          “{entry.excerpt}”
                        </p>
                      ) : (
                        <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                          No verbatim matching excerpt confirmed for part ({entry.label}).
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              ) : verification.evidence.excerpt ? (
                <p className="mt-1.5 leading-relaxed text-slate-700 dark:text-slate-300">
                  “{verification.evidence.excerpt}”
                </p>
              ) : (
                <p className="mt-1.5 text-slate-500 dark:text-slate-400">
                  No verbatim matching excerpt was confirmed on the cited extracted pages.
                </p>
              )}
            </div>

            {/* Proposed Correction Block */}
            {hasProposed && (
              <div className="rounded-lg border border-blue-200 bg-white p-3.5 dark:border-blue-900/70 dark:bg-slate-900">
                {verification.correctionState !== 'accepted' &&
                verification.correctionState !== 'rejected' ? (
                  <>
                    <p className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Proposed Source-Grounded Correction
                    </p>
                    <p className="mt-1 text-slate-600 dark:text-slate-400">
                      {objQ
                        ? verification.proposedObjCorrection?.rationale
                        : verification.proposedTheoryCorrection?.rationale}
                    </p>

                    <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                        <p className="font-semibold text-slate-800 dark:text-slate-200">
                          Original Generated Answer
                        </p>
                        {objQ && (
                          <div className="mt-1.5 space-y-1 text-slate-600 dark:text-slate-400">
                            <p className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                              Answer: Option {objQ.correctAnswer}
                            </p>
                            <p>{objQ.explanation}</p>
                          </div>
                        )}
                        {theoryQ && (
                          <div className="mt-1.5 space-y-1 text-slate-600 dark:text-slate-400">
                            <p className="line-clamp-4 whitespace-pre-line">
                              {theoryQ.modelAnswer}
                            </p>
                          </div>
                        )}
                      </div>

                      <div className="rounded-md border border-blue-200 bg-blue-50/50 p-3 dark:border-blue-900/60 dark:bg-blue-950/30">
                        <p className="font-semibold text-blue-900 dark:text-blue-200">
                          Proposed Correction
                        </p>
                        {objQ && verification.proposedObjCorrection && (
                          <div className="mt-1.5 space-y-1 text-slate-700 dark:text-slate-300">
                            {verification.proposedObjCorrection.correctAnswer && (
                              <p className="font-mono font-semibold text-blue-800 dark:text-blue-300">
                                Answer: Option {verification.proposedObjCorrection.correctAnswer}
                              </p>
                            )}
                            {verification.proposedObjCorrection.explanation && (
                              <p>{verification.proposedObjCorrection.explanation}</p>
                            )}
                            {verification.proposedObjCorrection.sourcePageNumbers && (
                              <p className="font-mono text-[11px] tabular-nums">
                                Pages:{' '}
                                {verification.proposedObjCorrection.sourcePageNumbers.join(', ')}
                              </p>
                            )}
                          </div>
                        )}
                        {theoryQ && verification.proposedTheoryCorrection && (
                          <div className="mt-1.5 space-y-1 text-slate-700 dark:text-slate-300">
                            {verification.proposedTheoryCorrection.modelAnswer && (
                              <p className="line-clamp-4 whitespace-pre-line">
                                {verification.proposedTheoryCorrection.modelAnswer}
                              </p>
                            )}
                            {verification.proposedTheoryCorrection.sourcePageNumbers && (
                              <p className="font-mono text-[11px] tabular-nums">
                                Pages:{' '}
                                {verification.proposedTheoryCorrection.sourcePageNumbers.join(', ')}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleAcceptCorrection(question.id)}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Accept Correction</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRejectCorrection(question.id)}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <span>Reject (Keep Original)</span>
                      </button>
                    </div>
                  </>
                ) : verification.correctionState === 'accepted' ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-emerald-700 dark:text-emerald-400">
                        Proposed correction applied · Original generated answer preserved.
                      </span>
                      {(verification.originalObjSnapshot || verification.originalTheorySnapshot) && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedOriginals((prev) => ({
                              ...prev,
                              [question.id]: !prev[question.id],
                            }))
                          }
                          className="font-medium text-blue-700 hover:underline dark:text-blue-400"
                        >
                          {expandedOriginals[question.id]
                            ? 'Hide original generated answer'
                            : 'View original generated answer'}
                        </button>
                      )}
                    </div>
                    {expandedOriginals[question.id] && verification.originalObjSnapshot && (
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                        <p className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                          Original Answer: Option {verification.originalObjSnapshot.correctAnswer}
                        </p>
                        <p className="mt-1">{verification.originalObjSnapshot.explanation}</p>
                      </div>
                    )}
                    {expandedOriginals[question.id] && verification.originalTheorySnapshot && (
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                        <p className="font-semibold text-slate-800 dark:text-slate-200">
                          Original Model Answer
                        </p>
                        <p className="mt-1 whitespace-pre-line">
                          {verification.originalTheorySnapshot.modelAnswer}
                        </p>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-slate-600 dark:text-slate-400">
                    Proposed correction rejected · Original generated answer retained.
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderTheorySourceCitation = (question: TheoryQuestion, scopeKey: string) => {
    const pages = question.sourcePageNumbers ?? [];
    const hasCitation = pages.length > 0 || Boolean(question.sourceExcerpt);
    if (!hasCitation) return null;

    const expandKey = `${scopeKey}:${question.id}`;
    const isExpanded = Boolean(expandedSources[expandKey]);
    const matchingPageTexts = pages
      .map((pageNum) => ({ pageNum, text: pageTextLookup.get(pageNum) }))
      .filter((entry): entry is { pageNum: number; text: string } => Boolean(entry.text));

    return (
      <div className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-mono text-slate-600 tabular-nums dark:text-slate-300">
            <BookOpen className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" aria-hidden="true" />
            <span>
              Source: {question.sourceDocumentName}
              {pages.length > 0
                ? ` · Page${pages.length === 1 ? '' : 's'} ${pages.join(', ')}`
                : ''}
            </span>
          </span>

          {(question.sourceExcerpt || matchingPageTexts.length > 0) && (
            <button
              type="button"
              onClick={() => toggleSourceExcerpt(expandKey)}
              aria-expanded={isExpanded}
              className="font-medium text-blue-700 hover:underline dark:text-blue-400"
            >
              {isExpanded ? 'Hide source reference' : 'Inspect source reference'}
            </button>
          )}
        </div>

        {isExpanded && (
          <div className="mt-2.5 space-y-2.5 rounded-lg border border-slate-200 bg-white p-3.5 text-xs leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
            {question.sourceExcerpt && (
              <p>
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  Cited excerpt:{' '}
                </span>
                “{question.sourceExcerpt}”
              </p>
            )}
            {matchingPageTexts.map((entry) => (
              <div
                key={entry.pageNum}
                className="border-t border-slate-200 pt-2 dark:border-slate-800"
              >
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  Extracted Page {entry.pageNum} Text
                </p>
                <p className="mt-1 max-h-40 overflow-y-auto whitespace-pre-line text-slate-600 dark:text-slate-400">
                  {entry.text}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  const renderTheorySupportIndicator = (question: TheoryQuestion) => {
    if (question.supportStatus === 'needs_review') {
      return (
        <div
          role="note"
          className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <span className="font-semibold">Needs Source Review: </span>
            <span>
              {question.groundingWarning ??
                'The uploaded document gives limited depth on part of this question. Compare against your full lecture notes.'}
            </span>
          </div>
        </div>
      );
    }

    return (
      <p className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Supported by extracted source pages</span>
      </p>
    );
  };

  const renderSuggestedMarkingGuide = (question: TheoryQuestion) => (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm dark:border-slate-800 dark:bg-slate-900/80">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
          Suggested Marking Guide
        </p>
        <span className="font-mono text-xs font-semibold text-slate-700 tabular-nums dark:text-slate-300">
          Total: {question.marks} marks
        </span>
      </div>
      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
        AI-generated suggested marking guide for self-assessment — not an official university grading scheme.
      </p>

      {question.markingGuide.length > 0 && (
        <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950/60">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
              <tr>
                <th className="px-3.5 py-2 font-medium">Marking Criterion</th>
                <th className="px-3.5 py-2 text-right font-medium">Suggested Marks</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {question.markingGuide.map((item, idx) => (
                <tr key={`${item.criterion}-${idx}`}>
                  <td className="px-3.5 py-2 text-slate-700 dark:text-slate-200">
                    {item.criterion}
                  </td>
                  <td className="px-3.5 py-2 text-right font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100 whitespace-nowrap">
                    {item.marks} {item.marks === 1 ? 'mark' : 'marks'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-3 border-t border-slate-200 pt-3 dark:border-slate-800">
        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          Expected Key Marking Points
        </p>
        <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          {question.keyPoints.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      </div>
    </div>
  );

  const renderTheoryModelAnswerBlock = (question: TheoryQuestion) => (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm dark:border-slate-800 dark:bg-slate-900/80">
      <p className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
        Suggested Model Answer
      </p>
      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
        Grounded in {question.sourceDocumentName} · Suggested reference answer for exam preparation.
      </p>

      {question.questionType === 'structured' && question.subsections?.length ? (
        <div className="mt-3 space-y-3">
          {question.subsections.map((sub) => (
            <div
              key={sub.label}
              className="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-950/60"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono text-xs font-semibold text-blue-700 dark:text-blue-400">
                  Part ({sub.label})
                </p>
                <span className="font-mono text-xs font-medium text-slate-600 tabular-nums dark:text-slate-300">
                  {sub.marks} {sub.marks === 1 ? 'mark' : 'marks'}
                </span>
              </div>
              <div className="mt-2">{renderFormattedModelAnswer(sub.modelAnswer)}</div>
              {sub.keyPoints.length > 0 && (
                <ul className="mt-2 list-disc space-y-1 border-t border-slate-100 pt-2 pl-5 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400">
                  {sub.keyPoints.map((kp) => (
                    <li key={kp}>{kp}</li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-3">{renderFormattedModelAnswer(question.modelAnswer)}</div>
      )}
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-2 sm:p-6 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="question-set-modal-title"
    >
      <div className="flex max-h-[94dvh] sm:max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-6 sm:py-4 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-mono font-medium text-blue-700 dark:text-blue-400">
                {questionSet.courseCode}
              </span>
              <span aria-hidden="true">·</span>
              <span className="break-words">{questionSet.courseName}</span>
              <span aria-hidden="true">·</span>
              <span>Generated {formatAcademicDate(questionSet.dateGenerated)}</span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-slate-700 dark:text-slate-300">
                {persistenceLabel}
              </span>
            </div>
            <h2
              id="question-set-modal-title"
              className="mt-1 break-words font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-50"
            >
              {questionSet.name}
            </h2>
            <p className="mt-0.5 break-words text-xs text-slate-500 dark:text-slate-400">
              Source: {questionSet.sourceDocumentName}
            </p>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => window.print()}
              aria-label="Print or export PDF"
              className="inline-flex h-11 w-11 sm:h-auto sm:w-auto sm:min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 sm:px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Print / PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close question set"
              className="inline-flex h-11 w-11 sm:h-10 sm:w-10 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Sub-header Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 px-4 py-2.5 sm:px-6 sm:py-3 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <div className="inline-flex rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              {objQuestions.length > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab('obj')}
                  className={`min-h-9 sm:min-h-0 rounded-md px-3 sm:px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    activeTab === 'obj'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-50'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  Objective ({objQuestions.length})
                </button>
              )}
              {theoryQuestions.length > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab('theory')}
                  className={`min-h-9 sm:min-h-0 rounded-md px-3 sm:px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    activeTab === 'theory'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-50'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  Theory & Essay ({theoryQuestions.length})
                </button>
              )}
            </div>

            {activeTab === 'obj' && (
              <div
                role="group"
                aria-label="Objective exam view mode"
                className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-950"
              >
                <button
                  type="button"
                  onClick={() => setObjMode('practice')}
                  className={`min-h-9 sm:min-h-0 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    objMode === 'practice'
                      ? 'bg-blue-700 text-white dark:bg-blue-600'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  Practice Exam
                </button>
                <button
                  type="button"
                  onClick={() => setObjMode('review_all')}
                  className={`min-h-9 sm:min-h-0 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    objMode === 'review_all'
                      ? 'bg-blue-700 text-white dark:bg-blue-600'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  Review All
                </button>
              </div>
            )}

            {activeTab === 'theory' && (
              <div
                role="group"
                aria-label="Theory view mode"
                className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-950"
              >
                <button
                  type="button"
                  onClick={() => setTheoryMode('practice')}
                  className={`min-h-9 sm:min-h-0 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    theoryMode === 'practice'
                      ? 'bg-blue-700 text-white dark:bg-blue-600'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  Practice Mode
                </button>
                <button
                  type="button"
                  onClick={() => setTheoryMode('review_all')}
                  className={`min-h-9 sm:min-h-0 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    theoryMode === 'review_all'
                      ? 'bg-blue-700 text-white dark:bg-blue-600'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  Review All
                </button>
              </div>
            )}
          </div>

          {activeTab === 'obj' && objMode === 'practice' ? (
            <span className="font-mono text-xs text-slate-600 tabular-nums dark:text-slate-300">
              {examSubmitted
                ? `Score: ${practiceStats.correct} / ${practiceStats.total} (${practiceStats.percentage}%)`
                : `Answered ${practiceStats.answered} of ${practiceStats.total}`}
            </span>
          ) : activeTab === 'theory' && theoryMode === 'practice' ? (
            <span className="font-mono text-xs text-slate-600 tabular-nums dark:text-slate-300">
              Drafted {theoryDraftStats.draftedCount} of {theoryDraftStats.total}
            </span>
          ) : (
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {activeTab === 'theory'
                ? 'Inspect model answers, suggested marking guides & source pages'
                : 'Select an option to check answer & source reference'}
            </span>
          )}
        </div>

        {/* Source Verification Bar */}
        <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-2.5 sm:px-6 dark:border-slate-800 dark:bg-slate-950/50">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <ShieldCheck className="h-4 w-4 text-blue-700 dark:text-blue-400" aria-hidden="true" />
              {verificationSummary ? (
                <span className="font-mono text-slate-700 tabular-nums dark:text-slate-300">
                  Source Audit: {verificationSummary.verifiedCount} Verified
                  {verificationSummary.needsReviewCount > 0
                    ? ` · ${verificationSummary.needsReviewCount} Needs Review`
                    : ''}
                  {verificationSummary.unsupportedCount > 0
                    ? ` · ${verificationSummary.unsupportedCount} Unsupported`
                    : ''}
                  {verificationSummary.failedCount > 0
                    ? ` · ${verificationSummary.failedCount} Failed`
                    : ''}
                  {verificationSummary.unverifiedCount > 0
                    ? ` · ${verificationSummary.unverifiedCount} Unverified`
                    : ''}
                </span>
              ) : (
                <span className="text-slate-600 dark:text-slate-400">
                  Source Audit: Not yet verified against extracted PDF pages
                </span>
              )}
              <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                · Allowance: {serverUsage?.usage.verificationsRemaining ?? (limits?.maxMonthlyVerifications ?? 100)} / {limits?.maxMonthlyVerifications ?? 100} left
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {needsAttentionCount > 0 && (
                <div
                  role="group"
                  aria-label="Filter questions by verification attention"
                  className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900"
                >
                  <button
                    type="button"
                    onClick={() => handleToggleAttentionFilter('all')}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      attentionFilter === 'all'
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                    }`}
                  >
                    All Questions
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleAttentionFilter('needs_attention')}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      attentionFilter === 'needs_attention'
                        ? 'bg-amber-700 text-white dark:bg-amber-600'
                        : 'text-amber-800 hover:text-amber-950 dark:text-amber-300 dark:hover:text-amber-200'
                    }`}
                  >
                    Needs Attention ({needsAttentionCount})
                  </button>
                </div>
              )}

              <button
                type="button"
                disabled={
                  verifyingScope !== null ||
                  (serverUsage ? serverUsage.usage.verificationsRemaining <= 0 : false)
                }
                onClick={() => void handleRunVerification('set')}
                className="inline-flex min-h-10 sm:min-h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {verifyingScope === 'set' ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    <span>Verifying Set...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-3.5 w-3.5 text-blue-700 dark:text-blue-400" aria-hidden="true" />
                    <span>
                      {serverUsage && serverUsage.usage.verificationsRemaining <= 0
                        ? 'Verification Limit Reached'
                        : verificationSummary
                          ? 'Re-verify Entire Set'
                          : 'Verify Entire Set'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>

          {verificationError && (
            <div
              role="alert"
              className="mt-2.5 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{verificationError}</span>
            </div>
          )}

          {verificationNotice && !verificationError && (
            <div
              role="status"
              className="mt-2.5 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
            >
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{verificationNotice}</span>
            </div>
          )}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
          {/* OBJ PRACTICE */}
          {activeTab === 'obj' && objMode === 'practice' && activeQuestion && (
            <div className="space-y-6">
              {examSubmitted && (
                <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-950/70">
                  <div>
                    <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
                      Practice Exam Complete
                    </p>
                    <p className="mt-0.5 font-display text-lg font-bold text-slate-900 tabular-nums dark:text-slate-50">
                      Score: {practiceStats.correct} / {practiceStats.total} ({practiceStats.percentage}%)
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      Use the question numbers below or switch to Review All to inspect every answer, explanation, and page reference.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleRetakePractice}
                    className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Retake Exam</span>
                  </button>
                </div>
              )}

              <div aria-label="Question navigator" className="flex flex-wrap gap-1.5">
                {objQuestions.map((q, idx) => {
                  const chosen = practiceAnswers[q.id];
                  const isCurrent = idx === currentIndex;
                  const isCorrect = chosen === q.correctAnswer;

                  let chipClass =
                    'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800';
                  if (examSubmitted) {
                    if (isCorrect) {
                      chipClass =
                        'border-emerald-500 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300';
                    } else if (chosen) {
                      chipClass =
                        'border-red-400 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300';
                    }
                  } else if (chosen) {
                    chipClass =
                      'border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-300';
                  }

                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => setCurrentIndex(idx)}
                      aria-label={`Jump to question ${idx + 1}`}
                      aria-current={isCurrent ? 'step' : undefined}
                      className={`h-10 min-w-10 sm:h-8 sm:min-w-8 rounded-md border px-2 font-mono text-xs font-medium tabular-nums transition-colors ${chipClass} ${
                        isCurrent ? 'ring-2 ring-blue-700 ring-offset-1 dark:ring-blue-400 dark:ring-offset-slate-900' : ''
                      }`}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>

              <article className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-950/40">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                    Question {currentIndex + 1} of {objQuestions.length}
                  </span>
                  <span className="font-medium">
                    {activeQuestion.topic} · {activeQuestion.difficulty}
                  </span>
                </div>

                <p className="mt-3 break-words text-base font-medium leading-relaxed text-slate-900 dark:text-slate-100">
                  {activeQuestion.prompt}
                </p>

                <div className="mt-4 space-y-2.5">
                  {activeQuestion.options.map((opt) => {
                    const chosen = practiceAnswers[activeQuestion.id];
                    const isSelected = chosen === opt.key;
                    const isCorrect = opt.key === activeQuestion.correctAnswer;

                    let optionStyle =
                      'border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-800/70';

                    if (examSubmitted) {
                      if (isCorrect) {
                        optionStyle =
                          'border-emerald-600 bg-emerald-50 text-emerald-950 dark:border-emerald-500 dark:bg-emerald-950/40 dark:text-emerald-200';
                      } else if (isSelected && !isCorrect) {
                        optionStyle =
                          'border-red-500 bg-red-50 text-red-950 dark:border-red-500 dark:bg-red-950/40 dark:text-red-200';
                      }
                    } else if (isSelected) {
                      optionStyle =
                        'border-blue-700 bg-blue-50 text-blue-950 dark:border-blue-400 dark:bg-blue-950/50 dark:text-blue-100';
                    }

                    return (
                      <button
                        key={opt.key}
                        type="button"
                        disabled={examSubmitted}
                        onClick={() => handlePracticeOptionSelect(activeQuestion.id, opt.key)}
                        className={`flex min-h-12 w-full items-start gap-3 rounded-lg border px-4 py-3 text-left text-sm transition-colors ${optionStyle}`}
                      >
                        <span className="pt-0.5 font-mono text-xs font-semibold shrink-0">
                          {opt.key}.
                        </span>
                        <span className="min-w-0 flex-1 break-words leading-relaxed">{opt.text}</span>
                        {examSubmitted && isCorrect && (
                          <Check
                            className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                {examSubmitted && (
                  <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3.5 sm:p-4 text-sm dark:border-slate-800 dark:bg-slate-900/70">
                    <p className="font-medium text-slate-900 dark:text-slate-100">
                      Correct Answer: {activeQuestion.correctAnswer}
                      {practiceAnswers[activeQuestion.id]
                        ? practiceAnswers[activeQuestion.id] === activeQuestion.correctAnswer
                          ? ' · You answered correctly'
                          : ` · Your answer: ${practiceAnswers[activeQuestion.id]}`
                        : ' · Unanswered'}
                    </p>
                    <p className="mt-1.5 break-words leading-relaxed text-slate-600 dark:text-slate-300">
                      {activeQuestion.explanation}
                    </p>
                    {renderSourceCitationBlock(activeQuestion)}
                    {renderVerificationBlock(activeQuestion, 'obj')}
                  </div>
                )}
              </article>

              <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
                <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
                  <button
                    type="button"
                    disabled={currentIndex <= 0}
                    onClick={() => setCurrentIndex((prev) => Math.max(0, prev - 1))}
                    className="inline-flex min-h-11 sm:min-h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                    <span>Previous</span>
                  </button>
                  <button
                    type="button"
                    disabled={currentIndex >= objQuestions.length - 1}
                    onClick={() =>
                      setCurrentIndex((prev) => Math.min(objQuestions.length - 1, prev + 1))
                    }
                    className="inline-flex min-h-11 sm:min-h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <span>Next</span>
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                {!examSubmitted ? (
                  <button
                    type="button"
                    onClick={() => setExamSubmitted(true)}
                    className="inline-flex w-full sm:w-auto min-h-11 sm:min-h-10 items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                  >
                    <Check className="h-4 w-4" aria-hidden="true" />
                    <span>Submit Exam & Reveal Explanations</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setObjMode('review_all')}
                    className="inline-flex w-full sm:w-auto min-h-11 sm:min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
                  >
                    <span>Review All Questions</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* OBJ REVIEW ALL */}
          {activeTab === 'obj' && objMode === 'review_all' && (
            <div className="space-y-6">
              {displayedObjQuestions.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-xs text-slate-600 dark:border-slate-700 dark:text-slate-400">
                  No objective questions in this set require verification attention.
                </div>
              ) : (
                displayedObjQuestions.map((question, idx) => {
                  const chosen = examSubmitted
                    ? practiceAnswers[question.id] ?? reviewAnswers[question.id]
                    : reviewAnswers[question.id];
                  const isRevealed = examSubmitted || Boolean(revealedObj[question.id]);

                  return (
                    <article
                      key={question.id}
                      className="border-b border-slate-200 pb-6 last:border-b-0 last:pb-0 dark:border-slate-800"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono tabular-nums">Question {idx + 1}</span>
                        <span>
                          {question.topic} · {question.difficulty}
                          {typeof question.sourcePageNumber === 'number'
                            ? ` · Page ${question.sourcePageNumber}`
                            : ''}
                        </span>
                      </div>
                      <p className="mt-2 text-sm font-medium leading-relaxed text-slate-900 dark:text-slate-100">
                        {question.prompt}
                      </p>

                      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {question.options.map((opt) => {
                          const isSelected = chosen === opt.key;
                          const isCorrect = opt.key === question.correctAnswer;

                          let buttonClasses =
                            'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-800/70';

                          if (isRevealed && isCorrect) {
                            buttonClasses =
                              'border-emerald-600 bg-emerald-50 text-emerald-950 dark:border-emerald-500 dark:bg-emerald-950/40 dark:text-emerald-200';
                          } else if (isRevealed && isSelected && !isCorrect) {
                            buttonClasses =
                              'border-red-500 bg-red-50 text-red-950 dark:border-red-500 dark:bg-red-950/40 dark:text-red-200';
                          }

                          return (
                            <button
                              key={opt.key}
                              type="button"
                              onClick={() => handleReviewOptionSelect(question.id, opt.key)}
                              className={`flex min-h-11 w-full items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-left text-sm transition-colors ${buttonClasses}`}
                            >
                              <span className="pt-0.5 font-mono text-xs font-semibold shrink-0">
                                {opt.key}.
                              </span>
                              <span className="min-w-0 flex-1 break-words">{opt.text}</span>
                              {isRevealed && isCorrect && (
                                <Check
                                  className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400"
                                  aria-hidden="true"
                                />
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {isRevealed ? (
                        <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-sm dark:border-slate-800 dark:bg-slate-950/70">
                          <p className="font-medium text-slate-900 dark:text-slate-100">
                            Correct Answer: {question.correctAnswer}
                          </p>
                          <p className="mt-1 leading-relaxed text-slate-600 dark:text-slate-300">
                            {question.explanation}
                          </p>
                          {renderSourceCitationBlock(question)}
                        </div>
                      ) : (
                        <div className="mt-3 flex flex-wrap items-center gap-4">
                          <button
                            type="button"
                            onClick={() =>
                              setRevealedObj((prev) => ({ ...prev, [question.id]: true }))
                            }
                            className="text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
                          >
                            Reveal answer & explanation
                          </button>
                          {typeof question.sourcePageNumber === 'number' && (
                            <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                              Cited: Page {question.sourcePageNumber}
                            </span>
                          )}
                        </div>
                      )}

                      {renderVerificationBlock(question, 'obj')}
                    </article>
                  );
                })
              )}
            </div>
          )}

          {/* THEORY PRACTICE MODE */}
          {activeTab === 'theory' && theoryMode === 'practice' && activeTheoryQuestion && (
            <div className="space-y-6">
              {questionSet.theoryGenerationMetadata?.warnings &&
                questionSet.theoryGenerationMetadata.warnings.length > 0 && (
                  <div
                    role="status"
                    className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <div className="space-y-1">
                      <p className="font-semibold">Source Grounding Summary</p>
                      {questionSet.theoryGenerationMetadata.warnings.map((w) => (
                        <p key={w}>{w}</p>
                      ))}
                    </div>
                  </div>
                )}

              <div aria-label="Theory question navigator" className="flex flex-wrap gap-1.5">
                {theoryQuestions.map((q, idx) => {
                  const isCurrent = idx === currentTheoryIndex;
                  const hasDraft =
                    q.questionType === 'structured' && q.subsections?.length
                      ? q.subsections.some(
                          (sub) =>
                            (theoryDrafts[`${q.id}:${sub.label}`] ?? '').trim().length > 0,
                        )
                      : (theoryDrafts[q.id] ?? '').trim().length > 0;

                  const chipClass = hasDraft
                    ? 'border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-300'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800';

                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => setCurrentTheoryIndex(idx)}
                      aria-label={`Jump to theory question ${idx + 1}`}
                      aria-current={isCurrent ? 'step' : undefined}
                      className={`h-10 min-w-10 sm:h-8 sm:min-w-8 rounded-md border px-2 font-mono text-xs font-medium tabular-nums transition-colors ${chipClass} ${
                        isCurrent
                          ? 'ring-2 ring-blue-700 ring-offset-1 dark:ring-blue-400 dark:ring-offset-slate-900'
                          : ''
                      }`}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>

              <article className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-950/40">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-mono font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                    Theory Question {currentTheoryIndex + 1} of {theoryQuestions.length} ·{' '}
                    {formatTheoryTypeBadge(activeTheoryQuestion.questionType)} ·{' '}
                    {activeTheoryQuestion.marks} marks
                  </span>
                  <span className="font-medium">
                    {activeTheoryQuestion.topic} · {activeTheoryQuestion.difficulty}
                  </span>
                </div>

                {renderTheorySupportIndicator(activeTheoryQuestion)}

                <p className="mt-3 text-base font-medium leading-relaxed text-slate-900 dark:text-slate-100">
                  {activeTheoryQuestion.prompt}
                </p>

                {/* Student Practice Input */}
                {activeTheoryQuestion.questionType === 'structured' &&
                activeTheoryQuestion.subsections?.length ? (
                  <div className="mt-5 space-y-4">
                    {activeTheoryQuestion.subsections.map((sub) => {
                      const draftKey = `${activeTheoryQuestion.id}:${sub.label}`;
                      const draftValue = theoryDrafts[draftKey] ?? '';
                      const words = countWords(draftValue);
                      return (
                        <div
                          key={sub.label}
                          className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                              <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">
                                ({sub.label})
                              </span>{' '}
                              {sub.prompt}
                            </p>
                            <span className="shrink-0 font-mono text-xs font-semibold text-slate-700 tabular-nums dark:text-slate-300">
                              [{sub.marks} marks]
                            </span>
                          </div>

                          <div className="mt-3">
                            <div className="flex items-center justify-between gap-2">
                              <label
                                htmlFor={`theory-input-${draftKey}`}
                                className="text-xs font-medium text-slate-600 dark:text-slate-300"
                              >
                                Your Answer for Part ({sub.label})
                              </label>
                              <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                                {words} {words === 1 ? 'word' : 'words'}
                              </span>
                            </div>
                            <textarea
                              id={`theory-input-${draftKey}`}
                              rows={4}
                              value={draftValue}
                              onChange={(e) =>
                                setTheoryDrafts((prev) => ({
                                  ...prev,
                                  [draftKey]: e.target.value,
                                }))
                              }
                              placeholder={`Draft your structured response for part (${sub.label})...`}
                              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="mt-5">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor={`theory-input-${activeTheoryQuestion.id}`}
                        className="text-xs font-medium text-slate-700 dark:text-slate-200"
                      >
                        Your Practice Answer
                      </label>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                        {countWords(theoryDrafts[activeTheoryQuestion.id] ?? '')} words
                      </span>
                    </div>
                    <textarea
                      id={`theory-input-${activeTheoryQuestion.id}`}
                      rows={activeTheoryQuestion.questionType === 'essay' ? 8 : 5}
                      value={theoryDrafts[activeTheoryQuestion.id] ?? ''}
                      onChange={(e) =>
                        setTheoryDrafts((prev) => ({
                          ...prev,
                          [activeTheoryQuestion.id]: e.target.value,
                        }))
                      }
                      placeholder={
                        activeTheoryQuestion.questionType === 'essay'
                          ? 'Outline your essay with clear headings and supporting points from your lecture notes...'
                          : 'Draft your concise, well-reasoned short answer...'
                      }
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-blue-400"
                    />
                  </div>
                )}

                {/* Reveal Actions */}
                <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
                  <button
                    type="button"
                    aria-expanded={Boolean(revealedTheoryAnswers[activeTheoryQuestion.id])}
                    onClick={() =>
                      setRevealedTheoryAnswers((prev) => ({
                        ...prev,
                        [activeTheoryQuestion.id]: !prev[activeTheoryQuestion.id],
                      }))
                    }
                    className="inline-flex w-full sm:w-auto min-h-11 sm:min-h-10 items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                  >
                    {revealedTheoryAnswers[activeTheoryQuestion.id] ? (
                      <>
                        <ChevronUp className="h-4 w-4" aria-hidden="true" />
                        <span>Hide Suggested Model Answer</span>
                      </>
                    ) : (
                      <>
                        <ChevronDown className="h-4 w-4" aria-hidden="true" />
                        <span>Reveal Suggested Model Answer</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    aria-expanded={Boolean(revealedTheoryGuides[activeTheoryQuestion.id])}
                    onClick={() =>
                      setRevealedTheoryGuides((prev) => ({
                        ...prev,
                        [activeTheoryQuestion.id]: !prev[activeTheoryQuestion.id],
                      }))
                    }
                    className="inline-flex w-full sm:w-auto min-h-11 sm:min-h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
                  >
                    {revealedTheoryGuides[activeTheoryQuestion.id] ? (
                      <>
                        <ChevronUp className="h-4 w-4" aria-hidden="true" />
                        <span>Hide Suggested Marking Guide</span>
                      </>
                    ) : (
                      <>
                        <ChevronDown className="h-4 w-4" aria-hidden="true" />
                        <span>Reveal Suggested Marking Guide</span>
                      </>
                    )}
                  </button>
                </div>

                {revealedTheoryAnswers[activeTheoryQuestion.id] && (
                  <div className="mt-4">
                    {renderTheoryModelAnswerBlock(activeTheoryQuestion)}
                  </div>
                )}

                {revealedTheoryGuides[activeTheoryQuestion.id] && (
                  <div className="mt-4">
                    {renderSuggestedMarkingGuide(activeTheoryQuestion)}
                  </div>
                )}

                {renderTheorySourceCitation(activeTheoryQuestion, 'practice')}
                {renderVerificationBlock(activeTheoryQuestion, 'theory')}
              </article>

              {/* Practice Navigation Bar */}
              <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
                <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
                  <button
                    type="button"
                    disabled={currentTheoryIndex <= 0}
                    onClick={() => setCurrentTheoryIndex((prev) => Math.max(0, prev - 1))}
                    className="inline-flex min-h-11 sm:min-h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                    <span>Previous</span>
                  </button>
                  <button
                    type="button"
                    disabled={currentTheoryIndex >= theoryQuestions.length - 1}
                    onClick={() =>
                      setCurrentTheoryIndex((prev) =>
                        Math.min(theoryQuestions.length - 1, prev + 1),
                      )
                    }
                    className="inline-flex min-h-11 sm:min-h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <span>Next</span>
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setTheoryMode('review_all')}
                  className="inline-flex w-full sm:w-auto min-h-11 sm:min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800"
                >
                  <span>Review All Theory Questions</span>
                </button>
              </div>
            </div>
          )}

          {/* THEORY REVIEW ALL */}
          {activeTab === 'theory' && theoryMode === 'review_all' && (
            <div className="space-y-6">
              {displayedTheoryQuestions.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-xs text-slate-600 dark:border-slate-700 dark:text-slate-400">
                  No theory questions in this set require verification attention.
                </div>
              ) : (
                displayedTheoryQuestions.map((question, idx) => {
                  const isExpanded = Boolean(expandedTheoryReview[question.id]);

                  return (
                    <article
                      key={question.id}
                      className="border-b border-slate-200 pb-6 last:border-b-0 last:pb-0 dark:border-slate-800"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono tabular-nums">
                          Theory Question {idx + 1} · {formatTheoryTypeBadge(question.questionType)} ·{' '}
                          {question.marks} marks
                        </span>
                        <span>
                          {question.topic} · {question.difficulty}
                        </span>
                      </div>

                      {renderTheorySupportIndicator(question)}

                      <p className="mt-2 text-sm font-medium leading-relaxed text-slate-900 dark:text-slate-100">
                        {question.prompt}
                      </p>

                      {question.questionType === 'structured' && question.subsections?.length && (
                        <ul className="mt-3 space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-sm dark:border-slate-800 dark:bg-slate-950/50">
                          {question.subsections.map((sub) => (
                            <li
                              key={sub.label}
                              className="flex items-start justify-between gap-3 text-slate-800 dark:text-slate-200"
                            >
                              <span>
                                <span className="font-mono text-xs font-semibold text-blue-700 dark:text-blue-400">
                                  ({sub.label})
                                </span>{' '}
                                {sub.prompt}
                              </span>
                              <span className="shrink-0 font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                                [{sub.marks}m]
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          setExpandedTheoryReview((prev) => ({
                            ...prev,
                            [question.id]: !prev[question.id],
                          }))
                        }
                        aria-expanded={isExpanded}
                        className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
                      >
                        {isExpanded ? (
                          <>
                            <ChevronUp className="h-4 w-4" aria-hidden="true" />
                            <span>Hide suggested model answer & marking guide</span>
                          </>
                        ) : (
                          <>
                            <ChevronDown className="h-4 w-4" aria-hidden="true" />
                            <span>Show suggested model answer & marking guide</span>
                          </>
                        )}
                      </button>

                      {isExpanded && (
                        <div className="mt-3 space-y-3">
                          {renderTheoryModelAnswerBlock(question)}
                          {renderSuggestedMarkingGuide(question)}
                        </div>
                      )}

                      {renderTheorySourceCitation(question, 'review')}
                      {renderVerificationBlock(question, 'theory')}
                    </article>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
