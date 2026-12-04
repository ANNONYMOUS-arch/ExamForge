import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createExamForgeApp } from '../../server';
import { SessionUsageLedger } from './costTracker';
import {
  computeBackoffDelayMs,
  executeWithGeminiRetry,
  parseRetryAfterMs,
  type GeminiDiagnosticEvent,
} from './geminiResilience';
import {
  GeminiServiceError,
  summarizePdfWithGemini,
} from './geminiService';
import {
  FirestoreUsageRepository,
  UsagePersistenceError,
  type FirestoreDocRefLike,
  type FirestoreUsageClientLike,
  type ServerMonthlyUsageRecord,
} from './usageRepository';
import type { ExtractedPdfPage } from '../../src/types/domain';

function makeSamplePages(): ExtractedPdfPage[] {
  return [
    {
      pageNumber: 1,
      text: [
        'Chapter 1: Cell Signaling and Signal Transduction',
        'Cells communicate using extracellular ligands that bind to specific transmembrane receptors.',
        'Second messengers such as cyclic AMP amplify intracellular signaling cascades.',
      ].join('\n'),
      characterCount: 245,
      wordCount: 33,
      hasExtractableText: true,
    },
  ];
}

function makeValidSectionResponse() {
  return JSON.stringify({
    heading: 'Chapter 1: Cell Signaling and Signal Transduction',
    pageNumbers: [1],
    sectionOverview: 'Overview of ligand-receptor binding and second messenger amplification.',
    importantExplanations: [
      'Extracellular ligands bind transmembrane receptors to trigger intracellular cascades.',
    ],
    explanatoryWordingNotes: [],
    keyPoints: ['Cyclic AMP acts as a second messenger amplifying intracellular signals.'],
    definitions: [],
    formulas: [],
    processes: [],
    comparisons: [],
    examples: [],
    sourceEvidenceExcerpts: [
      'Cells communicate using extracellular ligands that bind to specific transmembrane receptors.',
    ],
    insufficientContent: false,
  });
}

function makeValidConsolidationResponse() {
  return JSON.stringify({
    mainSubject: 'Cell Signaling',
    overview: 'Cells coordinate responses via ligand-receptor binding and cyclic AMP amplification.',
    centralIdeas: ['Transmembrane receptors convert extracellular signals into intracellular cascades.'],
    conceptRelationships: [],
    majorConclusions: ['Second messengers amplify signal transduction rapidly.'],
    revisionPoints: ['Remember cAMP as a primary second messenger.'],
  });
}

test('computeBackoffDelayMs and parseRetryAfterMs honor Retry-After headers and exponential jitter', () => {
  assert.equal(parseRetryAfterMs('3'), 3000);
  assert.equal(parseRetryAfterMs(5), 5000);
  const now = Date.parse('2026-11-29T10:00:00.000Z');
  assert.equal(parseRetryAfterMs('Sun, 29 Nov 2026 10:00:04 GMT', now), 4000);

  const retryAfterDelay = computeBackoffDelayMs({
    attempt: 1,
    baseDelayMs: 200,
    maxDelayMs: 8000,
    retryAfterMs: 2500,
    random: () => 0.5,
  });
  assert.equal(retryAfterDelay, 2575);

  const expDelay = computeBackoffDelayMs({
    attempt: 2,
    baseDelayMs: 200,
    maxDelayMs: 8000,
    random: () => 1,
  });
  assert.equal(expDelay, 400);
});

