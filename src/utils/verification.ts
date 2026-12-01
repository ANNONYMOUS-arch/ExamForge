import type {
  ObjectiveQuestion,
  ObjVerificationChecks,
  QuestionSet,
  QuestionSetVerificationSummary,
  QuestionVerificationRecord,
  TheoryQuestion,
  TheoryVerificationChecks,
  VerificationQuestionResult,
} from '../types/domain';

export type VerificationCheckOutcome = 'passed' | 'failed' | 'unavailable';

export interface VerificationCheckDisplayRow {
  key: string;
  outcome: VerificationCheckOutcome;
  label: string;
}

export function resolveVerificationCheckRow(
  key: string,
  state: boolean | null | undefined,
  labels: { passed: string; failed: string; unavailable: string },
): VerificationCheckDisplayRow {
  if (state === true) {
    return { key, outcome: 'passed', label: labels.passed };
  }
  if (state === false) {
    return { key, outcome: 'failed', label: labels.failed };
  }
  return { key, outcome: 'unavailable', label: labels.unavailable };
}

function invertCheck(value: boolean | null | undefined): boolean | null {
  if (typeof value !== 'boolean') return null;
  return !value;
}

export function getObjCheckDisplayRows(
  checks: ObjVerificationChecks,
): VerificationCheckDisplayRow[] {
  return [
    resolveVerificationCheckRow('answerSupportedBySource', checks.answerSupportedBySource, {
      passed: 'Answer supported by source',
      failed: 'Answer is not supported by source',
      unavailable: 'Answer support check unavailable',
    }),
    resolveVerificationCheckRow('explanationAgreesWithAnswer', checks.explanationAgreesWithAnswer, {
      passed: 'Explanation matches selected answer',
      failed: 'Explanation does not match selected answer',
      unavailable: 'Explanation alignment check unavailable',
    }),
    resolveVerificationCheckRow('singleDefensibleAnswer', checks.singleDefensibleAnswer, {
      passed: 'Single defensible answer',
      failed: 'Answer is not uniquely defensible',
      unavailable: 'Single-answer check unavailable',
    }),
    resolveVerificationCheckRow(
      'multiplePotentiallyCorrect',
      invertCheck(checks.multiplePotentiallyCorrect),
      {
        passed: 'No multiple valid options',
        failed: 'Multiple potentially valid options',
        unavailable: 'Multiple-option check unavailable',
      },
    ),
    resolveVerificationCheckRow(
      'introducesUnsupportedInfo',
      invertCheck(checks.introducesUnsupportedInfo),
      {
        passed: 'No unsupported external claims',
        failed: 'Unsupported external claims detected',
        unavailable: 'Unsupported-claims check unavailable',
      },
    ),
  ];
}

export function getTheoryCheckDisplayRows(
  checks: TheoryVerificationChecks,
): VerificationCheckDisplayRow[] {
  return [
    resolveVerificationCheckRow('modelAnswerSupported', checks.modelAnswerSupported, {
      passed: 'Model answer supported by source',
      failed: 'Model answer is not supported by source',
      unavailable: 'Model answer support check unavailable',
    }),
    resolveVerificationCheckRow('markingPointsCorrespond', checks.markingPointsCorrespond, {
      passed: 'Marking points match prompt',
      failed: 'Marking points do not match prompt',
      unavailable: 'Marking-points check unavailable',
    }),
    resolveVerificationCheckRow('coversImportantSourceInfo', checks.coversImportantSourceInfo, {
      passed: 'Covers key source points',
      failed: 'Key source details are missing',
      unavailable: 'Key-source coverage check unavailable',
    }),
    resolveVerificationCheckRow('markingAllocationConsistent', checks.markingAllocationConsistent, {
      passed: 'Mark allocation consistent',
      failed: 'Mark allocation is inconsistent',
      unavailable: 'Mark allocation check unavailable',
    }),
    resolveVerificationCheckRow(
      'containsUnsupportedStatements',
      invertCheck(checks.containsUnsupportedStatements),
      {
        passed: 'No unsupported statements',
        failed: 'Unsupported statements detected',
        unavailable: 'Unsupported-statements check unavailable',
      },
    ),
  ];
}

