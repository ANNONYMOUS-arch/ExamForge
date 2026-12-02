import test from 'node:test';
import assert from 'node:assert/strict';
import { getActiveUsageLimits, getGlobalSpendingPolicy } from '../config/usageLimits';
import { SessionUsageLedger } from './costTracker';
import {
  GeminiServiceError,
  summarizePdfWithGemini,
} from './geminiService';
import type { ExtractedPdfPage, SummaryFormat } from '../../src/types/domain';

function makeMultiChapterPages(): ExtractedPdfPage[] {
  return [
    {
      pageNumber: 1,
      text: [
        'Chapter 1: Enzyme Kinetics and Michaelis-Menten Model',
        'Enzymes accelerate biochemical reactions by lowering the activation energy barrier without altering equilibrium.',
        'The Michaelis-Menten equation relates initial reaction velocity to substrate concentration: v0 = Vmax * [S] / (Km + [S]).',
        'Km represents the substrate concentration at which reaction rate equals half of Vmax.',
      ].join('\n'),
      characterCount: 380,
      wordCount: 54,
      hasExtractableText: true,
    },
    {
      pageNumber: 2,
      text: [
        'Chapter 2: Enzyme Inhibition Mechanisms',
        'Competitive inhibitors bind reversibly to the active site and increase the apparent Km without changing Vmax.',
        'Non-competitive inhibitors bind an allosteric site, lowering Vmax while leaving Km unchanged.',
        'Lineweaver-Burk transformation yields 1/v0 = (Km / Vmax) * (1 / [S]) + 1 / Vmax.',
      ].join('\n'),
      characterCount: 345,
      wordCount: 51,
      hasExtractableText: true,
    },
  ];
}

function makeBaseSummaryRequest(format: SummaryFormat = 'quick') {
  return {
    userId: 'student-test-1',
    documentId: 'doc-bch-1',
    documentTitle: 'BCH 201 Enzyme Kinetics Lecture Notes',
    sourceFileName: 'BCH201_Enzyme_Kinetics.pdf',
    courseCode: 'BCH 201',
    courseName: 'General Biochemistry',
    pages: makeMultiChapterPages(),
    config: {
      format,
      length: 'medium',
      targetSectionId: 'all',
      includeDefinitions: true,
      includeFormulas: true,
      includeExamples: true,
      includeRevisionPoints: true,
    },
  };
}

function makeSectionJson(input: {
  heading: string;
  pageNumbers: number[];
  excerpt: string;
  formulaExpr?: string;
  insufficient?: boolean;
}) {
  return JSON.stringify({
    heading: input.heading,
    pageNumbers: input.pageNumbers,
    sectionOverview: `Academic synthesis of ${input.heading} grounded in pages ${input.pageNumbers.join(', ')}.`,
    importantExplanations: [
      `${input.heading} explains core enzymatic catalysis principles directly stated on page ${input.pageNumbers[0]}.`,
    ],
    explanatoryWordingNotes: [
      'Clarified step-by-step wording: think of Km as an inverse measure of substrate affinity.',
    ],
    keyPoints: [
      `Primary point from ${input.heading} (p. ${input.pageNumbers[0]}).`,
    ],
    definitions: [
      {
        term: 'Michaelis Constant (Km)',
        definition: 'Substrate concentration yielding half-maximal velocity.',
        pageNumbers: input.pageNumbers,
        sourceSupported: true,
      },
    ],
    formulas: input.formulaExpr
      ? [
          {
            name: 'Kinetic Rate Equation',
            expression: input.formulaExpr,
            meaning: 'Relates initial velocity v0 to substrate [S], Vmax, and Km.',
            pageNumbers: input.pageNumbers,
          },
        ]
      : [],
    processes: [
      {
        title: 'Catalytic Binding Sequence',
        steps: ['Enzyme binds substrate reversibly', 'Transition state lowers activation barrier'],
        pageNumbers: input.pageNumbers,
      },
    ],
    comparisons: [
      {
        topic: 'Competitive vs Non-Competitive Inhibition',
        comparisonSummary: 'Competitive raises apparent Km; non-competitive lowers Vmax.',
        pageNumbers: input.pageNumbers,
      },
    ],
    examples: [
      {
        title: 'Substrate Saturation Case',
        description: 'When [S] >> Km, velocity approaches Vmax.',
        isIllustrative: true,
        pageNumbers: [],
      },
    ],
    sourceEvidenceExcerpts: [input.excerpt],
    insufficientContent: Boolean(input.insufficient),
  });
}