for (const status of [429, 500, 502, 503, 504] as const) {
  test(`executeWithGeminiRetry retries transient HTTP ${status} and succeeds on recovery`, async () => {
    let attempts = 0;
    const diagnostics: GeminiDiagnosticEvent[] = [];

    const { result, attempts: totalAttempts } = await executeWithGeminiRetry(
      async () => {
        attempts += 1;
        if (attempts < 2) {
          const err = new Error(`Upstream HTTP ${status} error`) as Error & {
            status?: number;
            headers?: Record<string, string>;
          };
          err.status = status;
          err.headers = { 'retry-after': '0' };
          throw err;
        }
        return 'recovered-ok';
      },
      {
        maxRetries: 2,
        baseDelayMs: 10,
        maxDelayMs: 30,
        sleep: async () => undefined,
        onDiagnostic: (evt) => diagnostics.push(evt),
        operation: 'summary_section',
        userId: 'student-retry-test',
        model: 'gemini-4-hydrogen',
      },
    );

    assert.equal(result, 'recovered-ok');
    assert.equal(totalAttempts, 2);
    assert.equal(diagnostics.length, 2);
    assert.equal(diagnostics[0].outcome, 'retrying');
    assert.equal(diagnostics[0].statusCode, status);
    assert.equal(diagnostics[1].outcome, 'success');
    assert.ok(!diagnostics[0].userIdHash.includes('student-retry-test'));
  });
}

test('executeWithGeminiRetry retries transient network fetch errors and enforces bounded exhaustion without key/PDF leakage', async () => {
  let attempts = 0;
  const diagnostics: GeminiDiagnosticEvent[] = [];

  await assert.rejects(
    () =>
      executeWithGeminiRetry(
        async () => {
          attempts += 1;
          throw new Error('fetch failed ECONNRESET while using AIzaSyTestFakeSecretKey1234567890');
        },
        {
          maxRetries: 2,
          baseDelayMs: 5,
          maxDelayMs: 20,
          sleep: async () => undefined,
          onDiagnostic: (evt) => diagnostics.push(evt),
          operation: 'verify',
          userId: 'student-leak-check',
        },
      ),
    (err: unknown) => err instanceof Error && /fetch failed/i.test(err.message),
  );

  assert.equal(attempts, 3);
  assert.equal(diagnostics.length, 3);
  assert.equal(diagnostics[2].outcome, 'failed');

  // Verify summarizePdfWithGemini sanitizes upstream errors & keys and excludes PDF text
  await assert.rejects(
    () =>
      summarizePdfWithGemini(
        {
          userId: 'student-secret-sanitization',
          documentId: 'doc-secret',
          documentTitle: 'Secret Test',
          courseCode: 'BIO 101',
          courseName: 'Biology',
          pages: makeSamplePages(),
          config: {
            format: 'quick',
            length: 'short',
            targetSectionId: 'all',
            includeDefinitions: true,
            includeFormulas: true,
            includeExamples: true,
            includeRevisionPoints: true,
          },
        },
        {
          usageLedger: new SessionUsageLedger(),
          maxRetries: 1,
          retryBaseDelayMs: 5,
          retryMaxDelayMs: 10,
          onDiagnostic: (evt) => diagnostics.push(evt),
          invoker: async () => {
            throw new Error(
              '503 Service Unavailable Bearer super-secret-token AIzaSyAnotherSecretKeyValue1234567890',
            );
          },
        },
      ),
    (err: unknown) =>
      err instanceof GeminiServiceError &&
      !err.message.includes('AIzaSy') &&
      !err.message.includes('super-secret-token') &&
      !err.message.includes('extracellular ligands'),
  );
});

for (const status of [400, 401, 403, 422] as const) {
  test(`executeWithGeminiRetry does NOT retry permanent HTTP ${status} errors`, async () => {
    let attempts = 0;
    await assert.rejects(
      () =>
        executeWithGeminiRetry(
          async () => {
            attempts += 1;
            const err = new Error(`Permanent client error ${status}`) as Error & { status?: number };
            err.status = status;
            throw err;
          },
          {
            maxRetries: 3,
            baseDelayMs: 5,
            sleep: async () => undefined,
            onDiagnostic: () => undefined,
          },
        ),
      (err: unknown) => err instanceof Error,
    );
    assert.equal(attempts, 1);
  });
}

