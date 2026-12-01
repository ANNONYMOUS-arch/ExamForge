import assert from 'node:assert/strict';
import test from 'node:test';
import { getActiveUsageLimits, getGlobalSpendingPolicy } from '../config/usageLimits';
import { SessionUsageLedger } from './costTracker';
import {
  GeminiServiceError,
  verifyQuestionsWithGemini,
} from './geminiService';
import {
  checkTheoryMarkingConsistency,
  isQuoteGroundedInPages,
  validateVerificationRequest,
} from './verificationValidation';
import type { ExtractedPdfPage, ObjectiveQuestion, TheoryQuestion } from '../../src/types/domain';

function makeExtractedPages(): ExtractedPdfPage[] {
  return [
    {
      pageNumber: 1,
      text: 'Non-preemptive Shortest Job First (SJF) schedules the ready process with the smallest next CPU burst, provably minimizing average waiting time across processes.',
      characterCount: 158,
      wordCount: 22,
      hasExtractableText: true,
    },
    {
      pageNumber: 2,
      text: 'Coffman et al. established four necessary deadlock conditions: Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait. Strict total ordering on lock ranks prevents Circular Wait.',
      characterCount: 189,
      wordCount: 27,
      hasExtractableText: true,
    },
    {
      pageNumber: 3,
      text: 'Banker algorithm evaluates every allocation request by testing whether at least one safe execution sequence remains for all processes.',
      characterCount: 132,
      wordCount: 19,
      hasExtractableText: true,
    },
  ];
}

function makeObjQuestion(id: string, override: Partial<ObjectiveQuestion> = {}): ObjectiveQuestion {
  return {
    id,
    topic: 'CPU Scheduling',
    difficulty: 'Medium',
    sourceDocumentId: 'doc-1',
    sourceDocumentName: 'OS Notes.pdf',
    sourcePageNumber: 1,
    sourcePageNumbers: [1],
    sourceExcerpt:
      'Non-preemptive Shortest Job First (SJF) schedules the ready process with the smallest next CPU burst',
    prompt: 'Which non-preemptive CPU scheduling algorithm minimizes average waiting time?',
    options: [
      { key: 'A', text: 'First-Come, First-Served' },
      { key: 'B', text: 'Shortest Job First (SJF)' },
      { key: 'C', text: 'Round Robin' },
      { key: 'D', text: 'Priority Scheduling' },
    ],
    correctAnswer: 'B',
    explanation:
      'Shortest Job First schedules the smallest next CPU burst and provably minimizes average waiting time.',
    ...override,
  };
}

function makeTheoryQuestion(id: string, override: Partial<TheoryQuestion> = {}): TheoryQuestion {
  return {
    id,
    questionType: 'short_answer',
    difficulty: 'Medium',
    topic: 'Deadlock Prevention',
    marks: 10,
    prompt: 'State the four Coffman conditions and explain how total ordering breaks Circular Wait.',
    modelAnswer:
      'The four Coffman conditions are Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait. Imposing strict total ordering on lock ranks breaks Circular Wait.',
    keyPoints: [
      'Lists Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait.',
      'Explains how strict total ordering prevents cyclic wait dependencies.',
    ],
    markingGuide: [
      { criterion: 'Four Coffman conditions accurately listed', marks: 6 },
      { criterion: 'Strict total ordering breaks Circular Wait', marks: 4 },
    ],
    sourceDocumentId: 'doc-1',
    sourceDocumentName: 'OS Notes.pdf',
    sourcePageNumbers: [2],
    sourceExcerpt:
      'Coffman et al. established four necessary deadlock conditions: Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait.',
    supportStatus: 'fully_supported',
    ...override,
  };
}

function makeVerifyBody(overrides: Record<string, unknown> = {}) {
  return {
    userId: 'student-verify-1',
    questionSetId: 'qs-verify-1',
    documentId: 'doc-1',
    documentTitle: 'OS Notes.pdf',
    pages: makeExtractedPages(),
    mode: 'set',
    objectiveQuestions: [makeObjQuestion('obj-1')],
    theoryQuestions: [makeTheoryQuestion('th-1')],
    ...overrides,
  };
}