export function isQuestionNeedingAttention(
  verification?: QuestionVerificationRecord,
): boolean {
  if (!verification) return false;
  return (
    verification.status === 'NEEDS_REVIEW' ||
    verification.status === 'UNSUPPORTED' ||
    verification.status === 'VERIFICATION_FAILED'
  );
}

export function computeVerificationSummary(
  questionSet: QuestionSet,
  modelOverride?: string,
  timestampOverride?: string,
): QuestionSetVerificationSummary | undefined {
  const allVerifications: Array<QuestionVerificationRecord | undefined> = [
    ...questionSet.objectiveQuestions.map((q) => q.verification),
    ...questionSet.theoryQuestions.map((q) => q.verification),
  ];

  const verifiedAny = allVerifications.some(Boolean);
  if (!verifiedAny) {
    return undefined;
  }

  let verifiedCount = 0;
  let needsReviewCount = 0;
  let unsupportedCount = 0;
  let failedCount = 0;
  let unverifiedCount = 0;
  let latestTimestamp = timestampOverride ?? '';
  let latestModel = modelOverride ?? '';

  for (const v of allVerifications) {
    if (!v) {
      unverifiedCount += 1;
      continue;
    }
    if (v.verifiedAt && v.verifiedAt > latestTimestamp) {
      latestTimestamp = v.verifiedAt;
    }
    if (v.model && !latestModel) {
      latestModel = v.model;
    }
    switch (v.status) {
      case 'VERIFIED':
        verifiedCount += 1;
        break;
      case 'NEEDS_REVIEW':
        needsReviewCount += 1;
        break;
      case 'UNSUPPORTED':
        unsupportedCount += 1;
        break;
      case 'VERIFICATION_FAILED':
        failedCount += 1;
        break;
    }
  }

  return {
    verifiedCount,
    needsReviewCount,
    unsupportedCount,
    failedCount,
    unverifiedCount,
    totalQuestions: allVerifications.length,
    lastVerifiedAt: latestTimestamp || new Date().toISOString(),
    model: latestModel || questionSet.verificationSummary?.model || 'gemini-4-hydrogen',
  };
}

/**
 * Merges server verification results onto a QuestionSet without overwriting
 * any generated answers or explanations.
 */
export function applyVerificationResultsToSet(
  questionSet: QuestionSet,
  results: VerificationQuestionResult[],
  model?: string,
): QuestionSet {
  const resultMap = new Map<string, QuestionVerificationRecord>();
  for (const item of results) {
    resultMap.set(item.questionId, item.verification);
  }

  const nextObj: ObjectiveQuestion[] = questionSet.objectiveQuestions.map((q) => {
    const incoming = resultMap.get(q.id);
    if (!incoming) return q;

    const preservedOriginal = q.verification?.originalObjSnapshot;
    const nextVerification: QuestionVerificationRecord = preservedOriginal
      ? { ...incoming, originalObjSnapshot: preservedOriginal }
      : incoming;

    const nextSupportStatus =
      nextVerification.status === 'VERIFIED'
        ? 'fully_supported'
        : nextVerification.status === 'NEEDS_REVIEW' ||
            nextVerification.status === 'UNSUPPORTED'
          ? 'needs_review'
          : q.supportStatus;

    return {
      ...q,
      supportStatus: nextSupportStatus,
      verification: nextVerification,
    };
  });

  const nextTheory: TheoryQuestion[] = questionSet.theoryQuestions.map((q) => {
    const incoming = resultMap.get(q.id);
    if (!incoming) return q;

    const preservedOriginal = q.verification?.originalTheorySnapshot;
    const nextVerification: QuestionVerificationRecord = preservedOriginal
      ? { ...incoming, originalTheorySnapshot: preservedOriginal }
      : incoming;

    const nextSupportStatus =
      nextVerification.status === 'VERIFIED'
        ? 'fully_supported'
        : nextVerification.status === 'NEEDS_REVIEW' ||
            nextVerification.status === 'UNSUPPORTED'
          ? 'needs_review'
          : q.supportStatus;

    return {
      ...q,
      supportStatus: nextSupportStatus,
      verification: nextVerification,
    };
  });

  const updated: QuestionSet = {
    ...questionSet,
    objectiveQuestions: nextObj,
    theoryQuestions: nextTheory,
  };

  return {
    ...updated,
    verificationSummary: computeVerificationSummary(updated, model),
  };
}

