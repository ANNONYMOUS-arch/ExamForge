import assert from 'node:assert/strict';
import test from 'node:test';
import { getActiveUsageLimits, getGlobalSpendingPolicy } from '../config/usageLimits';
import { SessionUsageLedger } from './costTracker';
import {
  GeminiServiceError,
  generateTheoryQuestionsWithGemini,
} from './geminiService';
import {
  deduplicateTheoryQuestions,
  validateAndNormalizeTheoryPayload,
  validateTheoryGenerationRequest,
} from './theoryValidation';

function makeValidPages(count: number, charsPerPage = 650) {
  return Array.from({ length: count }, (_, idx) => {
    const pageNumber = idx + 1;
    const baseText = `Page ${pageNumber} lecture material on CPU scheduling, Shortest Job First optimality, Round Robin time quantum trade-offs, and Coffman deadlock conditions with Banker's safe-sequence algorithm. `;
    return {
      pageNumber,
      text: baseText
        .repeat(Math.max(1, Math.ceil(charsPerPage / baseText.length)))
        .slice(0, charsPerPage),
      characterCount: charsPerPage,
      wordCount: 95,
      hasExtractableText: true,
    };
  });
}

function makeTheoryRequestPayload(overrides: Record<string, unknown> = {}) {
  return {
    userId: 'student-theory-1',
    documentId: 'doc-csc301-live',
    documentTitle: 'Operating Systems Lecture Notes',
    courseCode: 'CSC 301',
    courseName: 'Operating Systems',
    pages: makeValidPages(4),
    config: {
      format: 'short_answer',
      questionCount: 3,
      difficulty: 'Medium',
    },
    ...overrides,
  };
}

function makeShortAnswerItem(idx: number, pages: number[], override: Record<string, unknown> = {}) {
  return {
    questionType: 'short_answer',
    prompt: `Short Answer ${idx}: Explain how Shortest Job First scheduling minimizes average waiting time in non-preemptive systems.`,
    difficulty: 'Medium',
    topic: 'CPU Scheduling',
    marks: 10,
    modelAnswer:
      'Shortest Job First schedules ready jobs in increasing order of next CPU burst length, reducing waiting time across all subsequent shorter jobs.',
    keyPoints: [
      'Executes shortest ready CPU burst next.',
      'Provably minimizes average waiting time under non-preemptive scheduling.',
    ],
    markingGuide: [
      { criterion: 'Definition of SJF burst-selection rule', marks: 4 },
      { criterion: 'Waiting-time minimization rationale', marks: 6 },
    ],
    sourcePageNumbers: pages,
    sourceExcerpt: 'Shortest Job First optimality minimizes average waiting time across CPU bursts.',
    supportStatus: 'fully_supported',
    ...override,
  };
}

function makeStructuredItem(idx: number, pages: number[], override: Record<string, unknown> = {}) {
  return {
    questionType: 'structured',
    prompt: `Structured Question ${idx}: Analyze deadlock conditions and avoidance strategies described in the module.`,
    difficulty: 'Hard',
    topic: 'Deadlock Handling',
    marks: 15,
    modelAnswer:
      'Deadlock arises when four Coffman conditions hold simultaneously; Banker algorithm prevents unsafe allocations by testing safe execution sequences.',
    keyPoints: [
      'Identifies the four Coffman conditions.',
      'Explains total ordering to break Circular Wait.',
      'Demonstrates safe-sequence verification in Banker algorithm.',
    ],
    markingGuide: [
      { criterion: 'Part (a): Coffman conditions analysis', marks: 5 },
      { criterion: 'Part (b): Circular Wait elimination', marks: 5 },
      { criterion: 'Part (c): Banker algorithm safety test', marks: 5 },
    ],
    subsections: [
      {
        label: 'a',
        prompt: 'State the four Coffman conditions required for deadlock.',
        marks: 5,
        modelAnswer:
          'The four Coffman conditions are Mutual Exclusion, Hold and Wait, No Preemption, and Circular Wait, all of which must hold simultaneously.',
        keyPoints: ['Mutual Exclusion, Hold and Wait, No Preemption, Circular Wait'],
      },
      {
        label: 'b',
        prompt: 'Show how strict resource ordering breaks Circular Wait.',
        marks: 5,
        modelAnswer:
          'Assigning unique integer ranks and enforcing strictly increasing acquisition order prevents cyclic wait dependencies among processes.',
        keyPoints: ['Unique resource ranks and strictly increasing request order'],
      },
      {
        label: 'c',
        prompt: 'Explain how Banker algorithm verifies a safe state.',
        marks: 5,
        modelAnswer:
          'Banker algorithm simulates granting a request and checks whether every process can still complete using available and reclaimed resources.',
        keyPoints: ['Simulates allocation and searches for a complete safe execution sequence'],
      },
    ],
    sourcePageNumbers: pages,
    sourceExcerpt: 'Coffman deadlock conditions and Banker safe-sequence algorithm.',
    supportStatus: 'fully_supported',
    ...override,
  };
}