test('1 & 5. Verifies supported OBJ and Theory questions as VERIFIED when grounded quote and checks pass', async () => {
  const ledger = new SessionUsageLedger();
  const res = await verifyQuestionsWithGemini(makeVerifyBody(), {
    usageLedger: ledger,
    invoker: async () => ({
      text: JSON.stringify({
        results: [
          {
            questionId: 'obj-1',
            status: 'VERIFIED',
            summary: 'Option B and explanation match page 1.',
            warnings: [],
            evidencePageNumbers: [1],
            evidenceExcerpt:
              'Non-preemptive Shortest Job First (SJF) schedules the ready process with the smallest next CPU burst, provably minimizing average waiting time across processes.',
            objChecks: {
              answerSupportedBySource: true,
              explanationAgreesWithAnswer: true,
              singleDefensibleAnswer: true,
              multiplePotentiallyCorrect: false,
              introducesUnsupportedInfo: false,
            },
          },
          {
            questionId: 'th-1',
            status: 'VERIFIED',
            summary: 'Model answer and marking points align with page 2.',
            warnings: [],
            evidencePageNumbers: [2],
            evidenceExcerpt:
              'Coffman et al. established four necessary deadlock conditions: Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait. Strict total ordering on lock ranks prevents Circular Wait.',
            theoryChecks: {
              modelAnswerSupported: true,
              markingPointsCorrespond: true,
              coversImportantSourceInfo: true,
              markingAllocationConsistent: true,
              containsUnsupportedStatements: false,
            },
          },
        ],
      }),
      inputTokens: 400,
      outputTokens: 250,
    }),
  });

  assert.equal(res.overallStatus, 'completed');
  assert.equal(res.metadata.verifiedCount, 2);
  assert.equal(res.results[0].verification.status, 'VERIFIED');
  assert.equal(res.results[0].verification.evidence.verifiedAgainstPages, true);
  assert.equal(res.results[1].verification.status, 'VERIFIED');
  assert.equal(ledger.getUserVerificationCount('student-verify-1'), 1);
});

test('2, 3 & 4. Flags unsupported OBJ, explanation mismatch, and multiple valid options without overwriting originals', async () => {
  const ledger = new SessionUsageLedger();
  const res = await verifyQuestionsWithGemini(
    makeVerifyBody({
      objectiveQuestions: [
        makeObjQuestion('obj-unsupported', { correctAnswer: 'A' }),
        makeObjQuestion('obj-mismatch'),
        makeObjQuestion('obj-ambiguous'),
      ],
      theoryQuestions: [],
    }),
    {
      usageLedger: ledger,
      invoker: async () => ({
        text: JSON.stringify({
          results: [
            {
              questionId: 'obj-unsupported',
              status: 'UNSUPPORTED',
              summary: 'Page 1 supports SJF (Option B), not FCFS (Option A).',
              warnings: ['Option A is contradicted by page 1.'],
              evidencePageNumbers: [1],
              evidenceExcerpt:
                'Non-preemptive Shortest Job First (SJF) schedules the ready process with the smallest next CPU burst, provably minimizing average waiting time across processes.',
              objChecks: {
                answerSupportedBySource: false,
                explanationAgreesWithAnswer: false,
                singleDefensibleAnswer: true,
                multiplePotentiallyCorrect: false,
                introducesUnsupportedInfo: false,
              },
              proposedCorrection: {
                correctAnswer: 'B',
                explanation: 'Page 1 states SJF (Option B) minimizes average waiting time.',
                sourcePageNumbers: [1],
                rationale: 'Align answer key with page 1 text.',
              },
            },
            {
              questionId: 'obj-mismatch',
              // Anti-rubber-stamp test: Gemini claims VERIFIED even though explanationAgreesWithAnswer is false!
              status: 'VERIFIED',
              summary: 'Claimed verified despite explanation mismatch.',
              warnings: [],
              evidencePageNumbers: [1],
              evidenceExcerpt:
                'Non-preemptive Shortest Job First (SJF) schedules the ready process with the smallest next CPU burst',
              objChecks: {
                answerSupportedBySource: true,
                explanationAgreesWithAnswer: false,
                singleDefensibleAnswer: true,
                multiplePotentiallyCorrect: false,
                introducesUnsupportedInfo: false,
              },
            },
            {
              questionId: 'obj-ambiguous',
              status: 'VERIFIED',
              summary: 'Claimed verified despite ambiguity.',
              warnings: [],
              evidencePageNumbers: [1],
              evidenceExcerpt:
                'Non-preemptive Shortest Job First (SJF) schedules the ready process with the smallest next CPU burst',
              objChecks: {
                answerSupportedBySource: true,
                explanationAgreesWithAnswer: true,
                singleDefensibleAnswer: false,
                multiplePotentiallyCorrect: true,
                introducesUnsupportedInfo: false,
              },
            },
          ],
        }),
      }),
    },
  );

  const r0 = res.results[0].verification;
  const r1 = res.results[1].verification;
  const r2 = res.results[2].verification;

  assert.equal(r0.status, 'UNSUPPORTED');
  assert.equal(r0.proposedObjCorrection?.correctAnswer, 'B');
  assert.equal(r0.correctionState, 'pending');

  // Downgraded deterministically from VERIFIED to NEEDS_REVIEW
  assert.equal(r1.status, 'NEEDS_REVIEW');
  assert.ok(r1.warnings.some((w) => w.toLowerCase().includes('explanation')));

  assert.equal(r2.status, 'NEEDS_REVIEW');
  assert.ok(r2.warnings.some((w) => w.toLowerCase().includes('more than one option')));
});