test('executeWithGeminiRetry aborts slow calls via AbortController and throws 504 TIMEOUT', async () => {
  let observedAbort = false;
  await assert.rejects(
    () =>
      executeWithGeminiRetry(
        ({ signal }) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => {
              observedAbort = true;
              reject(new Error('Aborted by timeout controller'));
            });
          }),
        {
          maxRetries: 0,
          timeoutMs: 100,
          onDiagnostic: () => undefined,
        },
      ),
    (err: unknown) =>
      err instanceof Error &&
      (err as { statusCode?: number; code?: string }).statusCode === 504 &&
      (err as { code?: string }).code === 'TIMEOUT',
  );
  assert.equal(observedAbort, true);
});

test('Express HTTP server enforces server-side identity (blocks body.userId spoofing), 401 Bearer rejection, invalid env 500, concurrent quota lock, and separate verification vs summary quotas', async () => {
  const ledger = new SessionUsageLedger();
  const app = await createExamForgeApp({
    enableVite: false,
    usageLedger: ledger,
    env: {
      EXAMFORGE_MAX_MONTHLY_VERIFICATIONS: '1',
      EXAMFORGE_MAX_MONTHLY_SUMMARIES: '1',
      EXAMFORGE_MAX_SUMMARY_SECTIONS: '15',
      EXAMFORGE_MAX_SUMMARY_OUTPUT_TOKENS: '8000',
    },
    serviceOverrides: {
      summaryInvoker: async () => ({ text: makeValidSectionResponse(), inputTokens: 100, outputTokens: 80 }),
      summaryConsolidationInvoker: async () => ({
        text: makeValidConsolidationResponse(),
        inputTokens: 90,
        outputTokens: 60,
      }),
      verifyInvoker: async () => ({
        text: JSON.stringify({
          results: [
            {
              questionId: 'q-1',
              status: 'VERIFIED',
              summary: 'Confirmed directly on page 1.',
              warnings: [],
              evidencePageNumbers: [1],
              evidenceExcerpt:
                'Cells communicate using extracellular ligands that bind to specific transmembrane receptors.',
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
        inputTokens: 80,
        outputTokens: 50,
      }),
      maxRetries: 0,
    },
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. GET /api/usage sets HttpOnly cookie and returns 1 verification / 1 summary limit
    const usageRes = await fetch(`${baseUrl}/api/usage`);
    assert.equal(usageRes.status, 200);
    const setCookieHeader = usageRes.headers.get('set-cookie') ?? '';
    assert.match(setCookieHeader, /ef_guest_session=/);
    const cookiePair = setCookieHeader.split(';')[0];
    const usageJson = (await usageRes.json()) as {
      limits: { maxMonthlySummaries: number; maxMonthlyVerifications: number };
      usage: { summariesRemaining: number; verificationsRemaining: number };
    };
    assert.equal(usageJson.limits.maxMonthlySummaries, 1);
    assert.equal(usageJson.limits.maxMonthlyVerifications, 1);
    assert.equal(usageJson.usage.summariesRemaining, 1);

    // 2. Forged Bearer token returns 401 AUTHENTICATION_FAILED
    const badAuthRes = await fetch(`${baseUrl}/api/usage`, {
      headers: { Authorization: 'Bearer fake-token' },
    });
    assert.equal(badAuthRes.status, 401);
    const badAuthJson = (await badAuthRes.json()) as { code: string };
    assert.equal(badAuthJson.code, 'AUTHENTICATION_FAILED');

    // 3. Concurrent requests at limit - 1 allow at most 1 success even if client spoofs different body.userId
    const makeSummaryReqBody = (spoofedUserId: string, docSuffix: string) =>
      JSON.stringify({
        userId: spoofedUserId,
        documentId: `doc-${docSuffix}`,
        documentTitle: 'Cell Signaling Notes',
        courseCode: 'BIO 201',
        courseName: 'Cell Biology',
        pages: makeSamplePages(),
        config: {
          format: 'quick',
          length: 'short',
          targetSectionId: 'all',
          includeDefinitions: true,
          includeFormulas: true,
          includeExamples: true,
          includeRevisionPoints: true,
        },
      });

    const [resA, resB] = await Promise.all([
      fetch(`${baseUrl}/api/summaries/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookiePair },
        body: makeSummaryReqBody('spoof-user-1', '1'),
      }),
      fetch(`${baseUrl}/api/summaries/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookiePair },
        body: makeSummaryReqBody('spoof-user-2', '2'),
      }),
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 429]);

    const makeVerifyBody = (spoofedUserId: string) =>
      JSON.stringify({
        userId: spoofedUserId,
        questionSetId: 'qs-verify-http',
        documentId: 'doc-1',
        documentTitle: 'Cell Signaling Notes',
        pages: makeSamplePages(),
        mode: 'set',
        objectiveQuestions: [
          {
            id: 'q-1',
            prompt: 'Which molecule acts as a second messenger?',
            options: [
              { key: 'A', text: 'Cyclic AMP' },
              { key: 'B', text: 'Glucose' },
              { key: 'C', text: 'Collagen' },
              { key: 'D', text: 'Keratin' },
            ],
            correctAnswer: 'A',
            explanation: 'Cyclic AMP amplifies intracellular cascades.',
            difficulty: 'Easy',
            topic: 'Signaling',
            sourcePageNumber: 1,
            sourcePageNumbers: [1],
            sourceDocumentId: 'doc-1',
            sourceDocumentName: 'Cell Signaling Notes',
            sourceExcerpt:
              'Cells communicate using extracellular ligands that bind to specific transmembrane receptors.',
          },
        ],
        theoryQuestions: [],
      });

    // 4. Exhausting summaries still allows independent verification quota!
    const verifyRes = await fetch(`${baseUrl}/api/exams/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookiePair },
      body: makeVerifyBody('spoof-user-999'),
    });
    assert.equal(verifyRes.status, 200);

    // Second verification exceeds maxMonthlyVerifications=1 -> 429
    const verifyBlockedRes = await fetch(`${baseUrl}/api/exams/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookiePair },
      body: makeVerifyBody('spoof-user-another'),
    });
    assert.equal(verifyBlockedRes.status, 429);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // 5. Invalid env config yields HTTP 500 INVALID_USAGE_CONFIG
  const brokenConfigApp = await createExamForgeApp({
    enableVite: false,
    env: { EXAMFORGE_MAX_MONTHLY_SUMMARIES: '0' },
  });
  const brokenServer = brokenConfigApp.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => brokenServer.once('listening', resolve));
  const brokenPort = (brokenServer.address() as AddressInfo).port;
  try {
    const res = await fetch(`http://127.0.0.1:${brokenPort}/api/limits`);
    assert.equal(res.status, 500);
    const json = (await res.json()) as { code: string; envKey: string };
    assert.equal(json.code, 'INVALID_USAGE_CONFIG');
    assert.equal(json.envKey, 'EXAMFORGE_MAX_MONTHLY_SUMMARIES');
  } finally {
    await new Promise<void>((resolve) => brokenServer.close(() => resolve()));
  }
});

test('[Mocked Firestore] FirestoreUsageRepository enforces transactional concurrency, separate counters, UTC rollover, and error surfacing', async () => {
  const store = new Map<string, ServerMonthlyUsageRecord>();
  let currentNow = new Date('2026-11-29T12:00:00.000Z');
  let txQueue: Promise<unknown> = Promise.resolve();
  let forceTxFailure = false;

  const mockedClient: FirestoreUsageClientLike = {
    doc(collectionPath: string, docId: string): FirestoreDocRefLike<ServerMonthlyUsageRecord> {
      return { id: docId, path: `${collectionPath}/${docId}` };
    },
    runTransaction<T>(fn: (tx: Parameters<FirestoreUsageClientLike['runTransaction']>[0] extends (tx: infer Tx) => Promise<unknown> ? Tx : never) => Promise<T>): Promise<T> {
      // Serialize concurrent transactions like Firestore optimistic concurrency control
      const next = txQueue.then(async () => {
        if (forceTxFailure) {
          throw new Error('Firestore transaction aborted');
        }
        const pendingWrites = new Map<string, ServerMonthlyUsageRecord>();
        const result = await fn({
          async get(ref) {
            const val = store.get(ref.path);
            return {
              exists: Boolean(val),
              data: () => (val ? { ...val } : undefined) as never,
            };
          },
          set(ref, data) {
            pendingWrites.set(ref.path, { ...(data as unknown as ServerMonthlyUsageRecord) });
          },
        });
        for (const [k, v] of pendingWrites.entries()) {
          store.set(k, v);
        }
        return result;
      });
      txQueue = next.catch(() => undefined);
      return next;
    },
  };

  const repo = new FirestoreUsageRepository(mockedClient, {
    nowProvider: () => currentNow,
  });

  // Concurrent check+increment at limit - 1 (maxMonthlyLimit = 1): only 1 allowed
  const [c1, c2] = await Promise.all([
    repo.reserveAndCommit({ userId: 'uid-1', kind: 'summary', maxMonthlyLimit: 1 }),
    repo.reserveAndCommit({ userId: 'uid-1', kind: 'summary', maxMonthlyLimit: 1 }),
  ]);
  assert.equal([c1.allowed, c2.allowed].filter(Boolean).length, 1);

  // Separate verification counter remains independent
  const v1 = await repo.reserveAndCommit({
    userId: 'uid-1',
    kind: 'verification',
    maxMonthlyLimit: 100,
  });
  assert.equal(v1.allowed, true);
  assert.equal(v1.record.summariesUsed, 1);
  assert.equal(v1.record.verificationsUsed, 1);

  // UTC calendar-month rollover resets counters in new document key
  currentNow = new Date('2026-12-01T00:01:00.000Z');
  const decUsage = await repo.getMonthlyUsage('uid-1');
  assert.equal(decUsage.monthKey, '2026-12');
  assert.equal(decUsage.summariesUsed, 0);
  assert.equal(decUsage.verificationsUsed, 0);

  // Firestore failure surfaces UsagePersistenceError
  forceTxFailure = true;
  await assert.rejects(
    () => repo.getMonthlyUsage('uid-1'),
    (err: unknown) => err instanceof UsagePersistenceError && err.code === 'USAGE_PERSISTENCE_ERROR',
  );
});

test('POST /api/summaries/generate streams SSE progress and result events when Accept includes text/event-stream', async () => {
  const app = await createExamForgeApp({
    enableVite: false,
    serviceOverrides: {
      summaryInvoker: async () => ({ text: makeValidSectionResponse() }),
      summaryConsolidationInvoker: async () => ({ text: makeValidConsolidationResponse() }),
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const port = (server.address() as AddressInfo).port;

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/summaries/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify({
        userId: 'sse-student-1',
        documentId: 'doc-sse-1',
        documentTitle: 'Cell Signaling Notes',
        sourceFileName: 'CellSignaling.pdf',
        courseCode: 'BIO 202',
        courseName: 'Cell Biology',
        pages: makeSamplePages(),
        config: {
          format: 'quick',
          length: 'short',
          targetSectionId: 'all',
          includeDefinitions: true,
          includeFormulas: true,
          includeExamples: true,
          includeRevisionPoints: true,
        },
      }),
    });

    assert.equal(res.status, 200);
    assert.ok((res.headers.get('content-type') ?? '').includes('text/event-stream'));
    const bodyText = await res.text();
    assert.ok(bodyText.includes('event: progress'));
    assert.ok(bodyText.includes('event: result'));
    assert.ok(bodyText.includes('"stage":"completed"'));
    assert.ok(bodyText.includes('Cell Signaling'));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('GET /api/gemini/models requires admin access and returns 503 MISSING_API_KEY cleanly when GEMINI_API_KEY is absent', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = '';
  const app = await createExamForgeApp({
    enableVite: false,
    env: { EXAMFORGE_ADMIN_TOKEN: 'admin-probe-secret-token' },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const port = (server.address() as AddressInfo).port;

  try {
    const unauthRes = await fetch(`http://127.0.0.1:${port}/api/gemini/models`);
    assert.equal(unauthRes.status, 401);

    const wrongTokenRes = await fetch(`http://127.0.0.1:${port}/api/gemini/models`, {
      headers: { 'X-Admin-Token': 'wrong-admin-secret-token' },
    });
    assert.equal(wrongTokenRes.status, 403);

    const res = await fetch(`http://127.0.0.1:${port}/api/gemini/models`, {
      headers: { 'X-Admin-Token': 'admin-probe-secret-token' },
    });
    assert.equal(res.status, 503);
    const json = (await res.json()) as { code: string; error: string };
    assert.equal(json.code, 'MISSING_API_KEY');
    assert.ok(!json.error.includes('AIza'));
  } finally {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Express production hardening: sets trust proxy, security headers, strict CORS allowlist (including Netlify), and JSON 404 on unknown /api routes', async () => {
  const app = await createExamForgeApp({
    enableVite: false,
    env: {
      ALLOWED_ORIGIN: 'https://examforge01.netlify.app',
    },
  });
  assert.equal(app.get('trust proxy'), 1);

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Unknown /api/* route must return JSON 404, never SPA HTML
    const notFoundRes = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(notFoundRes.status, 404);
    assert.equal(notFoundRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(notFoundRes.headers.get('x-powered-by'), null);
    const notFoundJson = (await notFoundRes.json()) as { code: string };
    assert.equal(notFoundJson.code, 'NOT_FOUND');

    // Allowed Netlify origin receives exact origin + credentials (never *)
    const allowedPreflight = await fetch(`${baseUrl}/api/health`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://examforge01.netlify.app' },
    });
    assert.equal(allowedPreflight.status, 204);
    assert.equal(
      allowedPreflight.headers.get('access-control-allow-origin'),
      'https://examforge01.netlify.app',
    );
    assert.equal(allowedPreflight.headers.get('access-control-allow-credentials'), 'true');

    const allowedGet = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://examforge01.netlify.app' },
    });
    assert.equal(allowedGet.status, 200);
    assert.equal(
      allowedGet.headers.get('access-control-allow-origin'),
      'https://examforge01.netlify.app',
    );

    // Disallowed origin preflight and POST both return 403 CORS_FORBIDDEN
    const blockedPreflight = await fetch(`${baseUrl}/api/health`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil-site.example.org' },
    });
    assert.equal(blockedPreflight.status, 403);

    const blockedPost = await fetch(`${baseUrl}/api/documents/validate-upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil-site.example.org',
      },
      body: JSON.stringify({ fileSizeBytes: 1024, currentMonthlyUploads: 0 }),
    });
    assert.equal(blockedPost.status, 403);
    const blockedJson = (await blockedPost.json()) as { code: string };
    assert.equal(blockedJson.code, 'CORS_FORBIDDEN');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('resolveApiUrl keeps relative paths when VITE_API_BASE_URL is unset and resolves valid HTTPS backend origins cleanly', async () => {
  const { resolveApiUrl } = await import('../../src/services/api/examApi');
  assert.equal(resolveApiUrl('/api/health', ''), '/api/health');
  assert.equal(resolveApiUrl('/api/health', undefined), '/api/health');
  assert.equal(
    resolveApiUrl('/api/summaries/generate', 'https://backend.example.org/'),
    'https://backend.example.org/api/summaries/generate',
  );
  assert.equal(resolveApiUrl('/api/health', 'javascript:alert(1)'), '/api/health');
});
