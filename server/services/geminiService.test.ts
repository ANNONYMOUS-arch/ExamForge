import assert from 'node:assert/strict';
import test from 'node:test';
import { getActiveUsageLimits, getGlobalSpendingPolicy } from '../config/usageLimits';
import { SessionUsageLedger } from './costTracker';
import {
  deduplicateObjectiveQuestions,
  planGenerationChunks,
  validateAndNormalizeModelPayload,
  validateObjGenerationRequest,
} from './examValidation';
import {
  createGeminiClient,
  DEFAULT_EXAM_GENERATION_MODEL,
  GeminiServiceError,
  generateObjQuestionsWithGemini,
  getConfiguredGeminiModel,
  resolveServerGeminiModel,
} from './geminiService';
import { SlidingWindowRateLimiter } from './rateLimiter';

function makeValidPages(count: number, charsPerPage = 400) {
  return Array.from({ length: count }, (_, idx) => {
    const pageNumber = idx + 1;
    const baseText = `Page ${pageNumber} lecture material on process scheduling, CPU burst estimation, and deadlock avoidance via Banker algorithm. `;
    return {
      pageNumber,
      text: baseText.repeat(Math.max(1, Math.ceil(charsPerPage / baseText.length))).slice(0, charsPerPage),
      characterCount: charsPerPage,
      wordCount: 55,
      hasExtractableText: true,
    };
  });
}

function makeBasePayload(overrides: Record<string, unknown> = {}) {
  return {
    userId: 'student-test-1',
    documentId: 'doc-1',
    documentTitle: 'Operating Systems Lecture Notes',
    courseCode: 'CSC 301',
    courseName: 'Operating Systems',
    pages: makeValidPages(3),
    config: {
      questionCount: 5,
      difficulty: 'Mixed',
      questionStyle: 'Understanding',
      includeExplanations: true,
      includeSourcePageReferences: true,
    },
    ...overrides,
  };
}

const DISTINCT_PROMPTS: Record<number, string> = {
  1: 'Which CPU scheduling metric measures the interval from submission to completion?',
  2: 'Why does Shortest Job First minimize average waiting time across non-preemptive jobs?',
  3: 'What happens to Round Robin scheduling when the time quantum exceeds all burst times?',
  4: 'How does Banker Algorithm test whether granting a resource request preserves safety?',
  5: 'Which Coffman condition is invalidated by imposing a strict total ordering on locks?',
  6: 'Why can priority scheduling cause indefinite starvation without an aging mechanism?',
};

function makeMockQuestion(idx: number, pageNumber: number, override: Record<string, unknown> = {}) {
  const prompt =
    DISTINCT_PROMPTS[idx] ??
    `Concept ${idx}: Explain the scheduling or synchronization rule stated on page ${pageNumber}.`;
  return {
    prompt,
    options: [
      { key: 'A', text: `Safe sequence verification strategy ${idx}` },
      { key: 'B', text: `Unbounded preemption bypass ${idx}` },
      { key: 'C', text: `Static register swapping ${idx}` },
      { key: 'D', text: `Disabled interrupt polling ${idx}` },
    ],
    correctAnswer: 'A',
    explanation: `Page ${pageNumber} explains that verifying at least one safe execution sequence keeps the system out of unsafe deadlock states.`,
    topic: idx % 2 === 0 ? 'Deadlock Avoidance' : 'Process Scheduling',
    difficulty: 'Medium',
    sourcePageNumber: pageNumber,
    sourceExcerpt: `Page ${pageNumber} lecture material on process scheduling and deadlock avoidance.`,
    ...override,
  };
}

test('getConfiguredGeminiModel defaults to gemini-4-hydrogen and honors EXAMFORGE_GEMINI_MODEL', () => {
  const prev = process.env.EXAMFORGE_GEMINI_MODEL;
  try {
    delete process.env.EXAMFORGE_GEMINI_MODEL;
    assert.equal(getConfiguredGeminiModel(), DEFAULT_EXAM_GENERATION_MODEL);

    process.env.EXAMFORGE_GEMINI_MODEL = 'gemini-4-hydrogen-custom';
    assert.equal(getConfiguredGeminiModel(), 'gemini-4-hydrogen-custom');
  } finally {
    if (prev === undefined) delete process.env.EXAMFORGE_GEMINI_MODEL;
    else process.env.EXAMFORGE_GEMINI_MODEL = prev;
  }
});