test('6 & 7. Detects unsupported theory statements, inconsistent mark totals, and fabricated/invalid page numbers', async () => {
  const ledger = new SessionUsageLedger();
  const inconsistentTheory = makeTheoryQuestion('th-bad-marks', {
    marks: 15, // guide sums to 10 != 15
    sourcePageNumbers: [99], // fabricated page 99
  });

  assert.equal(checkTheoryMarkingConsistency(inconsistentTheory).consistent, false);

  const res = await verifyQuestionsWithGemini(
    makeVerifyBody({
      objectiveQuestions: [],
      theoryQuestions: [inconsistentTheory],
    }),
    {
      usageLedger: ledger,
      invoker: async () => ({
        text: JSON.stringify({
          results: [
            {
              questionId: 'th-bad-marks',
              status: 'VERIFIED',
              summary: 'Model attempted to mark VERIFIED despite bad page & marks.',
              warnings: [],
              evidencePageNumbers: [99],
              evidenceExcerpt: 'Completely fabricated quote not present in extracted document.',
              theoryChecks: {
                modelAnswerSupported: true,
                markingPointsCorrespond: true,
                coversImportantSourceInfo: true,
                markingAllocationConsistent: true,
                containsUnsupportedStatements: true,
              },
              proposedCorrection: {
                markingGuide: [
                  { criterion: 'Coffman conditions', marks: 8 },
                  { criterion: 'Total ordering proof', marks: 7 },
                ],
                sourcePageNumbers: [2],
                rationale: 'Correct total marks to 15 and cite page 2.',
              },
            },
          ],
        }),
      }),
    },
  );

  const v = res.results[0].verification;
  assert.notEqual(v.status, 'VERIFIED');
  assert.equal(v.evidence.verifiedAgainstPages, false);
  assert.ok(v.warnings.some((w) => w.includes('99')));
  assert.ok(v.warnings.some((w) => w.includes('15')));
  assert.deepEqual(v.proposedTheoryCorrection?.sourcePageNumbers, [2]);
});

test('8. Handles missing/empty extracted pages gracefully without calling Gemini or consuming quota', async () => {
  const ledger = new SessionUsageLedger();
  let invokerCalled = false;

  const res = await verifyQuestionsWithGemini(
    makeVerifyBody({
      pages: [{ pageNumber: 1, text: '   ', characterCount: 0, wordCount: 0, hasExtractableText: false }],
    }),
    {
      usageLedger: ledger,
      invoker: async () => {
        invokerCalled = true;
        return { text: '{}' };
      },
    },
  );

  assert.equal(invokerCalled, false);
  assert.equal(res.overallStatus, 'failed');
  assert.equal(res.metadata.failedCount, 2);
  assert.equal(res.results[0].verification.status, 'VERIFICATION_FAILED');
  assert.equal(res.results[1].verification.status, 'VERIFICATION_FAILED');
  assert.equal(ledger.getUserVerificationCount('student-verify-1'), 0);
});

