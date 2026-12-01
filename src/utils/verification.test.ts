import assert from 'node:assert/strict';
import test from 'node:test';
import type { QuestionSet, VerificationQuestionResult } from '../types/domain';
import {
  acceptProposedCorrectionInSet,
  applyVerificationResultsToSet,
  computeVerificationSummary,
  getObjCheckDisplayRows,
  getTheoryCheckDisplayRows,
  isQuestionNeedingAttention,
  rejectProposedCorrectionInSet,
  resolveVerificationCheckRow,
} from './verification';

function makeSampleQuestionSet(): QuestionSet {
  return {
    id: 'qs-sample-1',
    name: 'CSC 301 Sample Set',
    documentId: 'doc-1',
    sourceDocumentName: 'OS Notes.pdf',
    courseCode: 'CSC 301',
    courseName: 'Operating Systems',
    objCount: 1,
    theoryCount: 1,
    dateGenerated: '2026-11-28',
    isDemonstrationData: false,
    persistenceStatus: 'session_only',
    objectiveQuestions: [
      {
        id: 'obj-1',
        prompt: 'Which algorithm minimizes average waiting time?',
        options: [
          { key: 'A', text: 'FCFS' },
          { key: 'B', text: 'SJF' },
          { key: 'C', text: 'RR' },
          { key: 'D', text: 'LIFO' },
        ],
        correctAnswer: 'A',
        explanation: 'Original explanation claiming A.',
        topic: 'CPU Scheduling',
        difficulty: 'Medium',
        sourceDocumentId: 'doc-1',
        sourceDocumentName: 'OS Notes.pdf',
        sourcePageNumber: 1,
        sourcePageNumbers: [1],
        sourceExcerpt: 'Original excerpt',
        supportStatus: 'fully_supported',
      },
    ],
    theoryQuestions: [
      {
        id: 'th-1',
        questionType: 'short_answer',
        difficulty: 'Medium',
        topic: 'Deadlock',
        marks: 10,
        prompt: 'Explain Circular Wait prevention.',
        modelAnswer: 'Original incomplete model answer.',
        keyPoints: ['Original point'],
        markingGuide: [{ criterion: 'Original criterion', marks: 10 }],
        sourceDocumentId: 'doc-1',
        sourceDocumentName: 'OS Notes.pdf',
        sourcePageNumbers: [2],
        sourceExcerpt: 'Original theory excerpt',
        supportStatus: 'fully_supported',
      },
    ],
  };
}

test('13 & 14. Preserves original generated answers during verification and across Accept/Reject workflows', () => {
  const initial = makeSampleQuestionSet();

  const verificationResults: VerificationQuestionResult[] = [
    {
      questionId: 'obj-1',
      kind: 'obj',
      verification: {
        status: 'NEEDS_REVIEW',
        verifiedAt: '2026-11-28T05:00:00.000Z',
        model: 'gemini-4-hydrogen',
        summary: 'Source page 1 indicates Option B (SJF) rather than Option A.',
        warnings: ['Selected option A conflicts with page 1 text.'],
        evidence: {
          documentName: 'OS Notes.pdf',
          pageNumbers: [1],
          excerpt: 'Shortest Job First minimizes average waiting time.',
          verifiedAgainstPages: true,
        },
        proposedObjCorrection: {
          correctAnswer: 'B',
          explanation: 'Corrected explanation aligned with page 1 (SJF).',
          sourcePageNumbers: [1],
          rationale: 'Align answer key with page 1.',
        },
        correctionState: 'pending',
      },
    },
    {
      questionId: 'th-1',
      kind: 'theory',
      verification: {
        status: 'NEEDS_REVIEW',
        verifiedAt: '2026-11-28T05:00:00.000Z',
        model: 'gemini-4-hydrogen',
        summary: 'Model answer should specify strict integer lock ordering.',
        warnings: ['Omits strict rank ordering mechanism on page 2.'],
        evidence: {
          documentName: 'OS Notes.pdf',
          pageNumbers: [2],
          excerpt: 'Strict total ordering on lock ranks prevents Circular Wait.',
          verifiedAgainstPages: true,
        },
        proposedTheoryCorrection: {
          modelAnswer: 'Corrected model answer explaining strict integer lock ordering.',
          keyPoints: ['Assign unique integer ranks', 'Acquire in strictly increasing order'],
          sourcePageNumbers: [2],
          rationale: 'Include exact mechanism from page 2.',
        },
        correctionState: 'pending',
      },
    },
  ];

  // Step 1: Applying verification results NEVER silently overwrites original answers
  const afterVerify = applyVerificationResultsToSet(
    initial,
    verificationResults,
    'gemini-4-hydrogen',
  );

  assert.equal(afterVerify.objectiveQuestions[0].correctAnswer, 'A');
  assert.equal(
    afterVerify.objectiveQuestions[0].explanation,
    'Original explanation claiming A.',
  );
  assert.equal(
    afterVerify.theoryQuestions[0].modelAnswer,
    'Original incomplete model answer.',
  );
  assert.equal(afterVerify.verificationSummary?.needsReviewCount, 2);
  assert.equal(isQuestionNeedingAttention(afterVerify.objectiveQuestions[0].verification), true);

  // Step 2: Accepting OBJ correction updates active answer while preserving originalObjSnapshot
  const afterAcceptObj = acceptProposedCorrectionInSet(
    afterVerify,
    'obj-1',
    '2026-11-28T05:05:00.000Z',
  );
  const objAfterAccept = afterAcceptObj.objectiveQuestions[0];
  assert.equal(objAfterAccept.correctAnswer, 'B');
  assert.equal(
    objAfterAccept.explanation,
    'Corrected explanation aligned with page 1 (SJF).',
  );
  assert.equal(objAfterAccept.verification?.correctionState, 'accepted');
  assert.equal(objAfterAccept.verification?.originalObjSnapshot?.correctAnswer, 'A');
  assert.equal(
    objAfterAccept.verification?.originalObjSnapshot?.explanation,
    'Original explanation claiming A.',
  );

  // Step 3: Rejecting Theory correction retains original modelAnswer untouched
  const afterRejectTheory = rejectProposedCorrectionInSet(
    afterAcceptObj,
    'th-1',
    '2026-11-28T05:06:00.000Z',
  );
  const thAfterReject = afterRejectTheory.theoryQuestions[0];
  assert.equal(thAfterReject.modelAnswer, 'Original incomplete model answer.');
  assert.equal(thAfterReject.verification?.correctionState, 'rejected');

  // Step 4: Accepting Theory correction also preserves originalTheorySnapshot
  const afterAcceptTheory = acceptProposedCorrectionInSet(afterVerify, 'th-1');
  assert.equal(
    afterAcceptTheory.theoryQuestions[0].modelAnswer,
    'Corrected model answer explaining strict integer lock ordering.',
  );
  assert.equal(
    afterAcceptTheory.theoryQuestions[0].verification?.originalTheorySnapshot?.modelAnswer,
    'Original incomplete model answer.',
  );

  const summary = computeVerificationSummary(afterVerify);
  assert.equal(summary?.totalQuestions, 2);
  assert.equal(summary?.needsReviewCount, 2);
});