function makeEssayItem(idx: number, pages: number[], override: Record<string, unknown> = {}) {
  return {
    questionType: 'essay',
    prompt: `Essay ${idx}: Critically evaluate Round Robin time quantum selection and its trade-offs against FCFS and interactive responsiveness.`,
    difficulty: 'Hard',
    topic: 'Round Robin Scheduling',
    marks: 20,
    modelAnswer:
      '## Interactive Responsiveness\nA smaller time quantum ensures ready processes receive CPU turns rapidly, improving interactive response time.\n\n## Context-Switch Overhead\nIf the quantum becomes too small relative to context-switch latency, CPU throughput drops as overhead dominates useful execution.\n\n## Degradation to FCFS\nWhen the quantum exceeds typical burst lengths, Round Robin degenerates into First-Come, First-Served ordering.',
    keyPoints: [
      'Small quantum improves interactive response time.',
      'Excessively small quantum raises context-switch overhead.',
      'Overly large quantum causes FCFS-like behavior.',
      'Practical quantum balances turnaround and responsiveness.',
    ],
    markingGuide: [
      { criterion: 'Interactive response time analysis', marks: 6 },
      { criterion: 'Context-switch overhead trade-off', marks: 7 },
      { criterion: 'Degradation to FCFS & conclusion', marks: 7 },
    ],
    sourcePageNumbers: pages,
    sourceExcerpt: 'Round Robin time quantum trade-offs between response time and context-switch overhead.',
    supportStatus: 'fully_supported',
    ...override,
  };
}

test('generates valid short-answer theory questions grounded in extracted pages', async () => {
  const ledger = new SessionUsageLedger();
  const result = await generateTheoryQuestionsWithGemini(
    makeTheoryRequestPayload({
      config: { format: 'short_answer', questionCount: 1, difficulty: 'Medium', marksPerQuestion: 10 },
    }),
    {
      usageLedger: ledger,
      invoker: async () => ({
        text: JSON.stringify({
          topics: ['CPU Scheduling'],
          questions: [makeShortAnswerItem(1, [1])],
        }),
        inputTokens: 500,
        outputTokens: 350,
      }),
    },
  );

  assert.equal(result.questionSet.theoryCount, 1);
  assert.equal(result.questionSet.objCount, 0);
  assert.equal(result.questionSet.persistenceStatus, 'session_only');
  assert.equal(result.questionSet.theoryQuestions[0].questionType, 'short_answer');
  assert.equal(result.questionSet.theoryQuestions[0].marks, 10);
  assert.deepEqual(result.questionSet.theoryQuestions[0].sourcePageNumbers, [1]);
});