test('9 & 10. Handles malformed verification JSON and timeouts cleanly while preserving partial batches', async () => {
  const ledger = new SessionUsageLedger();

  // Malformed JSON across single batch
  const malformedRes = await verifyQuestionsWithGemini(makeVerifyBody(), {
    usageLedger: ledger,
    invoker: async () => ({ text: '{ broken json' }),
  });
  assert.equal(malformedRes.overallStatus, 'failed');
  assert.equal(malformedRes.results[0].verification.status, 'VERIFICATION_FAILED');
  assert.equal(malformedRes.results[1].verification.status, 'VERIFICATION_FAILED');
  assert.equal(ledger.getUserVerificationCount('student-verify-1'), 0);

  // Timeout on batch
  const timeoutRes = await verifyQuestionsWithGemini(makeVerifyBody(), {
    usageLedger: ledger,
    timeoutMs: 25,
    invoker: () => new Promise((resolve) => setTimeout(() => resolve({ text: '{}' }), 150)),
  });
  assert.equal(timeoutRes.overallStatus, 'failed');
  assert.equal(timeoutRes.results[0].verification.status, 'VERIFICATION_FAILED');
  assert.ok(timeoutRes.failureReason?.toLowerCase().includes('timed out'));
});

test('11. Prevents duplicate concurrent verification requests via 409 DUPLICATE_REQUEST', async () => {
  const ledger = new SessionUsageLedger();
  const locks = new Set<string>();
  let releaseFirst!: () => void;

  const firstPromise = verifyQuestionsWithGemini(makeVerifyBody(), {
    usageLedger: ledger,
    inFlightLocks: locks,
    invoker: () =>
      new Promise((resolve) => {
        releaseFirst = () =>
          resolve({
            text: JSON.stringify({
              results: [
                {
                  questionId: 'obj-1',
                  status: 'VERIFIED',
                  summary: 'OK',
                  warnings: [],
                  evidencePageNumbers: [1],
                  evidenceExcerpt:
                    'Non-preemptive Shortest Job First (SJF) schedules the ready process with the smallest next CPU burst',
                  objChecks: {
                    answerSupportedBySource: true,
                    explanationAgreesWithAnswer: true,
                    singleDefensibleAnswer: true,
                    multiplePotentiallyCorrect: false,
                    introducesUnsupportedInfo: false,
                  },
                },
                {
                  questionId: 'th-1',
                  status: 'VERIFIED',
                  summary: 'OK',
                  warnings: [],
                  evidencePageNumbers: [2],
                  evidenceExcerpt:
                    'Coffman et al. established four necessary deadlock conditions: Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait.',
                  theoryChecks: {
                    modelAnswerSupported: true,
                    markingPointsCorrespond: true,
                    coversImportantSourceInfo: true,
                    markingAllocationConsistent: true,
                    containsUnsupportedStatements: false,
                  },
                },
              ],
            }),
          });
      }),
  });

  // Give first call a tick to acquire lock
  await new Promise((r) => setTimeout(r, 10));

  await assert.rejects(
    () =>
      verifyQuestionsWithGemini(makeVerifyBody(), {
        usageLedger: ledger,
        inFlightLocks: locks,
        invoker: async () => ({ text: '{}' }),
      }),
    (err: unknown) =>
      err instanceof GeminiServiceError &&
      err.code === 'DUPLICATE_REQUEST' &&
      err.httpStatus === 409,
  );

  releaseFirst();
  const completed = await firstPromise;
  assert.equal(completed.overallStatus, 'completed');
  assert.equal(locks.size, 0);
});

