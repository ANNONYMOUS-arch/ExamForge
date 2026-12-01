import assert from 'node:assert/strict';
import test from 'node:test';
import { getActiveUsageLimits, getGlobalSpendingPolicy } from '../config/usageLimits';
import {
  calculateVerificationMaxOutputTokens,
  SessionUsageLedger,
} from './costTracker';
import {
  buildVerificationResponseSchema,
  GeminiServiceError,
  verifyQuestionsWithGemini,
} from './geminiService';
import {
  checkTheoryMarkingConsistency,
  isQuoteGroundedInPages,
  validateAndNormalizeVerificationPayload,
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

function makeStructuredTheoryQuestion(
  id: string,
  override: Partial<TheoryQuestion> = {},
): TheoryQuestion {
  return makeTheoryQuestion(id, {
    questionType: 'structured',
    topic: 'Deadlock & Safe Sequences',
    marks: 15,
    prompt: 'Analyze deadlock prevention and safe-state verification using OS resource allocation.',
    modelAnswer:
      '(a) State the four Coffman conditions and explain total ordering. (b) Explain how the Banker algorithm checks for a safe execution sequence.',
    keyPoints: [
      'Part (a): Mutual Exclusion, Hold and Wait, No Preemption, Circular Wait; total ordering prevents Circular Wait.',
      'Part (b): Banker algorithm verifies at least one safe execution sequence before allocation.',
    ],
    markingGuide: [
      { criterion: 'Part (a): Four Coffman conditions and strict lock rank ordering', marks: 8 },
      { criterion: 'Part (b): Banker algorithm safe execution sequence test', marks: 7 },
    ],
    subsections: [
      {
        label: 'a',
        prompt: 'State the four Coffman conditions and explain how lock ordering prevents Circular Wait.',
        marks: 8,
        modelAnswer:
          'The four Coffman conditions are Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait. Strict total ordering on lock ranks prevents Circular Wait.',
        keyPoints: [
          'Lists all four Coffman conditions accurately.',
          'Explains strict total ordering on lock ranks.',
        ],
      },
      {
        label: 'b',
        prompt: 'Explain how the Banker algorithm evaluates allocation requests.',
        marks: 7,
        modelAnswer:
          'The Banker algorithm evaluates every allocation request by testing whether at least one safe execution sequence remains for all processes.',
        keyPoints: [
          'Tests every allocation request.',
          'Verifies at least one safe execution sequence remains.',
        ],
      },
    ],
    sourcePageNumbers: [2, 3],
    sourceExcerpt:
      'Coffman et al. established four necessary deadlock conditions; Banker algorithm tests safe execution sequence.',
    ...override,
  });
}

test('14. Schema requires complete theoryChecks/objChecks/subsectionResults and token budget increases only for structured questions', () => {
  const theorySchema = buildVerificationResponseSchema({
    batchHasObj: false,
    batchHasTheory: true,
    allTheoryStructured: false,
  });
  const theoryItemSchema = theorySchema.properties.results.items;
  assert.ok(theoryItemSchema.required.includes('theoryChecks'));
  assert.equal(theoryItemSchema.required.includes('objChecks'), false);
  assert.equal(theoryItemSchema.required.includes('subsectionResults'), false);

  const structuredSchema = buildVerificationResponseSchema({
    batchHasObj: false,
    batchHasTheory: true,
    allTheoryStructured: true,
  });
  assert.ok(structuredSchema.properties.results.items.required.includes('theoryChecks'));
  assert.ok(structuredSchema.properties.results.items.required.includes('subsectionResults'));

  const objSchema = buildVerificationResponseSchema({
    batchHasObj: true,
    batchHasTheory: false,
  });
  assert.ok(objSchema.properties.results.items.required.includes('objChecks'));
  assert.equal(objSchema.properties.results.items.required.includes('theoryChecks'), false);

  assert.deepEqual(theoryItemSchema.properties.theoryChecks.required, [
    'modelAnswerSupported',
    'markingPointsCorrespond',
    'coversImportantSourceInfo',
    'markingAllocationConsistent',
    'containsUnsupportedStatements',
  ]);
  assert.deepEqual(objSchema.properties.results.items.properties.objChecks.required, [
    'answerSupportedBySource',
    'explanationAgreesWithAnswer',
    'singleDefensibleAnswer',
    'multiplePotentiallyCorrect',
    'introducesUnsupportedInfo',
  ]);

  // Token budget stays identical for non-structured OBJ/short_answer and scales only for structured questions
  assert.equal(calculateVerificationMaxOutputTokens(4, 0, 0), 4 * 450 + 500);
  assert.equal(calculateVerificationMaxOutputTokens(0, 2, 0), 2 * 850 + 500);
  assert.equal(calculateVerificationMaxOutputTokens(0, 2, 2), 2 * 1200 + 500);
  assert.equal(calculateVerificationMaxOutputTokens(1, 2, 1), 1 * 450 + 1 * 850 + 1 * 1200 + 500);
});

test('15. Missing theoryChecks or omitted individual booleans produce incomplete diagnostics (NEEDS_REVIEW) without false unsupported warnings', () => {
  const pages = makeExtractedPages();
  const pageMap = new Map(pages.map((p) => [p.pageNumber, p.text]));
  const shortTheory = makeTheoryQuestion('th-short-missing-checks');
  const objQ = makeObjQuestion('obj-missing-check');

  // Case A: Completely missing theoryChecks object on a VERIFIED claim
  const missingChecksPayload = validateAndNormalizeVerificationPayload({
    rawText: JSON.stringify({
      results: [
        {
          questionId: 'th-short-missing-checks',
          status: 'VERIFIED',
          summary: 'Claimed verified without theoryChecks.',
          warnings: [],
          evidencePageNumbers: [2],
          evidenceExcerpt:
            'Coffman et al. established four necessary deadlock conditions: Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait.',
        },
      ],
    }),
    items: [
      {
        kind: 'theory',
        id: 'th-short-missing-checks',
        theory: shortTheory,
        citedPages: [2],
      },
    ],
    pageTextByNumber: pageMap,
    documentName: 'OS Notes.pdf',
    model: 'gemini-4-hydrogen',
  });

  const missingTheoryRec = missingChecksPayload.byQuestionId.get('th-short-missing-checks')!;
  assert.equal(missingTheoryRec.status, 'NEEDS_REVIEW');
  assert.equal(missingTheoryRec.diagnosticsComplete, false);
  assert.deepEqual(missingTheoryRec.missingDiagnosticFields, ['theoryChecks']);
  assert.equal(missingTheoryRec.theoryChecks?.modelAnswerSupported, null);
  assert.equal(missingTheoryRec.theoryChecks?.containsUnsupportedStatements, null);
  assert.equal(
    missingTheoryRec.warnings.some((w) => w.includes('statements not grounded')),
    false,
  );
  assert.ok(
    missingTheoryRec.warnings.some((w) => w.toLowerCase().includes('incomplete')),
  );

  // Case B: Individual omitted boolean fields in theoryChecks and objChecks
  const partialChecksPayload = validateAndNormalizeVerificationPayload({
    rawText: JSON.stringify({
      results: [
        {
          questionId: 'th-short-missing-checks',
          status: 'VERIFIED',
          summary: 'Partial theory checks.',
          warnings: [],
          evidencePageNumbers: [2],
          evidenceExcerpt:
            'Coffman et al. established four necessary deadlock conditions: Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait.',
          theoryChecks: {
            modelAnswerSupported: true,
            markingPointsCorrespond: true,
            // coversImportantSourceInfo omitted
            markingAllocationConsistent: true,
            // containsUnsupportedStatements omitted
          },
        },
        {
          questionId: 'obj-missing-check',
          status: 'VERIFIED',
          summary: 'Partial obj checks.',
          warnings: [],
          evidencePageNumbers: [1],
          evidenceExcerpt:
            'Non-preemptive Shortest Job First (SJF) schedules the ready process with the smallest next CPU burst',
          objChecks: {
            answerSupportedBySource: true,
            explanationAgreesWithAnswer: true,
            singleDefensibleAnswer: true,
            // multiplePotentiallyCorrect & introducesUnsupportedInfo omitted
          },
        },
      ],
    }),
    items: [
      {
        kind: 'theory',
        id: 'th-short-missing-checks',
        theory: shortTheory,
        citedPages: [2],
      },
      {
        kind: 'obj',
        id: 'obj-missing-check',
        obj: objQ,
        citedPages: [1],
      },
    ],
    pageTextByNumber: pageMap,
    documentName: 'OS Notes.pdf',
    model: 'gemini-4-hydrogen',
  });

  const partialTheory = partialChecksPayload.byQuestionId.get('th-short-missing-checks')!;
  assert.equal(partialTheory.status, 'NEEDS_REVIEW');
  assert.equal(partialTheory.diagnosticsComplete, false);
  assert.deepEqual(partialTheory.missingDiagnosticFields, [
    'coversImportantSourceInfo',
    'containsUnsupportedStatements',
  ]);
  assert.equal(partialTheory.theoryChecks?.coversImportantSourceInfo, null);
  assert.equal(partialTheory.theoryChecks?.containsUnsupportedStatements, null);
  assert.equal(
    partialTheory.warnings.some((w) => w.includes('statements not grounded')),
    false,
  );

  const partialObj = partialChecksPayload.byQuestionId.get('obj-missing-check')!;
  assert.equal(partialObj.status, 'NEEDS_REVIEW');
  assert.equal(partialObj.diagnosticsComplete, false);
  assert.deepEqual(partialObj.missingDiagnosticFields, [
    'multiplePotentiallyCorrect',
    'introducesUnsupportedInfo',
  ]);
  assert.equal(partialObj.objChecks?.multiplePotentiallyCorrect, null);
  assert.equal(partialObj.objChecks?.introducesUnsupportedInfo, null);
});

test('16. Structured question with two subsections backed by distinct physical pages verifies cleanly and preserves multi-page evidence (>320 chars)', async () => {
  const pages: ExtractedPdfPage[] = [
    ...makeExtractedPages().slice(0, 1),
    {
      pageNumber: 2,
      text: 'Coffman et al. established four necessary deadlock conditions: Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait. Strict total ordering on lock ranks prevents Circular Wait across concurrent threads acquiring multiple locks in ascending rank sequence.',
      characterCount: 256,
      wordCount: 38,
      hasExtractableText: true,
    },
    {
      pageNumber: 3,
      text: 'Banker algorithm evaluates every allocation request by testing whether at least one safe execution sequence remains for all processes by comparing available vectors with remaining need matrices prior to committing resources.',
      characterCount: 223,
      wordCount: 31,
      hasExtractableText: true,
    },
  ];
  const structuredQ = makeStructuredTheoryQuestion('th-structured-ok');
  const ledger = new SessionUsageLedger();

  const res = await verifyQuestionsWithGemini(
    makeVerifyBody({
      pages,
      objectiveQuestions: [],
      theoryQuestions: [structuredQ],
    }),
    {
      usageLedger: ledger,
      invoker: async () => ({
        text: JSON.stringify({
          results: [
            {
              questionId: 'th-structured-ok',
              status: 'VERIFIED',
              summary: 'Both subsections (a) and (b) are supported on pages 2 and 3.',
              warnings: [],
              evidencePageNumbers: [2, 3],
              evidenceExcerpt:
                'Coffman et al. established four necessary deadlock conditions: Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait.',
              theoryChecks: {
                modelAnswerSupported: true,
                markingPointsCorrespond: true,
                coversImportantSourceInfo: true,
                markingAllocationConsistent: true,
                containsUnsupportedStatements: false,
              },
              subsectionResults: [
                {
                  label: 'a',
                  modelAnswerSupported: true,
                  markingPointsCorrespond: true,
                  coversImportantSourceInfo: true,
                  markingAllocationConsistent: true,
                  containsUnsupportedStatements: false,
                  evidencePageNumbers: [2],
                  evidenceExcerpt:
                    'Coffman et al. established four necessary deadlock conditions: Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait. Strict total ordering on lock ranks prevents Circular Wait across concurrent threads acquiring multiple locks.',
                },
                {
                  label: 'b',
                  modelAnswerSupported: true,
                  markingPointsCorrespond: true,
                  coversImportantSourceInfo: true,
                  markingAllocationConsistent: true,
                  containsUnsupportedStatements: false,
                  evidencePageNumbers: [3],
                  evidenceExcerpt:
                    'Banker algorithm evaluates every allocation request by testing whether at least one safe execution sequence remains for all processes by comparing available vectors with remaining need matrices prior to committing resources.',
                },
              ],
            },
          ],
        }),
      }),
    },
  );

  const v = res.results[0].verification;
  assert.equal(v.status, 'VERIFIED');
  assert.equal(v.diagnosticsComplete, true);
  assert.deepEqual(v.warnings, []);
  assert.deepEqual(v.evidence.pageNumbers, [2, 3]);
  assert.equal(v.evidence.verifiedAgainstPages, true);
  assert.ok(v.evidence.excerpt.length > 320);
  assert.ok(v.evidence.excerpt.includes('Part (a):'));
  assert.ok(v.evidence.excerpt.includes('Part (b):'));
  assert.equal(v.evidence.subsectionEvidence?.length, 2);
  assert.deepEqual(v.evidence.subsectionEvidence?.[0].pageNumbers, [2]);
  assert.deepEqual(v.evidence.subsectionEvidence?.[1].pageNumbers, [3]);
  assert.equal(v.subsectionResults?.length, 2);
  assert.equal(v.subsectionResults?.[0].verifiedAgainstPages, true);
  assert.equal(v.subsectionResults?.[1].verifiedAgainstPages, true);
});

test('17. Deterministic structured theory checks catch subsection mark mismatches, duplicate/missing fields, and misaligned marking guides', () => {
  // Valid 2-part structured marking guide passes
  const valid = makeStructuredTheoryQuestion('th-valid-struct');
  assert.equal(checkTheoryMarkingConsistency(valid).consistent, true);

  // Mismatched Part (a) allocation (guide says 6 vs subsection (a) says 8, total still 15)
  const mismatchedPartMarks = makeStructuredTheoryQuestion('th-bad-part-guide', {
    markingGuide: [
      { criterion: 'Part (a): Four Coffman conditions', marks: 6 },
      { criterion: 'Part (b): Banker safe sequence', marks: 9 },
    ],
  });
  const partMismatchCheck = checkTheoryMarkingConsistency(mismatchedPartMarks);
  assert.equal(partMismatchCheck.consistent, false);
  assert.ok(partMismatchCheck.reason?.includes('(a)'));

  // Tagged guide omitting Part (b)
  const omittedPart = makeStructuredTheoryQuestion('th-omitted-part', {
    markingGuide: [
      { criterion: 'Part (a): Conditions listed', marks: 8 },
      { criterion: 'Part (a): Lock rank ordering explanation', marks: 7 },
    ],
  });
  const omittedPartCheck = checkTheoryMarkingConsistency(omittedPart);
  assert.equal(omittedPartCheck.consistent, false);
  assert.ok(omittedPartCheck.reason?.includes('(b)'));

  // Untagged criteria whose marks cannot partition into [8, 7]
  const nonPartitionable = makeStructuredTheoryQuestion('th-non-partitionable', {
    markingGuide: [
      { criterion: 'First analytical criterion', marks: 10 },
      { criterion: 'Second analytical criterion', marks: 5 },
    ],
  });
  assert.equal(checkTheoryMarkingConsistency(nonPartitionable).consistent, false);

  // Incorrect subsection mark sum ((8 + 5) = 13 != 15)
  const wrongSubSum = makeStructuredTheoryQuestion('th-wrong-sub-sum', {
    subsections: [
      {
        label: 'a',
        prompt: 'Explain Coffman conditions.',
        marks: 8,
        modelAnswer: 'Mutual exclusion, hold and wait, no preemption, circular wait.',
        keyPoints: ['Four conditions'],
      },
      {
        label: 'b',
        prompt: 'Explain Banker algorithm.',
        marks: 5,
        modelAnswer: 'Checks safe execution sequence for all processes.',
        keyPoints: ['Safe sequence'],
      },
    ],
  });
  const wrongSumCheck = checkTheoryMarkingConsistency(wrongSubSum);
  assert.equal(wrongSumCheck.consistent, false);
  assert.ok(wrongSumCheck.reason?.includes('13'));

  // Missing subsection keyPoints
  const missingKeyPoints = makeStructuredTheoryQuestion('th-missing-kp', {
    subsections: [
      {
        label: 'a',
        prompt: 'Explain Coffman conditions.',
        marks: 8,
        modelAnswer: 'Mutual exclusion, hold and wait, no preemption, circular wait.',
        keyPoints: [],
      },
      {
        label: 'b',
        prompt: 'Explain Banker algorithm.',
        marks: 7,
        modelAnswer: 'Checks safe execution sequence for all processes.',
        keyPoints: ['Safe sequence'],
      },
    ],
  });
  assert.equal(checkTheoryMarkingConsistency(missingKeyPoints).consistent, false);
});

test('18. Detects genuine unsupported statements at subsection level and downgrades structured question appropriately', () => {
  const pages = makeExtractedPages();
  const pageMap = new Map(pages.map((p) => [p.pageNumber, p.text]));
  const structuredQ = makeStructuredTheoryQuestion('th-sub-unsupported');

  const parsed = validateAndNormalizeVerificationPayload({
    rawText: JSON.stringify({
      results: [
        {
          questionId: 'th-sub-unsupported',
          status: 'VERIFIED',
          summary: 'Part (b) introduces unsupported timeout formula.',
          warnings: ['Part (b) includes ungrounded external assumptions.'],
          evidencePageNumbers: [2, 3],
          evidenceExcerpt:
            'Coffman et al. established four necessary deadlock conditions: Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait.',
          theoryChecks: {
            modelAnswerSupported: true,
            markingPointsCorrespond: true,
            coversImportantSourceInfo: true,
            markingAllocationConsistent: true,
            containsUnsupportedStatements: false,
          },
          subsectionResults: [
            {
              label: 'a',
              modelAnswerSupported: true,
              markingPointsCorrespond: true,
              coversImportantSourceInfo: true,
              markingAllocationConsistent: true,
              containsUnsupportedStatements: false,
              evidencePageNumbers: [2],
              evidenceExcerpt:
                'Coffman et al. established four necessary deadlock conditions: Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait.',
            },
            {
              label: 'b',
              modelAnswerSupported: true,
              markingPointsCorrespond: true,
              coversImportantSourceInfo: true,
              markingAllocationConsistent: true,
              containsUnsupportedStatements: true,
              evidencePageNumbers: [3],
              evidenceExcerpt:
                'Banker algorithm evaluates every allocation request by testing whether at least one safe execution sequence remains for all processes.',
            },
          ],
        },
      ],
    }),
    items: [
      {
        kind: 'theory',
        id: 'th-sub-unsupported',
        theory: structuredQ,
        citedPages: [2, 3],
      },
    ],
    pageTextByNumber: pageMap,
    documentName: 'OS Notes.pdf',
    model: 'gemini-4-hydrogen',
  });

  const v = parsed.byQuestionId.get('th-sub-unsupported')!;
  assert.equal(v.status, 'NEEDS_REVIEW');
  assert.equal(v.theoryChecks?.containsUnsupportedStatements, true);
  assert.equal(v.subsectionResults?.[1].containsUnsupportedStatements, true);
  assert.ok(v.warnings.some((w) => w.includes('Part (b) model answer contains statements not grounded')));
});

test('19. Missing source evidence for short_answer or one structured subsection produces explicit NEEDS_REVIEW rather than VERIFIED', () => {
  const pages = makeExtractedPages();
  const pageMap = new Map(pages.map((p) => [p.pageNumber, p.text]));
  const shortQ = makeTheoryQuestion('th-short-no-evidence');
  const structuredQ = makeStructuredTheoryQuestion('th-struct-partial-evidence');

  const parsed = validateAndNormalizeVerificationPayload({
    rawText: JSON.stringify({
      results: [
        {
          questionId: 'th-short-no-evidence',
          status: 'VERIFIED',
          summary: '',
          warnings: [],
          evidencePageNumbers: [2],
          evidenceExcerpt: 'Unrelated fabricated text not found anywhere on page two.',
          theoryChecks: {
            modelAnswerSupported: true,
            markingPointsCorrespond: true,
            coversImportantSourceInfo: true,
            markingAllocationConsistent: true,
            containsUnsupportedStatements: false,
          },
        },
        {
          questionId: 'th-struct-partial-evidence',
          status: 'VERIFIED',
          summary: '',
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
          subsectionResults: [
            {
              label: 'a',
              modelAnswerSupported: true,
              markingPointsCorrespond: true,
              coversImportantSourceInfo: true,
              markingAllocationConsistent: true,
              containsUnsupportedStatements: false,
              evidencePageNumbers: [2],
              evidenceExcerpt:
                'Coffman et al. established four necessary deadlock conditions: Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait.',
            },
            {
              label: 'b',
              modelAnswerSupported: true,
              markingPointsCorrespond: true,
              coversImportantSourceInfo: true,
              markingAllocationConsistent: true,
              containsUnsupportedStatements: false,
              evidencePageNumbers: [],
              evidenceExcerpt: '',
            },
          ],
        },
      ],
    }),
    items: [
      { kind: 'theory', id: 'th-short-no-evidence', theory: shortQ, citedPages: [2] },
      { kind: 'theory', id: 'th-struct-partial-evidence', theory: structuredQ, citedPages: [2, 3] },
    ],
    pageTextByNumber: pageMap,
    documentName: 'OS Notes.pdf',
    model: 'gemini-4-hydrogen',
  });

  const vShort = parsed.byQuestionId.get('th-short-no-evidence')!;
  assert.equal(vShort.status, 'NEEDS_REVIEW');
  assert.equal(vShort.evidence.verifiedAgainstPages, false);

  const vStruct = parsed.byQuestionId.get('th-struct-partial-evidence')!;
  assert.equal(vStruct.status, 'NEEDS_REVIEW');
  assert.equal(vStruct.evidence.verifiedAgainstPages, false);
  assert.equal(vStruct.evidence.subsectionEvidence?.[0].verifiedAgainstPages, true);
  assert.equal(vStruct.evidence.subsectionEvidence?.[1].verifiedAgainstPages, false);
  assert.ok(vStruct.warnings.some((w) => w.includes('Subsection (b) lacks a valid extracted source page')));
});

test('20. Regression: Short Answer and OBJ verification with complete checks continue to preserve exact existing behavior', async () => {
  const ledger = new SessionUsageLedger();
  const objUnsupported = makeObjQuestion('obj-reg-unsupported', { correctAnswer: 'D' });
  const shortSupported = makeTheoryQuestion('th-reg-short');

  const res = await verifyQuestionsWithGemini(
    makeVerifyBody({
      objectiveQuestions: [objUnsupported],
      theoryQuestions: [shortSupported],
    }),
    {
      usageLedger: ledger,
      invoker: async () => ({
        text: JSON.stringify({
          results: [
            {
              questionId: 'obj-reg-unsupported',
              status: 'VERIFIED', // Must downgrade deterministically to UNSUPPORTED because answerSupportedBySource=false
              summary: 'Option D is not supported; page 1 identifies Option B.',
              warnings: ['Option D conflicts with page 1.'],
              evidencePageNumbers: [1],
              evidenceExcerpt:
                'Non-preemptive Shortest Job First (SJF) schedules the ready process with the smallest next CPU burst, provably minimizing average waiting time across processes.',
              objChecks: {
                answerSupportedBySource: false,
                explanationAgreesWithAnswer: true,
                singleDefensibleAnswer: true,
                multiplePotentiallyCorrect: false,
                introducesUnsupportedInfo: false,
              },
              proposedCorrection: {
                correctAnswer: 'B',
                rationale: 'Page 1 specifies SJF (Option B).',
              },
            },
            {
              questionId: 'th-reg-short',
              status: 'VERIFIED',
              summary: 'Short answer fully aligns with page 2.',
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
      }),
    },
  );

  const objRes = res.results[0].verification;
  assert.equal(objRes.status, 'UNSUPPORTED');
  assert.equal(objRes.diagnosticsComplete, true);
  assert.equal(objRes.proposedObjCorrection?.correctAnswer, 'B');

  const shortRes = res.results[1].verification;
  assert.equal(shortRes.status, 'VERIFIED');
  assert.equal(shortRes.diagnosticsComplete, true);
  assert.equal(shortRes.subsectionResults, undefined);
  assert.equal(shortRes.evidence.verifiedAgainstPages, true);
  assert.deepEqual(shortRes.evidence.pageNumbers, [2]);
});