function makeConsolidationJson(subject = 'Enzyme Kinetics & Inhibition') {
  return JSON.stringify({
    mainSubject: subject,
    overview: 'Enzymes lower activation energy following Michaelis-Menten kinetics and respond distinctly to competitive versus non-competitive inhibitors.',
    centralIdeas: [
      'Activation energy reduction accelerates catalysis.',
      'Competitive and non-competitive inhibitors modify Km and Vmax differently.',
    ],
    conceptRelationships: [
      'Double-reciprocal Lineweaver-Burk plots linearize Michaelis-Menten curves to separate Km and Vmax inhibition effects.',
    ],
    majorConclusions: [
      'Kinetic parameters Km and Vmax diagnose inhibition mode cleanly.',
    ],
    revisionPoints: [
      'Memorize v0 = Vmax * [S] / (Km + [S]) and Lineweaver-Burk intercepts.',
    ],
  });
}

for (const format of [
  'quick',
  'detailed',
  'chapter_by_chapter',
  'revision_notes',
  'simplified',
] as const) {
  test(`generates valid ${format} summary across multi-section document with Stage 3 consolidation`, async () => {
    const ledger = new SessionUsageLedger();
    let callCount = 0;

    const result = await summarizePdfWithGemini(makeBaseSummaryRequest(format), {
      usageLedger: ledger,
      invoker: async () => {
        callCount += 1;
        if (callCount === 1) {
          return {
            text: makeSectionJson({
              heading: 'Chapter 1: Enzyme Kinetics and Michaelis-Menten Model',
              pageNumbers: [1],
              excerpt: 'Enzymes accelerate biochemical reactions by lowering the activation energy barrier without altering equilibrium.',
              formulaExpr: 'v0 = Vmax * [S] / (Km + [S])',
            }),
            inputTokens: 400,
            outputTokens: 300,
          };
        }
        if (callCount === 2) {
          return {
            text: makeSectionJson({
              heading: 'Chapter 2: Enzyme Inhibition Mechanisms',
              pageNumbers: [2],
              excerpt: 'Competitive inhibitors bind reversibly to the active site and increase the apparent Km without changing Vmax.',
              formulaExpr: '1/v0 = (Km / Vmax) * (1 / [S]) + 1 / Vmax',
            }),
            inputTokens: 380,
            outputTokens: 290,
          };
        }
        return {
          text: makeConsolidationJson(),
          inputTokens: 350,
          outputTokens: 220,
        };
      },
    });

    assert.equal(callCount, 3);
    assert.equal(result.summary.format, format);
    assert.equal(result.summary.overallStatus, 'completed');
    assert.equal(result.summary.sections.length, 2);
    assert.equal(result.metadata.sectionsProcessed, 2);
    assert.equal(result.metadata.sectionsOmitted, 0);
    assert.deepEqual(result.metadata.stagesCompleted, [
      'document_analysis',
      'section_summarisation',
      'consolidation',
      'final_validation',
    ]);
    assert.equal(result.summary.sections[0].evidenceVerifiedAgainstPages, true);
    assert.equal(result.summary.sections[0].examples[0].isIllustrative, true);
    assert.equal(result.summary.sections[0].explanatoryWordingNotes.length, 1);
    assert.equal(result.metadata.formulaPreservation.preservedCount, 2);
    assert.equal(result.usage.sessionSummariesUsed, 1);
  });
}

test('enforces maxSummarySections cap and explicitly reports omitted sections', async () => {
  const pages: ExtractedPdfPage[] = [1, 2, 3, 4].map((n) => ({
    pageNumber: n,
    text: `Chapter ${n}: Academic Topic ${n}\nDetailed university explanation of topic ${n} with concrete evidence on page ${n}.`,
    characterCount: 120,
    wordCount: 18,
    hasExtractableText: true,
  }));

  const limits = { ...getActiveUsageLimits(), maxSummarySections: 2 };
  const ledger = new SessionUsageLedger();
  let calls = 0;

  const result = await summarizePdfWithGemini(
    {
      ...makeBaseSummaryRequest('chapter_by_chapter'),
      pages,
    },
    {
      limits,
      usageLedger: ledger,
      invoker: async () => {
        calls += 1;
        if (calls <= 2) {
          return {
            text: makeSectionJson({
              heading: `Chapter ${calls}: Academic Topic ${calls}`,
              pageNumbers: [calls],
              excerpt: `Detailed university explanation of topic ${calls} with concrete evidence on page ${calls}.`,
            }),
          };
        }
        return { text: makeConsolidationJson('Multi-Chapter Course') };
      },
    },
  );

  assert.equal(calls, 3); // 2 sections + 1 consolidation
  assert.equal(result.summary.overallStatus, 'partial');
  assert.equal(result.metadata.sectionsDetected, 4);
  assert.equal(result.metadata.sectionsProcessed, 2);
  assert.equal(result.metadata.sectionsOmitted, 2);
  assert.equal(result.summary.sections.length, 4);
  assert.equal(result.summary.sections[2].processingStatus, 'omitted');
  assert.equal(result.summary.sections[3].processingStatus, 'omitted');
  assert.ok(result.metadata.omissionReason?.includes('exceeds the configured cap of 2'));
});