test('generates valid structured theory questions with (a), (b), (c) subsections and matching mark sums', async () => {
  const ledger = new SessionUsageLedger();
  const result = await generateTheoryQuestionsWithGemini(
    makeTheoryRequestPayload({
      config: { format: 'structured', questionCount: 1, difficulty: 'Hard', marksPerQuestion: 15 },
    }),
    {
      usageLedger: ledger,
      invoker: async () => ({
        text: JSON.stringify({
          topics: ['Deadlock Handling'],
          questions: [makeStructuredItem(1, [2, 3])],
        }),
      }),
    },
  );

  const q = result.questionSet.theoryQuestions[0];
  assert.equal(q.questionType, 'structured');
  assert.equal(q.marks, 15);
  assert.equal(q.subsections?.length, 3);
  assert.deepEqual(
    q.subsections?.map((s) => s.label),
    ['a', 'b', 'c'],
  );
  assert.equal(
    q.subsections?.reduce((sum, s) => sum + s.marks, 0),
    q.marks,
  );
});

test('generates valid essay questions with headings, key points, and suggested marking guide', async () => {
  const ledger = new SessionUsageLedger();
  const result = await generateTheoryQuestionsWithGemini(
    makeTheoryRequestPayload({
      config: { format: 'essay', questionCount: 1, difficulty: 'Hard', marksPerQuestion: 20 },
    }),
    {
      usageLedger: ledger,
      invoker: async () => ({
        text: JSON.stringify({
          topics: ['Round Robin Scheduling'],
          questions: [makeEssayItem(1, [1, 4])],
        }),
      }),
    },
  );

  const q = result.questionSet.theoryQuestions[0];
  assert.equal(q.questionType, 'essay');
  assert.ok(q.modelAnswer.includes('## '));
  assert.equal(q.markingGuide.reduce((sum, item) => sum + item.marks, 0), 20);
});

test('generates mixed theory question sets containing short_answer, structured, and essay items', async () => {
  const ledger = new SessionUsageLedger();
  const result = await generateTheoryQuestionsWithGemini(
    makeTheoryRequestPayload({
      config: { format: 'mixed', questionCount: 3, difficulty: 'Mixed' },
    }),
    {
      usageLedger: ledger,
      invoker: async () => ({
        text: JSON.stringify({
          topics: ['CPU Scheduling', 'Deadlock Handling', 'Round Robin Scheduling'],
          questions: [
            makeShortAnswerItem(1, [1]),
            makeStructuredItem(2, [2]),
            makeEssayItem(3, [3]),
          ],
        }),
      }),
    },
  );

  assert.equal(result.questionSet.theoryCount, 3);
  assert.deepEqual(
    result.questionSet.theoryQuestions.map((q) => q.questionType),
    ['short_answer', 'structured', 'essay'],
  );
});

test('rejects missing/empty model answers, invalid mark allocations, bad subsections, and fabricated page numbers', () => {
  const pageTextByNumber = new Map<number, string>([
    [1, 'Page 1 content on SJF and Round Robin scheduling.'],
    [2, 'Page 2 content on Coffman conditions and Banker algorithm.'],
  ]);

  const raw = JSON.stringify({
    topics: ['OS'],
    questions: [
      // Valid
      makeShortAnswerItem(1, [1]),
      // Empty modelAnswer
      makeShortAnswerItem(2, [1], { modelAnswer: 'Too brief' }),
      // Marking guide sum mismatch (4 + 4 != 10)
      makeShortAnswerItem(3, [1], {
        markingGuide: [
          { criterion: 'Part 1', marks: 4 },
          { criterion: 'Part 2', marks: 4 },
        ],
      }),
      // Structured subsection mark mismatch (5 + 5 != 15)
      makeStructuredItem(4, [2], {
        subsections: [
          {
            label: 'a',
            prompt: 'List the four Coffman conditions.',
            marks: 5,
            modelAnswer: 'Mutual Exclusion, Hold and Wait, No Preemption, Circular Wait.',
            keyPoints: ['Four Coffman conditions'],
          },
          {
            label: 'b',
            prompt: 'Explain Circular Wait prevention.',
            marks: 5,
            modelAnswer: 'Total ordering prevents circular wait dependencies across resources.',
            keyPoints: ['Total ordering'],
          },
        ],
      }),
      // Structured with only 1 subsection
      makeStructuredItem(5, [2], {
        marks: 5,
        markingGuide: [{ criterion: 'Single part', marks: 5 }],
        subsections: [
          {
            label: 'a',
            prompt: 'Single subsection only.',
            marks: 5,
            modelAnswer: 'This should be rejected because structured requires >= 2 parts.',
            keyPoints: ['Rejected'],
          },
        ],
      }),
      // Fabricated page number 99 not in chunk
      makeShortAnswerItem(6, [99]),
      // Wrong format when short_answer requested
      makeEssayItem(7, [2]),
    ],
  });

  const validated = validateAndNormalizeTheoryPayload({
    rawText: raw,
    chunkPageNumbers: [1, 2],
    pageTextByNumber,
    documentId: 'doc-1',
    documentTitle: 'OS Notes',
    requestedFormat: 'short_answer',
    idPrefix: 'test',
  });

  assert.equal(validated.accepted.length, 1);
  assert.equal(validated.rejectedCount, 6);
});