test('resolveServerGeminiModel uses configured default when omitted, allows explicit free-tier models, and rejects unlisted models without silent switching', () => {
  const prev = process.env.EXAMFORGE_GEMINI_MODEL;
  try {
    process.env.EXAMFORGE_GEMINI_MODEL = 'gemini-3.8-flash';
    assert.equal(resolveServerGeminiModel(undefined), 'gemini-3.8-flash');
    assert.equal(resolveServerGeminiModel('   '), 'gemini-3.8-flash');
    assert.equal(resolveServerGeminiModel('gemini-4-hydrogen'), 'gemini-4-hydrogen');
    assert.equal(resolveServerGeminiModel('gemini-3.1-flash-lite'), 'gemini-3.1-flash-lite');

    assert.throws(
      () => resolveServerGeminiModel('gemini-4-neon'),
      (err: unknown) => err instanceof GeminiServiceError && err.code === 'VALIDATION_ERROR' && err.httpStatus === 400,
    );
    assert.throws(
      () => resolveServerGeminiModel(12345),
      (err: unknown) => err instanceof GeminiServiceError && err.code === 'VALIDATION_ERROR' && err.httpStatus === 400,
    );
  } finally {
    if (prev === undefined) delete process.env.EXAMFORGE_GEMINI_MODEL;
    else process.env.EXAMFORGE_GEMINI_MODEL = prev;
  }
});