test('filters out fabricated page numbers and flags missing source formulas in Stage 4', async () => {
  const ledger = new SessionUsageLedger();
  let calls = 0;

  const result = await summarizePdfWithGemini(makeBaseSummaryRequest('revision_notes'), {
    usageLedger: ledger,
    invoker: async () => {
      calls += 1;
      if (calls === 1) {
        return {
          text: makeSectionJson({
            heading: 'Chapter 1: Enzyme Kinetics and Michaelis-Menten Model',
            pageNumbers: [1, 99], // 99 does not exist!
            excerpt: 'Enzymes accelerate biochemical reactions by lowering the activation energy barrier without altering equilibrium.',
            formulaExpr: '', // Intentionally omitted formula to trigger Stage 4 formula preservation warning!
          }),
        };
      }
      if (calls === 2) {
        return {
          text: makeSectionJson({
            heading: 'Chapter 2: Enzyme Inhibition Mechanisms',
            pageNumbers: [2],
            excerpt: 'Competitive inhibitors bind reversibly to the active site and increase the apparent Km without changing Vmax.',
            formulaExpr: '1/v0 = (Km / Vmax) * (1 / [S]) + 1 / Vmax',
          }),
        };
      }
      return { text: makeConsolidationJson() };
    },
  });

  assert.deepEqual(result.summary.sections[0].pageNumbers, [1]);
  assert.ok(
    result.metadata.warnings.some((w) => w.includes('out-of-range page references')),
  );
  assert.ok(result.metadata.formulaPreservation.missingExpressions.length >= 1);
  assert.ok(
    result.metadata.warnings.some((w) => w.includes('did not appear verbatim')),
  );
});

test('rejects missing extracted pages or scanned/empty PDFs cleanly', async () => {
  await assert.rejects(
    () =>
      summarizePdfWithGemini({
        ...makeBaseSummaryRequest('quick'),
        pages: [],
      }),
    (err: unknown) =>
      err instanceof GeminiServiceError &&
      err.code === 'VALIDATION_ERROR' &&
      err.httpStatus === 400,
  );

  await assert.rejects(
    () =>
      summarizePdfWithGemini({
        ...makeBaseSummaryRequest('quick'),
        pages: [
          { pageNumber: 1, text: '', characterCount: 0, wordCount: 0, hasExtractableText: false },
        ],
      }),
    (err: unknown) =>
      err instanceof GeminiServiceError &&
      err.code === 'VALIDATION_ERROR' &&
      err.message.includes('No extractable text'),
  );
});

test('splits oversized long documents across bounded sections via maxChunkChars', async () => {
  const longText = 'Thermodynamic entropy increases in isolated spontaneous processes. '.repeat(60);
  const longPages: ExtractedPdfPage[] = [1, 2, 3, 4].map((p) => ({
    pageNumber: p,
    text: longText,
    characterCount: longText.length,
    wordCount: 420,
    hasExtractableText: true,
  }));

  const ledger = new SessionUsageLedger();
  const invokerCalls: string[] = [];

  const result = await summarizePdfWithGemini(
    {
      ...makeBaseSummaryRequest('detailed'),
      pages: longPages,
    },
    {
      maxChunkChars: 4200,
      usageLedger: ledger,
      invoker: async ({ contents }) => {
        invokerCalls.push(contents);
        if (contents.includes('VALIDATED SECTION SUMMARIES')) {
          return { text: makeConsolidationJson('Thermodynamics') };
        }
        return {
          text: makeSectionJson({
            heading: 'Thermodynamics Section',
            pageNumbers: [1],
            excerpt: 'Thermodynamic entropy increases in isolated spontaneous processes.',
          }),
        };
      },
    },
  );

  assert.ok(result.metadata.sectionsDetected >= 3);
  assert.equal(invokerCalls.length, result.metadata.sectionsDetected + 1);
});

test('handles partial section failure cleanly when one section errors while another succeeds', async () => {
  const ledger = new SessionUsageLedger();
  let calls = 0;

  const result = await summarizePdfWithGemini(makeBaseSummaryRequest('detailed'), {
    usageLedger: ledger,
    invoker: async () => {
      calls += 1;
      if (calls === 1) {
        return {
          text: makeSectionJson({
            heading: 'Chapter 1: Enzyme Kinetics and Michaelis-Menten Model',
            pageNumbers: [1],
            excerpt: 'Enzymes accelerate biochemical reactions by lowering the activation energy barrier without altering equilibrium.',
            formulaExpr: 'v0 = Vmax * [S] / (Km + [S])',
          }),
        };
      }
      if (calls === 2) {
        return { text: '{broken-json-output' };
      }
      return { text: makeConsolidationJson() };
    },
  });

  assert.equal(result.summary.overallStatus, 'partial');
  assert.equal(result.summary.sections[0].processingStatus, 'completed');
  assert.equal(result.summary.sections[1].processingStatus, 'failed');
  assert.equal(result.metadata.sectionsProcessed, 1);
});