test('12. Enforces monthly verification quota and global spending ceiling', async () => {
  const ledger = new SessionUsageLedger();
  const limits = { ...getActiveUsageLimits(), maxMonthlyVerifications: 1 };

  const okRes = await verifyQuestionsWithGemini(
    makeVerifyBody({ theoryQuestions: [] }),
    {
      usageLedger: ledger,
      limits,
      invoker: async () => ({
        text: JSON.stringify({
          results: [
            {
              questionId: 'obj-1',
              status: 'VERIFIED',
              summary: 'OK',
              warnings: [],
              evidencePageNumbers: [1],
              evidenceExcerpt:
                'Non-preemptive Shortest Job First (SJF) schedules the ready process with the smallest next CPU burst',
              objChecks: {
                answerSupportedBySource: true,
                explanationAgreesWithAnswer: true,
                singleDefensibleAnswer: true,
                multiplePotentiallyCorrect: false,
                introducesUnsupportedInfo: false,
              },
            },
          ],
        }),
      }),
    },
  );
  assert.equal(okRes.usage.remainingMonthlyVerifications, 0);

  await assert.rejects(
    () =>
      verifyQuestionsWithGemini(makeVerifyBody({ theoryQuestions: [] }), {
        usageLedger: ledger,
        limits,
        invoker: async () => ({ text: '{}' }),
      }),
    (err: unknown) => err instanceof GeminiServiceError && err.code === 'QUOTA_EXCEEDED',
  );

  const ledger2 = new SessionUsageLedger();
  const tinyPolicy = { ...getGlobalSpendingPolicy(), monthlyCeilingUsd: 0.0001 };
  await assert.rejects(
    () =>
      verifyQuestionsWithGemini(makeVerifyBody(), {
        usageLedger: ledger2,
        spendingPolicy: tinyPolicy,
        invoker: async () => ({ text: '{}' }),
      }),
    (err: unknown) =>
      err instanceof GeminiServiceError && err.code === 'SPENDING_CEILING_REACHED',
  );
});

test('Deterministic helper checks: isQuoteGroundedInPages & validateVerificationRequest', () => {
  const pageMap = new Map<number, string>([[1, makeExtractedPages()[0].text]]);
  assert.equal(
    isQuoteGroundedInPages(
      'Shortest Job First (SJF) schedules the ready process with the smallest next CPU burst',
      pageMap,
      [1],
    ),
    true,
  );
  assert.equal(
    isQuoteGroundedInPages(
      'Completely unrelated quantum mechanics wave equation text',
      pageMap,
      [1],
    ),
    false,
  );

  const invalidSingle = validateVerificationRequest(makeVerifyBody({ mode: 'single' }));
  assert.equal(invalidSingle.valid, false);

  const validSingle = validateVerificationRequest(
    makeVerifyBody({ mode: 'single', targetQuestionId: 'obj-1' }),
  );
  assert.equal(validSingle.valid, true);
});

test('13. Stops remaining verification batches on 429 RATE_LIMITED and preserves original answers', async () => {
  const ledger = new SessionUsageLedger();
  // 14 questions with MAX_ITEMS_PER_BATCH=4 forces 4 batches (4, 4, 4, 2)
  const manyObj = Array.from({ length: 14 }, (_, idx) => makeObjQuestion(`obj-${idx + 1}`));
  let batchCalls = 0;

  const res = await verifyQuestionsWithGemini(
    makeVerifyBody({
      objectiveQuestions: manyObj,
      theoryQuestions: [],
    }),
    {
      usageLedger: ledger,
      maxRetries: 0,
      invoker: async () => {
        batchCalls += 1;
        if (batchCalls === 1) {
          return {
            text: JSON.stringify({
              results: manyObj.slice(0, 4).map((q) => ({
                questionId: q.id,
                status: 'VERIFIED',
                summary: 'Confirmed on page 1.',
                warnings: [],
                evidencePageNumbers: [1],
                evidenceExcerpt:
                  'Non-preemptive Shortest Job First (SJF) schedules the ready process with the smallest next CPU burst',
                objChecks: {
                  answerSupportedBySource: true,
                  explanationAgreesWithAnswer: true,
                  singleDefensibleAnswer: true,
                  multiplePotentiallyCorrect: false,
                  introducesUnsupportedInfo: false,
                },
              })),
            }),
          };
        }
        const err = new Error('429 RESOURCE_EXHAUSTED') as Error & { status?: number };
        err.status = 429;
        throw err;
      },
    },
  );

  // Batch 1 succeeded, Batch 2 hit 429, Batches 3 & 4 must be skipped immediately
  assert.equal(batchCalls, 2);
  assert.equal(res.results.length, 14);
  assert.equal(res.results[3].verification.status, 'VERIFIED');
  assert.equal(res.results[4].verification.status, 'VERIFICATION_FAILED');
  assert.equal(res.results[13].verification.status, 'VERIFICATION_FAILED');
  assert.ok(res.results[13].verification.summary.includes('Original answer preserved'));
});