test('createGeminiClient rejects missing or placeholder GEMINI_API_KEY', () => {
  const prev = process.env.GEMINI_API_KEY;
  try {
    process.env.GEMINI_API_KEY = '';
    assert.throws(
      () => createGeminiClient(),
      (err: unknown) => err instanceof GeminiServiceError && err.code === 'MISSING_API_KEY',
    );

    process.env.GEMINI_API_KEY = 'MY_GEMINI_API_KEY';
    assert.throws(
      () => createGeminiClient(),
      (err: unknown) => err instanceof GeminiServiceError && err.code === 'MISSING_API_KEY',
    );
  } finally {
    if (prev === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prev;
  }
});

test('validateObjGenerationRequest enforces valid question counts (5, 10, 15, 20) and rejects >20 or empty docs', () => {
  const limits = getActiveUsageLimits();

  for (const validCount of [5, 10, 15, 20]) {
    const ok = validateObjGenerationRequest(
      makeBasePayload({
        config: {
          questionCount: validCount,
          difficulty: 'Easy',
          questionStyle: 'Recall',
          includeExplanations: true,
          includeSourcePageReferences: true,
        },
      }),
      limits,
    );
    assert.equal(ok.valid, true, `Count ${validCount} should be valid`);
  }

  const tooMany = validateObjGenerationRequest(
    makeBasePayload({
      config: {
        questionCount: 25,
        difficulty: 'Easy',
        questionStyle: 'Recall',
        includeExplanations: true,
        includeSourcePageReferences: true,
      },
    }),
    limits,
  );
  assert.equal(tooMany.valid, false);

  const oddCount = validateObjGenerationRequest(
    makeBasePayload({
      config: {
        questionCount: 7,
        difficulty: 'Easy',
        questionStyle: 'Recall',
        includeExplanations: true,
        includeSourcePageReferences: true,
      },
    }),
    limits,
  );
  assert.equal(oddCount.valid, false);

  const emptyPages = validateObjGenerationRequest(makeBasePayload({ pages: [] }), limits);
  assert.equal(emptyPages.valid, false);

  const scannedOnly = validateObjGenerationRequest(
    makeBasePayload({
      pages: [{ pageNumber: 1, text: '   ', characterCount: 0, wordCount: 0, hasExtractableText: false }],
    }),
    limits,
  );
  assert.equal(scannedOnly.valid, false);
});

test('validateAndNormalizeModelPayload rejects malformed JSON, invalid options, wrong answer keys, missing explanations, and invented page numbers', () => {
  const pageTextByNumber = new Map<number, string>([
    [1, 'Page 1 content about Banker algorithm and safe sequences.'],
    [2, 'Page 2 content about Round Robin time quantum trade-offs.'],
  ]);

  assert.throws(() =>
    validateAndNormalizeModelPayload({
      rawText: '{ not valid json',
      chunkPageNumbers: [1, 2],
      pageTextByNumber,
      documentId: 'doc-1',
      documentTitle: 'OS Notes',
      idPrefix: 't1',
    }),
  );

  const payloadWithBadItems = JSON.stringify({
    topics: ['Deadlock Avoidance'],
    questions: [
      // 1. Valid item
      makeMockQuestion(1, 1),
      // 2. Duplicate option text
      makeMockQuestion(2, 1, {
        options: [
          { key: 'A', text: 'Same option text' },
          { key: 'B', text: 'same option text' },
          { key: 'C', text: 'Third option' },
          { key: 'D', text: 'Fourth option' },
        ],
      }),
      // 3. Only 3 options
      makeMockQuestion(3, 1, {
        options: [
          { key: 'A', text: 'One' },
          { key: 'B', text: 'Two' },
          { key: 'C', text: 'Three' },
        ],
      }),
      // 4. Invalid correctAnswer key
      makeMockQuestion(4, 2, { correctAnswer: 'E' }),
      // 5. Missing explanation
      makeMockQuestion(5, 2, { explanation: 'Too short' }),
      // 6. Invented page number outside chunk
      makeMockQuestion(6, 99),
    ],
  });

  const validated = validateAndNormalizeModelPayload({
    rawText: payloadWithBadItems,
    chunkPageNumbers: [1, 2],
    pageTextByNumber,
    documentId: 'doc-1',
    documentTitle: 'OS Notes',
    idPrefix: 't2',
  });

  assert.equal(validated.accepted.length, 1);
  assert.equal(validated.rejectedCount, 5);
  assert.equal(validated.accepted[0].sourcePageNumber, 1);
  assert.equal(validated.accepted[0].sourceDocumentId, 'doc-1');
});

test('deduplicateObjectiveQuestions removes exact and near-duplicate questions across chunks', () => {
  const q1 = {
    id: 'q1',
    prompt: 'Which scheduling algorithm minimizes average waiting time for non-preemptive CPU bursts?',
    options: [
      { key: 'A' as const, text: 'SJF' },
      { key: 'B' as const, text: 'FCFS' },
      { key: 'C' as const, text: 'RR' },
      { key: 'D' as const, text: 'LIFO' },
    ],
    correctAnswer: 'A' as const,
    explanation: 'SJF minimizes average waiting time across known bursts.',
    topic: 'Scheduling',
    difficulty: 'Medium' as const,
    sourceDocumentId: 'doc-1',
    sourceDocumentName: 'OS Notes',
    sourcePageNumber: 1,
  };
  const q2NearDup = {
    ...q1,
    id: 'q2',
    prompt: 'Which scheduling algorithm minimizes average waiting time across non-preemptive CPU bursts?',
  };
  const q3Distinct = {
    ...q1,
    id: 'q3',
    prompt: 'What condition does imposing a total ordering on locks eliminate in deadlock prevention?',
  };

  const result = deduplicateObjectiveQuestions([q1, q2NearDup, q3Distinct]);
  assert.equal(result.unique.length, 2);
  assert.equal(result.removedCount, 1);
});

test('generateObjQuestionsWithGemini processes multi-chunk documents, avoids duplicate text/questions, and tracks processed sections', async () => {
  const ledger = new SessionUsageLedger();
  const pages = makeValidPages(6, 900);
  const sectionPlan = [
    { chunkIndex: 0, startPage: 1, endPage: 2, pageNumbers: [1, 2], characterCount: 1800 },
    { chunkIndex: 1, startPage: 3, endPage: 4, pageNumbers: [3, 4], characterCount: 1800 },
    { chunkIndex: 2, startPage: 5, endPage: 6, pageNumbers: [5, 6], characterCount: 1800 },
  ];

  let callCount = 0;
  const seenPromptsByCall: string[] = [];

  const result = await generateObjQuestionsWithGemini(
    makeBasePayload({
      pages,
      sectionPlan,
      config: {
        questionCount: 5,
        difficulty: 'Medium',
        questionStyle: 'Application',
        includeExplanations: true,
        includeSourcePageReferences: true,
      },
    }),
    {
      usageLedger: ledger,
      maxChunkChars: 2000,
      invoker: async ({ contents }) => {
        callCount += 1;
        seenPromptsByCall.push(contents);

        if (callCount === 1) {
          return {
            text: JSON.stringify({
              topics: ['CPU Scheduling'],
              questions: [makeMockQuestion(1, 1), makeMockQuestion(2, 2)],
            }),
            inputTokens: 450,
            outputTokens: 320,
          };
        }
        if (callCount === 2) {
          return {
            text: JSON.stringify({
              topics: ['Deadlock Conditions'],
              questions: [
                makeMockQuestion(3, 3),
                // Duplicate of Q1 to verify cross-chunk deduplication
                makeMockQuestion(1, 3),
              ],
            }),
            inputTokens: 430,
            outputTokens: 290,
          };
        }
        return {
          text: JSON.stringify({
            topics: ['Deadlock Avoidance'],
            questions: [makeMockQuestion(4, 5), makeMockQuestion(5, 6)],
          }),
          inputTokens: 420,
          outputTokens: 300,
        };
      },
    },
  );

  assert.equal(callCount, 3);
  assert.equal(result.metadata.chunksPlanned, 3);
  assert.equal(result.metadata.chunksProcessed, 3);
  assert.equal(result.metadata.sectionsProcessed.length, 3);
  assert.equal(result.metadata.deduplicatedCount, 1);
  assert.equal(result.questionSet.objCount, 5);
  assert.equal(result.questionSet.theoryCount, 0);
  assert.equal(result.questionSet.persistenceStatus, 'session_only');
  assert.ok(seenPromptsByCall[1].includes('ALREADY COVERED QUESTIONS'));
  assert.equal(result.metadata.inputTokens, 1300);
  assert.equal(result.metadata.outputTokens, 910);
  assert.equal(result.usage.sessionGenerationsUsed, 1);
});

test('planGenerationChunks covers all sectionPlan pages and trailing pages without dropping content', () => {
  const pages = makeValidPages(5, 500);
  const chunks = planGenerationChunks(
    pages,
    [{ chunkIndex: 0, startPage: 1, endPage: 2, pageNumbers: [1, 2], characterCount: 1000 }],
    1200,
  );
  const covered = chunks.flatMap((c) => c.pageNumbers);
  assert.deepEqual(covered, [1, 2, 3, 4, 5]);
});

test('generateObjQuestionsWithGemini handles upstream API failures and timeouts cleanly', async () => {
  const ledger = new SessionUsageLedger();

  await assert.rejects(
    () =>
      generateObjQuestionsWithGemini(makeBasePayload(), {
        usageLedger: ledger,
        invoker: async () => {
          throw new Error('429 RESOURCE_EXHAUSTED: rate limit exceeded');
        },
      }),
    (err: unknown) => err instanceof GeminiServiceError && err.code === 'RATE_LIMITED',
  );

  await assert.rejects(
    () =>
      generateObjQuestionsWithGemini(makeBasePayload(), {
        usageLedger: ledger,
        timeoutMs: 30,
        invoker: () => new Promise((resolve) => setTimeout(() => resolve({ text: '{}' }), 200)),
      }),
    (err: unknown) => err instanceof GeminiServiceError && err.code === 'TIMEOUT',
  );

  await assert.rejects(
    () =>
      generateObjQuestionsWithGemini(makeBasePayload(), {
        usageLedger: ledger,
        maxRetries: 0,
        invoker: async () => {
          const err = new Error('models/gemini-missing is not found for API version v1beta') as Error & {
            status?: number;
          };
          err.status = 404;
          throw err;
        },
      }),
    (err: unknown) =>
      err instanceof GeminiServiceError && err.code === 'API_ERROR' && err.httpStatus === 404,
  );
});

test('enforces global spending ceiling, monthly student generation limit, and sliding-window rate limits', async () => {
  const ledger = new SessionUsageLedger();
  const basePolicy = getGlobalSpendingPolicy();
  const tinyPolicy = { ...basePolicy, monthlyCeilingUsd: 0.0001 };

  await assert.rejects(
    () =>
      generateObjQuestionsWithGemini(makeBasePayload(), {
        usageLedger: ledger,
        spendingPolicy: tinyPolicy,
        invoker: async () => ({ text: '{}' }),
      }),
    (err: unknown) =>
      err instanceof GeminiServiceError && err.code === 'SPENDING_CEILING_REACHED',
  );

  const limits = { ...getActiveUsageLimits(), maxMonthlyGenerations: 1 };
  await generateObjQuestionsWithGemini(makeBasePayload(), {
    usageLedger: ledger,
    limits,
    invoker: async () => ({
      text: JSON.stringify({
        topics: ['Scheduling'],
        questions: [
          makeMockQuestion(1, 1),
          makeMockQuestion(2, 1),
          makeMockQuestion(3, 2),
          makeMockQuestion(4, 2),
          makeMockQuestion(5, 3),
        ],
      }),
    }),
  });

  await assert.rejects(
    () =>
      generateObjQuestionsWithGemini(makeBasePayload(), {
        usageLedger: ledger,
        limits,
        invoker: async () => ({ text: '{}' }),
      }),
    (err: unknown) => err instanceof GeminiServiceError && err.code === 'QUOTA_EXCEEDED',
  );

  const limiter = new SlidingWindowRateLimiter(2, 60_000);
  assert.equal(limiter.check('ip:user', 1000).allowed, true);
  assert.equal(limiter.check('ip:user', 2000).allowed, true);
  assert.equal(limiter.check('ip:user', 3000).allowed, false);
});

test('generateObjQuestionsWithGemini enforces overallTimeoutMs deadline and rolls back monthly quota', async () => {
  const ledger = new SessionUsageLedger();
  const payload = makeBasePayload();

  await assert.rejects(
    () =>
      generateObjQuestionsWithGemini(payload, {
        usageLedger: ledger,
        overallTimeoutMs: 60,
        timeoutMs: 2_000,
        maxRetries: 0,
        invoker: ({ signal }) =>
          new Promise((_resolve, reject) => {
            const onAbort = () => reject(new Error('Aborted by OBJ overall deadline'));
            if (signal?.aborted) {
              onAbort();
              return;
            }
            signal?.addEventListener('abort', onAbort, { once: true });
          }),
      }),
    (err: unknown) =>
      err instanceof GeminiServiceError && err.code === 'TIMEOUT' && err.httpStatus === 504,
  );

  assert.equal(ledger.getUserGenerationCount(payload.userId), 0);
});