test('rejects malformed Gemini JSON and classifies timeouts cleanly', async () => {
  const singlePageReq = {
    ...makeBaseSummaryRequest('quick'),
    pages: [makeMultiChapterPages()[0]],
  };

  await assert.rejects(
    () =>
      summarizePdfWithGemini(singlePageReq, {
        usageLedger: new SessionUsageLedger(),
        invoker: async () => ({ text: 'not valid json at all' }),
      }),
    (err: unknown) =>
      err instanceof GeminiServiceError &&
      err.code === 'INVALID_RESPONSE' &&
      err.httpStatus === 502,
  );

  await assert.rejects(
    () =>
      summarizePdfWithGemini(singlePageReq, {
        usageLedger: new SessionUsageLedger(),
        timeoutMs: 25,
        invoker: () => new Promise(() => {}),
      }),
    (err: unknown) =>
      err instanceof GeminiServiceError &&
      err.code === 'TIMEOUT' &&
      err.httpStatus === 504,
  );
});

test('enforces monthly summary quota, global spending ceiling, and duplicate concurrent request lock', async () => {
  const ledger = new SessionUsageLedger();
  const limits = { ...getActiveUsageLimits(), maxMonthlySummaries: 1 };
  const singlePageReq = {
    ...makeBaseSummaryRequest('quick'),
    pages: [makeMultiChapterPages()[0]],
  };

  // Duplicate in-flight lock test
  const locks = new Set<string>();
  let releaseFirst!: () => void;
  const firstPending = summarizePdfWithGemini(singlePageReq, {
    limits,
    usageLedger: ledger,
    inFlightLocks: locks,
    invoker: () =>
      new Promise((resolve) => {
        releaseFirst = () =>
          resolve({
            text: makeSectionJson({
              heading: 'Chapter 1: Enzyme Kinetics and Michaelis-Menten Model',
              pageNumbers: [1],
              excerpt: 'Enzymes accelerate biochemical reactions by lowering the activation energy barrier without altering equilibrium.',
              formulaExpr: 'v0 = Vmax * [S] / (Km + [S])',
            }),
          });
      }),
    consolidationInvoker: async () => ({ text: makeConsolidationJson() }),
  });

  await assert.rejects(
    () =>
      summarizePdfWithGemini(singlePageReq, {
        limits,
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
  await firstPending;

  // Monthly quota exhausted (1/1 used)
  await assert.rejects(
    () =>
      summarizePdfWithGemini(singlePageReq, {
        limits,
        usageLedger: ledger,
        invoker: async () => ({ text: '{}' }),
      }),
    (err: unknown) =>
      err instanceof GeminiServiceError &&
      err.code === 'QUOTA_EXCEEDED' &&
      err.httpStatus === 429,
  );

  // Global spending ceiling enforcement
  const spendingLedger = new SessionUsageLedger();
  await assert.rejects(
    () =>
      summarizePdfWithGemini(singlePageReq, {
        limits: getActiveUsageLimits(),
        spendingPolicy: { ...getGlobalSpendingPolicy(), monthlyCeilingUsd: 0.00001 },
        usageLedger: spendingLedger,
        invoker: async () => ({ text: '{}' }),
      }),
    (err: unknown) =>
      err instanceof GeminiServiceError &&
      err.code === 'SPENDING_CEILING_REACHED' &&
      err.httpStatus === 429,
  );
});

test('rejects oversized summary payloads (>500 pages or >2M chars) with HTTP 413', async () => {
  const tooManyPages: ExtractedPdfPage[] = Array.from({ length: 501 }, (_, idx) => ({
    pageNumber: idx + 1,
    text: 'Brief university lecture paragraph for pagination limit verification.',
    characterCount: 68,
    wordCount: 8,
    hasExtractableText: true,
  }));

  await assert.rejects(
    () =>
      summarizePdfWithGemini(
        {
          ...makeBaseSummaryRequest('quick'),
          pages: tooManyPages,
        },
        {
          usageLedger: new SessionUsageLedger(),
          invoker: async () => ({ text: '{}' }),
        },
      ),
    (err: unknown) =>
      err instanceof GeminiServiceError &&
      err.code === 'VALIDATION_ERROR' &&
      err.httpStatus === 413,
  );

  const oversizedText = 'A'.repeat(2_000_005);
  await assert.rejects(
    () =>
      summarizePdfWithGemini(
        {
          ...makeBaseSummaryRequest('quick'),
          pages: [
            {
              pageNumber: 1,
              text: oversizedText,
              characterCount: oversizedText.length,
              wordCount: 1,
              hasExtractableText: true,
            },
          ],
        },
        {
          usageLedger: new SessionUsageLedger(),
          invoker: async () => ({ text: '{}' }),
        },
      ),
    (err: unknown) =>
      err instanceof GeminiServiceError &&
      err.code === 'VALIDATION_ERROR' &&
      err.httpStatus === 413,
  );
});

test('rejects empty/near-empty section summary JSON and does not consume quota on retry exhaustion', async () => {
  const singlePageReq = {
    ...makeBaseSummaryRequest('quick'),
    pages: [makeMultiChapterPages()[0]],
  };

  const emptyContentLedger = new SessionUsageLedger();
  await assert.rejects(
    () =>
      summarizePdfWithGemini(singlePageReq, {
        usageLedger: emptyContentLedger,
        invoker: async () => ({
          text: JSON.stringify({
            heading: 'Chapter 1',
            pageNumbers: [1],
            sectionOverview: 'abc',
            importantExplanations: [],
            keyPoints: [],
            sourceEvidenceExcerpts: [],
          }),
        }),
      }),
    (err: unknown) =>
      err instanceof GeminiServiceError &&
      err.code === 'INVALID_RESPONSE' &&
      /empty or insufficient summary content/i.test(err.message),
  );
  assert.equal(emptyContentLedger.getUserSummaryCount(singlePageReq.userId), 0);

  const retryFailureLedger = new SessionUsageLedger();
  let attempts = 0;
  await assert.rejects(
    () =>
      summarizePdfWithGemini(singlePageReq, {
        usageLedger: retryFailureLedger,
        maxRetries: 2,
        retryBaseDelayMs: 5,
        retryMaxDelayMs: 15,
        invoker: async () => {
          attempts += 1;
          const err = new Error('503 Service Unavailable: high demand') as Error & {
            status?: number;
          };
          err.status = 503;
          throw err;
        },
      }),
    (err: unknown) =>
      err instanceof GeminiServiceError &&
      err.code === 'API_ERROR' &&
      err.httpStatus === 503,
  );
  assert.equal(attempts, 3);
  assert.equal(retryFailureLedger.getUserSummaryCount(singlePageReq.userId), 0);
});

test('processes multiple sections with bounded concurrency while preserving deterministic section order and emitting onProgress events', async () => {
  const fourChapterPages: ExtractedPdfPage[] = [1, 2, 3, 4].map((n) => ({
    pageNumber: n,
    text: `Chapter ${n}: Biochemical Pathway ${n}\nKey pathway mechanism ${n} converts substrate S${n} into product P${n}.`,
    characterCount: 120,
    wordCount: 18,
    hasExtractableText: true,
  }));

  let inFlight = 0;
  let maxConcurrent = 0;
  const progressEvents: Array<{
    stage: string;
    stepNumber: number;
    sectionsCompleted?: number;
    totalSections?: number;
  }> = [];

  const result = await summarizePdfWithGemini(
    {
      ...makeBaseSummaryRequest('chapter_by_chapter'),
      pages: fourChapterPages,
    },
    {
      usageLedger: new SessionUsageLedger(),
      sectionConcurrency: 2,
      onProgress: (evt) => {
        progressEvents.push({
          stage: evt.stage,
          stepNumber: evt.stepNumber,
          sectionsCompleted: evt.sectionsCompleted,
          totalSections: evt.totalSections,
        });
      },
      invoker: async ({ contents }) => {
        inFlight += 1;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        // Make earlier chapters take slightly longer to verify deterministic output ordering
        const match = /PAGE (\d+)/.exec(contents);
        const pageNum = match ? Number(match[1]) : 1;
        await new Promise((resolve) => setTimeout(resolve, pageNum === 1 ? 45 : 10));
        inFlight -= 1;
        return {
          text: makeSectionJson({
            heading: `Chapter ${pageNum}: Biochemical Pathway ${pageNum}`,
            pageNumbers: [pageNum],
            excerpt: `Key pathway mechanism ${pageNum} converts substrate S${pageNum} into product P${pageNum}.`,
          }),
        };
      },
      consolidationInvoker: async () => ({
        text: JSON.stringify({
          mainSubject: 'Biochemical Pathways 1-4',
          overview: 'Overview across all four biochemical chapters.',
          centralIdeas: ['Pathways transform substrates sequentially.'],
          conceptRelationships: ['Pathway 1 feeds Pathway 2.'],
          majorConclusions: ['All four pathways preserve stoichiometric balance.'],
          revisionPoints: ['Revise substrates S1-S4.'],
        }),
      }),
    },
  );

  assert.equal(maxConcurrent, 2);
  assert.equal(result.summary.sections.length, 4);
  assert.deepEqual(
    result.summary.sections.map((s) => s.pageNumbers),
    [[1], [2], [3], [4]],
  );
  assert.ok(result.summary.sections[0].originalHeading.includes('Chapter 1'));
  assert.ok(result.summary.sections[3].originalHeading.includes('Chapter 4'));

  // Verify stage emission order & incrementing section completion counter
  const stages = progressEvents.map((e) => e.stage);
  assert.equal(stages[0], 'document_analysis');
  assert.ok(stages.includes('section_summarisation'));
  assert.ok(stages.includes('consolidation'));
  assert.ok(stages.includes('final_validation'));
  assert.equal(stages[stages.length - 1], 'completed');

  const sectionUpdates = progressEvents
    .filter((e) => e.stage === 'section_summarisation')
    .map((e) => e.sectionsCompleted);
  assert.deepEqual(sectionUpdates, [0, 1, 2, 3, 4]);
});

test('enforces overall pipeline timeout budget without leaking quota and uses deterministic consolidation fallback when < 2500ms remains', async () => {
  const timeoutLedger = new SessionUsageLedger();
  const slowReq = {
    ...makeBaseSummaryRequest('quick'),
    pages: [makeMultiChapterPages()[0]],
  };

  await assert.rejects(
    () =>
      summarizePdfWithGemini(slowReq, {
        usageLedger: timeoutLedger,
        overallTimeoutMs: 70,
        timeoutMs: 2_000,
        maxRetries: 0,
        invoker: ({ signal }) =>
          new Promise((_resolve, reject) => {
            const onAbort = () => reject(new Error('Request aborted by pipeline deadline'));
            if (signal?.aborted) {
              onAbort();
              return;
            }
            signal?.addEventListener('abort', onAbort, { once: true });
          }),
      }),
    (err: unknown) =>
      err instanceof GeminiServiceError &&
      err.code === 'TIMEOUT' &&
      err.httpStatus === 504,
  );
  assert.equal(timeoutLedger.getUserSummaryCount(slowReq.userId), 0);

  // When remaining time before consolidation is < 2500ms, Stage 3 uses deterministic synthesis immediately
  let consolidationCalled = false;
  const fallbackLedger = new SessionUsageLedger();
  const fallbackRes = await summarizePdfWithGemini(slowReq, {
    usageLedger: fallbackLedger,
    overallTimeoutMs: 1_200,
    timeoutMs: 1_200,
    maxRetries: 0,
    invoker: async () => ({
      text: makeSectionJson({
        heading: 'Chapter 1: Enzyme Kinetics and Michaelis-Menten Model',
        pageNumbers: [1],
        excerpt: 'Enzymes accelerate biochemical reactions by lowering the activation energy barrier.',
      }),
    }),
    consolidationInvoker: async () => {
      consolidationCalled = true;
      return { text: '{}' };
    },
  });

  assert.equal(consolidationCalled, false);
  assert.equal(fallbackRes.summary.overallStatus, 'completed');
  assert.ok(
    fallbackRes.summary.metadata.warnings.some((w) =>
      /deterministic synthesis to stay within the request timeout budget/i.test(w),
    ),
  );
  assert.equal(fallbackLedger.getUserSummaryCount(slowReq.userId), 1);
});

test('skips redundant consolidation Gemini call for single-section summaries (calls === 1)', async () => {
  const ledger = new SessionUsageLedger();
  const singlePageReq = {
    ...makeBaseSummaryRequest('quick'),
    pages: [makeMultiChapterPages()[0]],
  };

  let sectionCalls = 0;
  let consolidationCalls = 0;

  const result = await summarizePdfWithGemini(singlePageReq, {
    usageLedger: ledger,
    invoker: async () => {
      sectionCalls += 1;
      return {
        text: makeSectionJson({
          heading: 'Chapter 1: Enzyme Kinetics and Michaelis-Menten Model',
          pageNumbers: [1],
          excerpt:
            'Enzymes accelerate biochemical reactions by lowering the activation energy barrier without altering equilibrium.',
          formulaExpr: 'v0 = Vmax * [S] / (Km + [S])',
        }),
        inputTokens: 250,
        outputTokens: 180,
      };
    },
    consolidationInvoker: async () => {
      consolidationCalls += 1;
      return { text: makeConsolidationJson() };
    },
  });

  assert.equal(sectionCalls, 1);
  assert.equal(consolidationCalls, 0);
  assert.equal(result.summary.overallStatus, 'completed');
  assert.ok(result.summary.consolidation.overview.length > 10);
  assert.ok(result.summary.consolidation.conceptRelationships.length >= 1);
  assert.equal(ledger.getUserSummaryCount(singlePageReq.userId), 1);
});

test('aborts remaining Stage 2 sections cleanly on 429 RATE_LIMITED without leaving undefined holes', async () => {
  const fourChapterPages: ExtractedPdfPage[] = [1, 2, 3, 4].map((n) => ({
    pageNumber: n,
    text: `Chapter ${n}: Biochemical Pathway ${n}\nKey pathway mechanism ${n} converts substrate S${n} into product P${n}.`,
    characterCount: 120,
    wordCount: 18,
    hasExtractableText: true,
  }));

  let calls = 0;
  const ledger = new SessionUsageLedger();

  const result = await summarizePdfWithGemini(
    {
      ...makeBaseSummaryRequest('chapter_by_chapter'),
      pages: fourChapterPages,
    },
    {
      usageLedger: ledger,
      maxRetries: 0,
      sectionConcurrency: 1,
      invoker: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            text: makeSectionJson({
              heading: 'Chapter 1: Biochemical Pathway 1',
              pageNumbers: [1],
              excerpt: 'Key pathway mechanism 1 converts substrate S1 into product P1.',
            }),
          };
        }
        const err = new Error('429 RESOURCE_EXHAUSTED: free-tier RPM exceeded') as Error & {
          status?: number;
        };
        err.status = 429;
        throw err;
      },
    },
  );

  // Call 1 succeeded, Call 2 hit 429, Calls 3 & 4 must be skipped immediately
  assert.equal(calls, 2);
  assert.equal(result.summary.overallStatus, 'partial');
  assert.equal(result.summary.sections.length, 4);
  assert.equal(result.summary.sections[0].processingStatus, 'completed');
  assert.equal(result.summary.sections[1].processingStatus, 'failed');
  assert.equal(result.summary.sections[2].processingStatus, 'failed');
  assert.equal(result.summary.sections[3].processingStatus, 'failed');
  assert.ok(result.summary.sections[2].statusNote?.includes('Skipped remaining section'));
});