test('surfaces unsupported-content warnings for needs_review items, count shortfalls, and empty grounded results', async () => {
  const ledger = new SessionUsageLedger();

  const partialResult = await generateTheoryQuestionsWithGemini(
    makeTheoryRequestPayload({
      config: { format: 'short_answer', questionCount: 3, difficulty: 'Medium', topicFocus: 'Virtual Memory' },
    }),
    {
      usageLedger: ledger,
      invoker: async () => ({
        text: JSON.stringify({
          topics: ['CPU Scheduling'],
          insufficientContentWarning:
            'The uploaded PDF only briefly mentions virtual memory concepts on page 2.',
          questions: [
            makeShortAnswerItem(1, [2], {
              supportStatus: 'needs_review',
              groundingWarning: 'Only introductory terminology appears on page 2.',
            }),
          ],
        }),
      }),
    },
  );

  assert.equal(partialResult.questionSet.theoryCount, 1);
  assert.equal(partialResult.questionSet.theoryQuestions[0].supportStatus, 'needs_review');
  assert.ok(partialResult.metadata.warnings.length >= 2);

  await assert.rejects(
    () =>
      generateTheoryQuestionsWithGemini(
        makeTheoryRequestPayload({
          config: { format: 'essay', questionCount: 1, difficulty: 'Hard', topicFocus: 'Quantum Cryptography' },
        }),
        {
          usageLedger: ledger,
          invoker: async () => ({
            text: JSON.stringify({
              topics: [],
              insufficientContentWarning:
                'The document contains no material on Quantum Cryptography.',
              questions: [],
            }),
          }),
        },
      ),
    (err: unknown) =>
      err instanceof GeminiServiceError && err.code === 'INSUFFICIENT_SOURCE_CONTENT',
  );
});

test('rejects empty or scanned documents without extractable text', () => {
  const limits = getActiveUsageLimits();
  const emptyDoc = validateTheoryGenerationRequest(
    makeTheoryRequestPayload({ pages: [] }),
    limits,
  );
  assert.equal(emptyDoc.valid, false);

  const scannedDoc = validateTheoryGenerationRequest(
    makeTheoryRequestPayload({
      pages: [{ pageNumber: 1, text: '   ', characterCount: 0, wordCount: 0, hasExtractableText: false }],
    }),
    limits,
  );
  assert.equal(scannedDoc.valid, false);
});

test('rejects malformed JSON from Gemini cleanly', async () => {
  const ledger = new SessionUsageLedger();
  await assert.rejects(
    () =>
      generateTheoryQuestionsWithGemini(makeTheoryRequestPayload(), {
        usageLedger: ledger,
        invoker: async () => ({ text: '{ invalid json' }),
      }),
    (err: unknown) => err instanceof GeminiServiceError && err.code === 'INVALID_RESPONSE',
  );
});