test('15. Check display helpers render distinct passed, failed, and unavailable labels without positive text on failures', () => {
  const singlePass = resolveVerificationCheckRow('sample', true, {
    passed: 'Passed label',
    failed: 'Failed label',
    unavailable: 'Unavailable label',
  });
  const singleFail = resolveVerificationCheckRow('sample', false, {
    passed: 'Passed label',
    failed: 'Failed label',
    unavailable: 'Unavailable label',
  });
  const singleNull = resolveVerificationCheckRow('sample', null, {
    passed: 'Passed label',
    failed: 'Failed label',
    unavailable: 'Unavailable label',
  });

  assert.equal(singlePass.outcome, 'passed');
  assert.equal(singlePass.label, 'Passed label');
  assert.equal(singleFail.outcome, 'failed');
  assert.equal(singleFail.label, 'Failed label');
  assert.equal(singleNull.outcome, 'unavailable');
  assert.equal(singleNull.label, 'Unavailable label');

  const mixedTheoryRows = getTheoryCheckDisplayRows({
    modelAnswerSupported: false,
    markingPointsCorrespond: false,
    coversImportantSourceInfo: null,
    markingAllocationConsistent: true,
    containsUnsupportedStatements: true,
  });

  assert.deepEqual(
    mixedTheoryRows.map((row) => [row.key, row.outcome, row.label]),
    [
      ['modelAnswerSupported', 'failed', 'Model answer is not supported by source'],
      ['markingPointsCorrespond', 'failed', 'Marking points do not match prompt'],
      ['coversImportantSourceInfo', 'unavailable', 'Key-source coverage check unavailable'],
      ['markingAllocationConsistent', 'passed', 'Mark allocation consistent'],
      ['containsUnsupportedStatements', 'failed', 'Unsupported statements detected'],
    ],
  );
  // Ensure failed checks never display positive assertion phrasing
  assert.equal(
    mixedTheoryRows.find((r) => r.key === 'containsUnsupportedStatements')?.label.includes('No unsupported'),
    false,
  );

  const mixedObjRows = getObjCheckDisplayRows({
    answerSupportedBySource: true,
    explanationAgreesWithAnswer: false,
    singleDefensibleAnswer: null,
    multiplePotentiallyCorrect: true,
    introducesUnsupportedInfo: false,
  });

  assert.deepEqual(
    mixedObjRows.map((row) => [row.key, row.outcome, row.label]),
    [
      ['answerSupportedBySource', 'passed', 'Answer supported by source'],
      ['explanationAgreesWithAnswer', 'failed', 'Explanation does not match selected answer'],
      ['singleDefensibleAnswer', 'unavailable', 'Single-answer check unavailable'],
      ['multiplePotentiallyCorrect', 'failed', 'Multiple potentially valid options'],
      ['introducesUnsupportedInfo', 'passed', 'No unsupported external claims'],
    ],
  );
});