test('passes all >12 detected formulas to their respective sections without 12-formula truncation', async () => {
  const section1Formulas = Array.from({ length: 8 }, (_, idx) => `E${idx + 1} = m${idx + 1} × c²`);
  const section2Formulas = [
    ...Array.from({ length: 5 }, (_, idx) => `P${idx + 1} = V${idx + 1} ÷ t${idx + 1}`),
    'C₁V₁/n₁ = C₂V₂/n₂',
    'C1V1/n1 = C2V2/n2',
  ];

  const pages: ExtractedPdfPage[] = [
    {
      pageNumber: 1,
      text: [
        'Chapter 1: Mechanics and Energy Equations',
        ...section1Formulas.map((expr) => `Relation ${expr} applies to rigid bodies.`),
      ].join('\n'),
      characterCount: 380,
      wordCount: 60,
      hasExtractableText: true,
    },
    {
      pageNumber: 2,
      text: [
        'Chapter 2: Stoichiometry and Solution Dilutions',
        ...section2Formulas.map((expr) => `Equation ${expr} governs solution concentrations.`),
      ].join('\n'),
      characterCount: 380,
      wordCount: 60,
      hasExtractableText: true,
    },
  ];

  const capturedPrompts: string[] = [];
  const result = await summarizePdfWithGemini(
    {
      ...makeBaseSummaryRequest('detailed'),
      pages,
    },
    {
      usageLedger: new SessionUsageLedger(),
      invoker: async ({ contents }) => {
        capturedPrompts.push(contents);
        if (contents.includes('VALIDATED SECTION SUMMARIES')) {
          return { text: makeConsolidationJson('Mechanics & Stoichiometry') };
        }
        const isChapter1 = contents.includes('Chapter 1');
        const formulasForSection = isChapter1 ? section1Formulas : section2Formulas;
        return {
          text: JSON.stringify({
            heading: isChapter1
              ? 'Chapter 1: Mechanics and Energy Equations'
              : 'Chapter 2: Stoichiometry and Solution Dilutions',
            pageNumbers: isChapter1 ? [1] : [2],
            sectionOverview: 'Grounded scientific overview.',
            importantExplanations: [
              isChapter1
                ? 'Relation E1 = m1 × c² applies to rigid bodies.'
                : 'Equation C₁V₁/n₁ = C₂V₂/n₂ governs solution concentrations.',
            ],
            keyPoints: ['Preserved all section equations.'],
            formulas: formulasForSection.map((expression, i) => ({
              name: `Formula ${i + 1}`,
              expression,
              meaning: 'Source relation.',
              pageNumbers: isChapter1 ? [1] : [2],
            })),
            sourceEvidenceExcerpts: [
              isChapter1
                ? 'Relation E1 = m1 × c² applies to rigid bodies.'
                : 'Equation C₁V₁/n₁ = C₂V₂/n₂ governs solution concentrations.',
            ],
            insufficientContent: false,
          }),
        };
      },
    },
  );

  assert.equal(capturedPrompts.length, 3);
  const ch1Prompt = capturedPrompts[0];
  const ch2Prompt = capturedPrompts[1];

  // Chapter 1 prompt receives ONLY Chapter 1's 8 formulas
  for (const expr of section1Formulas) {
    assert.ok(ch1Prompt.includes(expr), `Chapter 1 prompt should include ${expr}`);
  }
  assert.ok(!ch1Prompt.includes('C₁V₁/n₁ = C₂V₂/n₂'));
  assert.ok(!ch1Prompt.includes('P1 = V1 ÷ t1'));

  // Chapter 2 prompt receives ALL 7 of Chapter 2's formulas including formulas #14 and #15 overall
  for (const expr of section2Formulas) {
    assert.ok(ch2Prompt.includes(expr), `Chapter 2 prompt should include ${expr}`);
  }
  assert.ok(!ch2Prompt.includes('E1 = m1 × c²'));

  assert.equal(result.metadata.formulaPreservation.sourceFormulasDetected, 15);
  assert.equal(result.metadata.formulaPreservation.preservedCount, 15);
  assert.deepEqual(result.metadata.formulaPreservation.missingExpressions, []);
});