test('deduplicates repeated or near-duplicate theory questions across chunks', () => {
  const q1 = {
    id: 'th-1',
    questionType: 'short_answer' as const,
    prompt: 'Explain how Banker algorithm prevents unsafe resource allocation states in operating systems.',
    difficulty: 'Medium' as const,
    topic: 'Deadlock Avoidance',
    marks: 10,
    modelAnswer: 'Banker algorithm simulates allocation and checks for a safe sequence.',
    keyPoints: ['Simulates allocation', 'Checks safe sequence'],
    markingGuide: [{ criterion: 'Algorithm explanation', marks: 10 }],
    sourceDocumentId: 'doc-1',
    sourceDocumentName: 'OS Notes',
    sourcePageNumbers: [2],
    supportStatus: 'fully_supported' as const,
  };
  const qDup = {
    ...q1,
    id: 'th-2',
    prompt: 'Explain how Banker algorithm prevents unsafe resource allocation states in modern operating systems.',
  };
  const qOther = {
    ...q1,
    id: 'th-3',
    prompt: 'Discuss the impact of Round Robin time quantum size on interactive response time.',
  };

  const dedup = deduplicateTheoryQuestions([q1, qDup, qOther]);
  assert.equal(dedup.unique.length, 2);
  assert.equal(dedup.removedCount, 1);
});

test('enforces usage limits, monthly quota, spending ceiling, and handles API errors/timeouts', async () => {
  const limits = getActiveUsageLimits();
  assert.equal(
    validateTheoryGenerationRequest(
      makeTheoryRequestPayload({ config: { format: 'essay', questionCount: 10, difficulty: 'Hard' } }),
      limits,
    ).valid,
    true,
  );
  assert.equal(
    validateTheoryGenerationRequest(
      makeTheoryRequestPayload({ config: { format: 'essay', questionCount: 7, difficulty: 'Hard' } }),
      limits,
    ).valid,
    false,
  );

  const lowLimits = { ...limits, maxTheoryQuestionsPerGeneration: 3 };
  assert.equal(
    validateTheoryGenerationRequest(
      makeTheoryRequestPayload({ config: { format: 'essay', questionCount: 5, difficulty: 'Hard' } }),
      lowLimits,
    ).valid,
    false,
  );

  const ledger = new SessionUsageLedger();
  const tinyPolicy = { ...getGlobalSpendingPolicy(), monthlyCeilingUsd: 0.0001 };
  await assert.rejects(
    () =>
      generateTheoryQuestionsWithGemini(makeTheoryRequestPayload(), {
        usageLedger: ledger,
        spendingPolicy: tinyPolicy,
        invoker: async () => ({ text: '{}' }),
      }),
    (err: unknown) =>
      err instanceof GeminiServiceError && err.code === 'SPENDING_CEILING_REACHED',
  );

  await assert.rejects(
    () =>
      generateTheoryQuestionsWithGemini(makeTheoryRequestPayload(), {
        usageLedger: ledger,
        invoker: async () => {
          throw new Error('429 RESOURCE_EXHAUSTED');
        },
      }),
    (err: unknown) => err instanceof GeminiServiceError && err.code === 'RATE_LIMITED',
  );

  await assert.rejects(
    () =>
      generateTheoryQuestionsWithGemini(makeTheoryRequestPayload(), {
        usageLedger: ledger,
        timeoutMs: 25,
        invoker: () => new Promise((resolve) => setTimeout(() => resolve({ text: '{}' }), 150)),
      }),
    (err: unknown) => err instanceof GeminiServiceError && err.code === 'TIMEOUT',
  );
});

test('generateTheoryQuestionsWithGemini enforces overallTimeoutMs deadline and rolls back monthly quota', async () => {
  const ledger = new SessionUsageLedger();
  const payload = makeTheoryRequestPayload();

  await assert.rejects(
    () =>
      generateTheoryQuestionsWithGemini(payload, {
        usageLedger: ledger,
        overallTimeoutMs: 60,
        timeoutMs: 2_000,
        maxRetries: 0,
        invoker: ({ signal }) =>
          new Promise((_resolve, reject) => {
            const onAbort = () => reject(new Error('Aborted by Theory overall deadline'));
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