/**
 * Accepts a proposed correction for an individual question while preserving the
 * original generated answer inside `verification.originalObjSnapshot` or
 * `verification.originalTheorySnapshot`.
 */
export function acceptProposedCorrectionInSet(
  questionSet: QuestionSet,
  questionId: string,
  nowIso: string = new Date().toISOString(),
): QuestionSet {
  const nextObj: ObjectiveQuestion[] = questionSet.objectiveQuestions.map((q) => {
    if (q.id !== questionId || !q.verification?.proposedObjCorrection) {
      return q;
    }

    const proposed = q.verification.proposedObjCorrection;
    const originalSnapshot = q.verification.originalObjSnapshot ?? {
      correctAnswer: q.correctAnswer,
      explanation: q.explanation,
      sourcePageNumber: q.sourcePageNumber,
      sourcePageNumbers: q.sourcePageNumbers,
      sourceExcerpt: q.sourceExcerpt,
    };

    const nextPageNumbers =
      proposed.sourcePageNumbers && proposed.sourcePageNumbers.length > 0
        ? proposed.sourcePageNumbers
        : q.sourcePageNumbers;

    return {
      ...q,
      correctAnswer: proposed.correctAnswer ?? q.correctAnswer,
      explanation: proposed.explanation ?? q.explanation,
      sourcePageNumber: nextPageNumbers?.[0] ?? q.sourcePageNumber,
      sourcePageNumbers: nextPageNumbers,
      sourceExcerpt: proposed.sourceExcerpt ?? q.sourceExcerpt,
      verification: {
        ...q.verification,
        correctionState: 'accepted',
        resolvedAt: nowIso,
        originalObjSnapshot: originalSnapshot,
      },
    };
  });

  const nextTheory: TheoryQuestion[] = questionSet.theoryQuestions.map((q) => {
    if (q.id !== questionId || !q.verification?.proposedTheoryCorrection) {
      return q;
    }

    const proposed = q.verification.proposedTheoryCorrection;
    const originalSnapshot = q.verification.originalTheorySnapshot ?? {
      modelAnswer: q.modelAnswer,
      keyPoints: q.keyPoints,
      markingGuide: q.markingGuide,
      subsections: q.subsections,
      sourcePageNumbers: q.sourcePageNumbers,
      sourceExcerpt: q.sourceExcerpt,
    };

    return {
      ...q,
      modelAnswer: proposed.modelAnswer ?? q.modelAnswer,
      keyPoints: proposed.keyPoints ?? q.keyPoints,
      markingGuide: proposed.markingGuide ?? q.markingGuide,
      subsections: proposed.subsections ?? q.subsections,
      sourcePageNumbers:
        proposed.sourcePageNumbers && proposed.sourcePageNumbers.length > 0
          ? proposed.sourcePageNumbers
          : q.sourcePageNumbers,
      sourceExcerpt: proposed.sourceExcerpt ?? q.sourceExcerpt,
      verification: {
        ...q.verification,
        correctionState: 'accepted',
        resolvedAt: nowIso,
        originalTheorySnapshot: originalSnapshot,
      },
    };
  });

  const updated: QuestionSet = {
    ...questionSet,
    objectiveQuestions: nextObj,
    theoryQuestions: nextTheory,
  };

  return {
    ...updated,
    verificationSummary: computeVerificationSummary(updated),
  };
}

/**
 * Rejects a proposed correction, leaving the original generated answer untouched.
 */
export function rejectProposedCorrectionInSet(
  questionSet: QuestionSet,
  questionId: string,
  nowIso: string = new Date().toISOString(),
): QuestionSet {
  const nextObj = questionSet.objectiveQuestions.map((q) => {
    if (q.id !== questionId || !q.verification) return q;
    return {
      ...q,
      verification: {
        ...q.verification,
        correctionState: 'rejected' as const,
        resolvedAt: nowIso,
      },
    };
  });

  const nextTheory = questionSet.theoryQuestions.map((q) => {
    if (q.id !== questionId || !q.verification) return q;
    return {
      ...q,
      verification: {
        ...q.verification,
        correctionState: 'rejected' as const,
        resolvedAt: nowIso,
      },
    };
  });

  const updated: QuestionSet = {
    ...questionSet,
    objectiveQuestions: nextObj,
    theoryQuestions: nextTheory,
  };

  return {
    ...updated,
    verificationSummary: computeVerificationSummary(updated),
  };
}