test('omits formula-preservation prompts and DETECTED EQUATIONS when includeFormulas is false', async () => {
  const capturedSystemInstructions: string[] = [];
  const capturedPrompts: string[] = [];

  const req = makeBaseSummaryRequest('revision_notes');
  req.config.includeFormulas = false;

  const result = await summarizePdfWithGemini(req, {
    usageLedger: new SessionUsageLedger(),
    invoker: async ({ systemInstruction, contents }) => {
      if (!contents.includes('VALIDATED SECTION SUMMARIES')) {
        capturedSystemInstructions.push(systemInstruction);
        capturedPrompts.push(contents);
      }
      if (contents.includes('VALIDATED SECTION SUMMARIES')) {
        return { text: makeConsolidationJson() };
      }
      const isChapter1 = contents.includes('Chapter 1');
      return {
        text: makeSectionJson({
          heading: isChapter1
            ? 'Chapter 1: Enzyme Kinetics and Michaelis-Menten Model'
            : 'Chapter 2: Enzyme Inhibition Mechanisms',
          pageNumbers: isChapter1 ? [1] : [2],
          excerpt: isChapter1
            ? 'Enzymes accelerate biochemical reactions by lowering the activation energy barrier without altering equilibrium.'
            : 'Competitive inhibitors bind reversibly to the active site and increase the apparent Km without changing Vmax.',
        }),
      };
    },
  });

  assert.equal(capturedPrompts.length, 2);
  for (const prompt of capturedPrompts) {
    assert.ok(!prompt.includes('DETECTED EQUATIONS IN THIS SECTION'));
  }
  for (const sys of capturedSystemInstructions) {
    assert.ok(sys.includes('includeFormulas=false'));
    assert.ok(!sys.includes('Retain original symbols, subscripts'));
  }
  assert.deepEqual(result.summary.sections[0].formulas, []);
  assert.deepEqual(result.summary.sections[1].formulas, []);
  assert.deepEqual(result.metadata.formulaPreservation.warnings, []);
});

for (const format of [
  'quick',
  'detailed',
  'chapter_by_chapter',
  'revision_notes',
  'simplified',
] as const) {
  test(`delivers formula-preservation system instructions and section formulas consistently for ${format} format`, async () => {
    let seenSystemInstruction = '';
    let seenPrompt = '';

    await summarizePdfWithGemini(
      {
        ...makeBaseSummaryRequest(format),
        pages: [
          {
            pageNumber: 1,
            text: 'Chapter 1: Titration Law\nUse dilution law C₁V₁/n₁ = C₂V₂/n₂ and ideal gas law PV = nRT.',
            characterCount: 95,
            wordCount: 16,
            hasExtractableText: true,
          },
        ],
      },
      {
        usageLedger: new SessionUsageLedger(),
        invoker: async ({ systemInstruction, contents }) => {
          seenSystemInstruction = systemInstruction;
          seenPrompt = contents;
          return {
            text: makeSectionJson({
              heading: 'Chapter 1: Titration Law',
              pageNumbers: [1],
              excerpt: 'Use dilution law C₁V₁/n₁ = C₂V₂/n₂ and ideal gas law PV = nRT.',
              formulaExpr: 'C₁V₁/n₁ = C₂V₂/n₂',
            }),
          };
        },
      },
    );

    assert.ok(
      seenSystemInstruction.includes('Retain original symbols, subscripts (₀–₉), superscripts (⁰–⁹)'),
    );
    assert.ok(seenPrompt.includes('DETECTED EQUATIONS IN THIS SECTION'));
    assert.ok(seenPrompt.includes('C₁V₁/n₁ = C₂V₂/n₂'));
    assert.ok(seenPrompt.includes('PV = nRT'));
  });
}


