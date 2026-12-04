import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { App } from 'firebase-admin/app';
import { createExamForgeApp } from '../../server';
import { SessionUsageLedger } from './costTracker';
import {
  adaptAdminFirestoreToUsageClient,
  getFirebaseAdminReadiness,
  getFirebaseFirestoreUsageClient,
  resetFirebaseAdminCacheForTests,
  type FirebaseAdminSdkAdapter,
} from './firebaseAdmin';
import {
  FirestoreUsageRepository,
  UsagePersistenceError,
  type FirestoreDocRefLike,
  type FirestoreTransactionLike,
  type FirestoreUsageClientLike,
} from './usageRepository';

interface MockFirestoreController {
  client: FirestoreUsageClientLike;
  store: Map<string, Record<string, unknown>>;
  setFailTransactions: (shouldFail: boolean, message?: string) => void;
  setVerifyConnectionResult: (ok: boolean | 'throw') => void;
  getTransactionCount: () => number;
}

function createMockFirestore(
  sharedStore: Map<string, Record<string, unknown>> = new Map(),
): MockFirestoreController {
  let queue: Promise<unknown> = Promise.resolve();
  let failTxMessage: string | null = null;
  let verifyOverride: boolean | 'throw' | null = null;
  let transactionCount = 0;

  const client: FirestoreUsageClientLike = {
    doc(collectionPath: string, docId: string): FirestoreDocRefLike {
      return { id: docId, path: `${collectionPath}/${docId}` };
    },
    runTransaction<T>(fn: (tx: FirestoreTransactionLike) => Promise<T>): Promise<T> {
      transactionCount += 1;
      const next = queue.then(async () => {
        if (failTxMessage) {
          throw new Error(failTxMessage);
        }
        const pendingWrites = new Map<string, Record<string, unknown>>();
        const result = await fn({
          async get(ref) {
            const val = sharedStore.get(ref.path);
            return {
              exists: Boolean(val),
              data: () => (val ? { ...val } : undefined) as never,
            };
          },
          set(ref, data, options) {
            const incoming = { ...(data as Record<string, unknown>) };
            if (options?.merge) {
              const base = pendingWrites.get(ref.path) ?? sharedStore.get(ref.path) ?? {};
              pendingWrites.set(ref.path, { ...base, ...incoming });
            } else {
              pendingWrites.set(ref.path, incoming);
            }
          },
        });
        for (const [k, v] of pendingWrites.entries()) {
          sharedStore.set(k, v);
        }
        return result;
      });
      queue = next.catch(() => undefined);
      return next;
    },
    async verifyConnection(): Promise<boolean> {
      if (verifyOverride === 'throw') {
        throw new Error('Firestore probe unreachable');
      }
      if (typeof verifyOverride === 'boolean') {
        return verifyOverride;
      }
      return !failTxMessage;
    },
  };

  return {
    client,
    store: sharedStore,
    setFailTransactions(shouldFail: boolean, message = 'Firestore permission denied AIzaSyFakeKey987654321098765') {
      failTxMessage = shouldFail ? message : null;
    },
    setVerifyConnectionResult(ok: boolean | 'throw') {
      verifyOverride = ok;
    },
    getTransactionCount: () => transactionCount,
  };
}

function createMockFirebaseSdkWithFirestore(
  tokenMap: Record<string, string>,
  firestoreClient?: FirestoreUsageClientLike,
  options: { throwOnGetFirestore?: boolean } = {},
): {
  sdk: FirebaseAdminSdkAdapter;
  getInitCount: () => number;
} {
  let initCount = 0;
  const mockApps: App[] = [];

  const sdk: FirebaseAdminSdkAdapter = {
    cert() {
      return { getAccessToken: async () => ({ access_token: 'mock', expires_in: 3600 }) } as never;
    },
    getApps() {
      return mockApps;
    },
    initializeApp(_opts, name) {
      initCount += 1;
      const app = { name: name ?? '[DEFAULT]', options: {} } as unknown as App;
      mockApps.push(app);
      return app;
    },
    getAuth() {
      return {
        async verifyIdToken(idToken: string) {
          const uid = tokenMap[idToken];
          if (!uid) {
            throw new Error('Invalid Firebase token');
          }
          return { uid } as never;
        },
      };
    },
    ...(options.throwOnGetFirestore
      ? {
          getFirestore() {
            throw new Error('Firestore init error');
          },
        }
      : firestoreClient
        ? {
            getFirestore() {
              return firestoreClient;
            },
          }
        : {}),
  };

  return { sdk, getInitCount: () => initCount };
}

function makeSamplePages() {
  return [
    {
      pageNumber: 1,
      text: [
        'Chapter 1: Cell Signaling and Bioenergetics.',
        'Cells communicate using extracellular ligands binding specific transmembrane receptors.',
        'Cyclic AMP acts as a classic intracellular second messenger.',
        'Mitochondria synthesize ATP via oxidative phosphorylation across the inner membrane.',
        'Glycolysis converts glucose into pyruvate in the cytosol yielding net ATP.',
      ].join(' '),
      characterCount: 380,
      wordCount: 52,
      hasExtractableText: true,
    },
  ];
}

function makeObjBody(docSuffix = '1', overrides: Record<string, unknown> = {}) {
  return {
    userId: 'spoofed-client-user',
    documentId: `doc-obj-${docSuffix}`,
    documentTitle: 'Cell Signaling Notes',
    sourceFileName: 'CellSignaling.pdf',
    courseCode: 'BIO 201',
    courseName: 'Cell Biology',
    pages: makeSamplePages(),
    config: {
      questionCount: 5,
      difficulty: 'Easy',
      questionStyle: 'Recall',
      includeExplanations: true,
      includeSourcePageReferences: true,
    },
    ...overrides,
  };
}

function makeObjInvokerResponse() {
  return JSON.stringify({
    questions: [
      {
        prompt: 'Which organelle synthesizes ATP via oxidative phosphorylation?',
        options: [
          { key: 'A', text: 'Mitochondria' },
          { key: 'B', text: 'Golgi apparatus' },
          { key: 'C', text: 'Lysosome' },
          { key: 'D', text: 'Ribosome' },
        ],
        correctAnswer: 'A',
        explanation: 'Mitochondria synthesize ATP via oxidative phosphorylation.',
        difficulty: 'Easy',
        topic: 'Bioenergetics',
        sourcePageNumber: 1,
        sourceExcerpt: 'Mitochondria synthesize ATP via oxidative phosphorylation across the inner membrane.',
      },
      {
        prompt: 'Where does glycolysis convert glucose into pyruvate?',
        options: [
          { key: 'A', text: 'Nucleus' },
          { key: 'B', text: 'Cytosol' },
          { key: 'C', text: 'Mitochondrial matrix' },
          { key: 'D', text: 'Peroxisome' },
        ],
        correctAnswer: 'B',
        explanation: 'Glycolysis converts glucose into pyruvate in the cytosol.',
        difficulty: 'Easy',
        topic: 'Glycolysis',
        sourcePageNumber: 1,
        sourceExcerpt: 'Glycolysis converts glucose into pyruvate in the cytosol yielding net ATP.',
      },
      {
        prompt: 'What molecule acts as a classic intracellular second messenger?',
        options: [
          { key: 'A', text: 'Collagen' },
          { key: 'B', text: 'Keratin' },
          { key: 'C', text: 'Cyclic AMP' },
          { key: 'D', text: 'Cellulose' },
        ],
        correctAnswer: 'C',
        explanation: 'Cyclic AMP acts as a classic intracellular second messenger.',
        difficulty: 'Easy',
        topic: 'Cell Signaling',
        sourcePageNumber: 1,
        sourceExcerpt: 'Cyclic AMP acts as a classic intracellular second messenger.',
      },
      {
        prompt: 'What binds to transmembrane receptors to initiate signaling?',
        options: [
          { key: 'A', text: 'Chromosomes' },
          { key: 'B', text: 'Extracellular ligands' },
          { key: 'C', text: 'Centrioles' },
          { key: 'D', text: 'Histones' },
        ],
        correctAnswer: 'B',
        explanation: 'Extracellular ligands bind transmembrane receptors.',
        difficulty: 'Easy',
        topic: 'Receptors',
        sourcePageNumber: 1,
        sourceExcerpt: 'Cells communicate using extracellular ligands binding specific transmembrane receptors.',
      },
      {
        prompt: 'What product is formed from glucose during glycolysis in the cytosol?',
        options: [
          { key: 'A', text: 'Urea' },
          { key: 'B', text: 'Ethanol' },
          { key: 'C', text: 'Lactose' },
          { key: 'D', text: 'Pyruvate' },
        ],
        correctAnswer: 'D',
        explanation: 'Glycolysis converts glucose into pyruvate in the cytosol.',
        difficulty: 'Easy',
        topic: 'Metabolism',
        sourcePageNumber: 1,
        sourceExcerpt: 'Glycolysis converts glucose into pyruvate in the cytosol yielding net ATP.',
      },
    ],
  });
}

function makeTheoryBody(docSuffix = '1') {
  return {
    userId: 'spoofed-theory-user',
    documentId: `doc-theory-${docSuffix}`,
    documentTitle: 'Cell Signaling Notes',
    sourceFileName: 'CellSignaling.pdf',
    courseCode: 'BIO 201',
    courseName: 'Cell Biology',
    pages: makeSamplePages(),
    config: {
      format: 'short_answer',
      questionCount: 1,
      difficulty: 'Medium',
    },
  };
}

function makeTheoryInvokerResponse() {
  return JSON.stringify({
    topics: ['Cell Signaling'],
    questions: [
      {
        questionType: 'short_answer',
        prompt: 'Explain the role of cyclic AMP in intracellular cell signaling.',
        difficulty: 'Medium',
        topic: 'Cell Signaling',
        marks: 4,
        modelAnswer: 'Cyclic AMP acts as a classic intracellular second messenger after extracellular ligands bind transmembrane receptors.',
        keyPoints: [
          'Extracellular ligands bind specific transmembrane receptors.',
          'Cyclic AMP functions as an intracellular second messenger.',
        ],
        markingGuide: [
          { criterion: 'Identifies extracellular ligand binding to transmembrane receptors', marks: 2 },
          { criterion: 'Identifies cyclic AMP as an intracellular second messenger', marks: 2 },
        ],
        sourcePageNumbers: [1],
        sourceExcerpt: 'Cyclic AMP acts as a classic intracellular second messenger.',
        supportStatus: 'fully_supported',
      },
    ],
  });
}

function makeVerifyBody(docSuffix = '1') {
  return {
    userId: 'spoofed-verify-user',
    questionSetId: `qs-verify-${docSuffix}`,
    documentId: `doc-verify-${docSuffix}`,
    documentTitle: 'Cell Signaling Notes',
    pages: makeSamplePages(),
    mode: 'set',
    objectiveQuestions: [
      {
        id: 'q-verify-1',
        prompt: 'Which molecule acts as a classic intracellular second messenger?',
        options: [
          { key: 'A', text: 'Cyclic AMP' },
          { key: 'B', text: 'Glucose' },
          { key: 'C', text: 'Collagen' },
          { key: 'D', text: 'Keratin' },
        ],
        correctAnswer: 'A',
        explanation: 'Cyclic AMP acts as a second messenger.',
        difficulty: 'Easy',
        topic: 'Cell Signaling',
        sourcePageNumber: 1,
        sourcePageNumbers: [1],
        sourceDocumentId: `doc-verify-${docSuffix}`,
        sourceDocumentName: 'Cell Signaling Notes',
        sourceExcerpt: 'Cyclic AMP acts as a classic intracellular second messenger.',
      },
    ],
    theoryQuestions: [],
  };
}

function makeVerifyInvokerResponse() {
  return JSON.stringify({
    results: [
      {
        questionId: 'q-verify-1',
        status: 'VERIFIED',
        summary: 'Supported directly on page 1.',
        warnings: [],
        evidencePageNumbers: [1],
        evidenceExcerpt: 'Cyclic AMP acts as a classic intracellular second messenger.',
        objChecks: {
          answerSupportedBySource: true,
          explanationAgreesWithAnswer: true,
          singleDefensibleAnswer: true,
          multiplePotentiallyCorrect: false,
          introducesUnsupportedInfo: false,
        },
      },
    ],
  });
}

function makeSummaryBody(docSuffix = '1') {
  return {
    userId: 'spoofed-summary-user',
    documentId: `doc-sum-${docSuffix}`,
    documentTitle: 'Cell Signaling Notes',
    sourceFileName: 'CellSignaling.pdf',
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
  };
}

function makeSummarySectionResponse() {
  return JSON.stringify({
    heading: 'Chapter 1: Cell Signaling and Bioenergetics',
    pageNumbers: [1],
    sectionOverview: 'Overview of receptor-ligand binding and mitochondrial ATP synthesis.',
    importantExplanations: ['Extracellular ligands bind transmembrane receptors.'],
    explanatoryWordingNotes: [],
    keyPoints: ['Cyclic AMP is an intracellular second messenger.'],
    definitions: [],
    formulas: [],
    processes: [],
    comparisons: [],
    examples: [],
    sourceEvidenceExcerpts: [
      'Cells communicate using extracellular ligands binding specific transmembrane receptors.',
    ],
    insufficientContent: false,
  });
}

function makeSummaryConsolidationResponse() {
  return JSON.stringify({
    mainSubject: 'Cell Signaling and Bioenergetics',
    overview: 'Ligands bind receptors and cAMP transmits intracellular signals while mitochondria generate ATP.',
    centralIdeas: ['Cyclic AMP acts as an intracellular second messenger.'],
    conceptRelationships: [],
    majorConclusions: ['Mitochondria produce ATP via oxidative phosphorylation.'],
    revisionPoints: ['Glycolysis converts glucose into pyruvate in the cytosol.'],
  });
}

const VALID_FIREBASE_ENV_WITHOUT_BUCKET = {
  FIREBASE_PROJECT_ID: 'examforge-phase3-test',
  FIREBASE_CLIENT_EMAIL: 'admin@examforge-phase3-test.iam.gserviceaccount.com',
  FIREBASE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nMOCKKEY\\n-----END PRIVATE KEY-----',
  EXAMFORGE_MAX_MONTHLY_GENERATIONS: '5',
  EXAMFORGE_MAX_MONTHLY_VERIFICATIONS: '5',
  EXAMFORGE_MAX_MONTHLY_SUMMARIES: '5',
  EXAMFORGE_MAX_SUMMARY_SECTIONS: '15',
  EXAMFORGE_MAX_SUMMARY_OUTPUT_TOKENS: '8000',
};

test('1 & 2. Admin Firestore initializes once without Storage bucket, handles missing/broken init safely, and reports persistenceMode: session_only', async () => {
  resetFirebaseAdminCacheForTests();
  const fsMock = createMockFirestore();
  const { sdk, getInitCount } = createMockFirebaseSdkWithFirestore(
    { 'tok-1': 'uid-1' },
    fsMock.client,
  );

  // No FIREBASE_STORAGE_BUCKET required
  const readiness = getFirebaseAdminReadiness({ env: VALID_FIREBASE_ENV_WITHOUT_BUCKET, sdk });
  assert.equal(readiness.configured, true);
  assert.equal(readiness.initialized, true);
  assert.equal(readiness.firestoreInitialized, true);
  assert.equal(readiness.storageBucket, null);
  assert.equal(readiness.persistenceMode, 'session_only');
  assert.equal(getInitCount(), 1);

  const client = getFirebaseFirestoreUsageClient({ env: VALID_FIREBASE_ENV_WITHOUT_BUCKET, sdk });
  assert.ok(client);
  assert.equal(getInitCount(), 1); // Reuses existing app

  // Firestore init throwing must NOT crash app readiness
  const { sdk: brokenFsSdk } = createMockFirebaseSdkWithFirestore(
    { 'tok-1': 'uid-1' },
    undefined,
    { throwOnGetFirestore: true },
  );
  const brokenReadiness = getFirebaseAdminReadiness({
    env: VALID_FIREBASE_ENV_WITHOUT_BUCKET,
    sdk: brokenFsSdk,
  });
  assert.equal(brokenReadiness.initialized, true);
  assert.equal(brokenReadiness.firestoreInitialized, false);
  assert.equal(getFirebaseFirestoreUsageClient({ env: VALID_FIREBASE_ENV_WITHOUT_BUCKET, sdk: brokenFsSdk }), null);

  // Missing Firebase config returns unconfigured cleanly
  const missingReadiness = getFirebaseAdminReadiness({ env: {} });
  assert.equal(missingReadiness.configured, false);
  assert.equal(missingReadiness.firestoreInitialized, false);
  assert.equal(getFirebaseFirestoreUsageClient({ env: {} }), null);
});

test('3, 4, 5, 6 & 7. Authenticated OBJ, Theory, Verification (including rollback), and Summary (JSON & SSE) persist to Firestore while Guest uses SessionUsageLedger', async () => {
  const fsMock = createMockFirestore();
  const { sdk } = createMockFirebaseSdkWithFirestore(
    { 'tok-alice': 'firebase-uid-alice' },
    fsMock.client,
  );
  const ledger = new SessionUsageLedger();
  const fixedNow = new Date('2026-12-02T14:00:00.000Z');
  let failVerify = false;

  const app = await createExamForgeApp({
    enableVite: false,
    usageLedger: ledger,
    firebaseAdminSdk: sdk,
    env: VALID_FIREBASE_ENV_WITHOUT_BUCKET,
    serviceOverrides: {
      objInvoker: async () => ({ text: makeObjInvokerResponse(), inputTokens: 120, outputTokens: 80 }),
      theoryInvoker: async () => ({ text: makeTheoryInvokerResponse(), inputTokens: 140, outputTokens: 90 }),
      verifyInvoker: async () => {
        if (failVerify) throw new Error('400 Bad verify upstream');
        return { text: makeVerifyInvokerResponse(), inputTokens: 90, outputTokens: 50 };
      },
      summaryInvoker: async () => ({ text: makeSummarySectionResponse(), inputTokens: 150, outputTokens: 100 }),
      summaryConsolidationInvoker: async () => ({
        text: makeSummaryConsolidationResponse(),
        inputTokens: 100,
        outputTokens: 70,
      }),
      maxRetries: 0,
      nowProvider: () => fixedNow,
    },
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // Health & Limits show usageTrackingConnected: true
    const healthJson = (await (await fetch(`${baseUrl}/api/health`)).json()) as {
      usageTrackingConnected: boolean;
      persistenceMode: string;
    };
    assert.equal(healthJson.usageTrackingConnected, true);
    assert.equal(healthJson.persistenceMode, 'session_only');

    const limitsJson = (await (await fetch(`${baseUrl}/api/limits`)).json()) as {
      usageTrackingConnected: boolean;
    };
    assert.equal(limitsJson.usageTrackingConnected, true);

    // 3. OBJ generation
    const objRes = await fetch(`${baseUrl}/api/exams/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-alice' },
      body: JSON.stringify(makeObjBody('1')),
    });
    assert.equal(objRes.status, 200);
    const objJson = (await objRes.json()) as {
      usage: { sessionGenerationsUsed: number; sessionSpendUsd: number; usageTrackingConnected: boolean };
    };
    assert.equal(objJson.usage.sessionGenerationsUsed, 1);
    assert.equal(objJson.usage.usageTrackingConnected, true);
    assert.ok(objJson.usage.sessionSpendUsd > 0);

    // 4. Theory generation (shares generationsUsed counter)
    const theoryRes = await fetch(`${baseUrl}/api/exams/generate-theory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-alice' },
      body: JSON.stringify(makeTheoryBody('1')),
    });
    assert.equal(theoryRes.status, 200);
    const theoryJson = (await theoryRes.json()) as {
      usage: { sessionGenerationsUsed: number; usageTrackingConnected: boolean };
    };
    assert.equal(theoryJson.usage.sessionGenerationsUsed, 2);
    assert.equal(theoryJson.usage.usageTrackingConnected, true);

    // 5a. Verification success
    const verifyRes = await fetch(`${baseUrl}/api/exams/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-alice' },
      body: JSON.stringify(makeVerifyBody('1')),
    });
    assert.equal(verifyRes.status, 200);
    const verifyJson = (await verifyRes.json()) as {
      usage: { sessionVerificationsUsed: number; usageTrackingConnected: boolean };
    };
    assert.equal(verifyJson.usage.sessionVerificationsUsed, 1);
    assert.equal(verifyJson.usage.usageTrackingConnected, true);

    // 5b. Failed verification rolls back reserved slot cleanly
    failVerify = true;
    const failedVerifyRes = await fetch(`${baseUrl}/api/exams/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-alice' },
      body: JSON.stringify(makeVerifyBody('2')),
    });
    assert.equal(failedVerifyRes.status, 200);
    const failedVerifyJson = (await failedVerifyRes.json()) as {
      overallStatus: string;
      usage: { sessionVerificationsUsed: number };
    };
    assert.equal(failedVerifyJson.overallStatus, 'failed');
    assert.equal(failedVerifyJson.usage.sessionVerificationsUsed, 1);
    failVerify = false;

    // 6a. Summary JSON
    const sumRes = await fetch(`${baseUrl}/api/summaries/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-alice' },
      body: JSON.stringify(makeSummaryBody('1')),
    });
    assert.equal(sumRes.status, 200);
    const sumJson = (await sumRes.json()) as {
      usage: { sessionSummariesUsed: number; usageTrackingConnected: boolean };
    };
    assert.equal(sumJson.usage.sessionSummariesUsed, 1);
    assert.equal(sumJson.usage.usageTrackingConnected, true);

    // 6b. Summary SSE stream
    const sseRes = await fetch(`${baseUrl}/api/summaries/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        Authorization: 'Bearer tok-alice',
      },
      body: JSON.stringify(makeSummaryBody('2')),
    });
    assert.equal(sseRes.status, 200);
    const sseBody = await sseRes.text();
    assert.ok(sseBody.includes('event: result'));
    assert.ok(sseBody.includes('"sessionSummariesUsed":2'));
    assert.ok(sseBody.includes('"usageTrackingConnected":true'));

    // Verify Alice's Firestore record vs empty SessionUsageLedger user counts
    const doc = fsMock.store.get('usageRecords/firebase-uid-alice_2026-12');
    assert.ok(doc);
    assert.equal(doc.generationsUsed, 2);
    assert.equal(doc.verificationsUsed, 1);
    assert.equal(doc.summariesUsed, 2);
    assert.equal(ledger.getUserGenerationCount('firebase-uid-alice', fixedNow), 0);

    // 7. Guest mode tracks usage in isolated guestUsageRecords (separate from Alice's usageRecords and SessionUsageLedger)
    const guestUsageRes = await fetch(`${baseUrl}/api/usage`);
    const guestCookie = (guestUsageRes.headers.get('set-cookie') ?? '').split(';')[0];
    const guestUsageJson = (await guestUsageRes.json()) as {
      sessionId: string;
      usageTrackingConnected: boolean;
    };
    assert.equal(guestUsageJson.usageTrackingConnected, true);
    assert.match(guestUsageJson.sessionId, /^guest_/);

    const guestObjRes = await fetch(`${baseUrl}/api/exams/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: guestCookie },
      body: JSON.stringify(makeObjBody('guest-1')),
    });
    assert.equal(guestObjRes.status, 200);
    const guestObjJson = (await guestObjRes.json()) as {
      usage: { sessionGenerationsUsed: number; usageTrackingConnected: boolean };
    };
    assert.equal(guestObjJson.usage.sessionGenerationsUsed, 1);
    assert.equal(guestObjJson.usage.usageTrackingConnected, true);
    assert.equal(
      fsMock.store.get(`guestUsageRecords/${guestUsageJson.sessionId}_2026-12`)?.generationsUsed,
      1,
    );
    assert.equal(ledger.getUserGenerationCount(guestUsageJson.sessionId, fixedNow), 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('8, 9, 10, 11 & 13. UTC rollover, Idempotency-Key non-duplication, concurrency at limit-1, restart persistence, and spoofing protection', async () => {
  const sharedStore = new Map<string, Record<string, unknown>>();
  const fsMock = createMockFirestore(sharedStore);
  const { sdk } = createMockFirebaseSdkWithFirestore(
    { 'tok-bob': 'firebase-uid-bob' },
    fsMock.client,
  );
  let clock = new Date('2026-11-30T23:59:58.000Z');

  // First server boot with limit = 2
  const app1 = await createExamForgeApp({
    enableVite: false,
    usageLedger: new SessionUsageLedger(),
    firebaseAdminSdk: sdk,
    env: {
      ...VALID_FIREBASE_ENV_WITHOUT_BUCKET,
      EXAMFORGE_MAX_MONTHLY_GENERATIONS: '2',
    },
    serviceOverrides: {
      objInvoker: async () => {
        // Advance clock across UTC midnight mid-request to test monthKey consistency on commit/release!
        clock = new Date('2026-12-01T00:00:02.000Z');
        return { text: makeObjInvokerResponse(), inputTokens: 80, outputTokens: 60 };
      },
      maxRetries: 0,
      nowProvider: () => clock,
    },
  });

  const server1 = app1.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server1.once('listening', resolve));
  const baseUrl1 = `http://127.0.0.1:${(server1.address() as AddressInfo).port}`;

  try {
    // 8. Start in 2026-11; reserve happens in 2026-11, invoker advances clock to 2026-12, commit still targets 2026-11
    const novRes = await fetch(`${baseUrl1}/api/exams/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-bob',
        'Idempotency-Key': 'idem-nov-1',
      },
      body: JSON.stringify(makeObjBody('nov-1')),
    });
    assert.equal(novRes.status, 200);
    assert.equal(sharedStore.get('usageRecords/firebase-uid-bob_2026-11')?.generationsUsed, 1);

    // Now in 2026-12: UTC rollover gives Bob fresh quota (0 used)
    const decUsage = (await (
      await fetch(`${baseUrl1}/api/usage?userId=attacker-uid`, {
        headers: { Authorization: 'Bearer tok-bob' },
      })
    ).json()) as {
      monthKey: string;
      usage: { generationsUsed: number; generationsRemaining: number };
    };
    assert.equal(decUsage.monthKey, '2026-12');
    assert.equal(decUsage.usage.generationsUsed, 0);
    assert.equal(decUsage.usage.generationsRemaining, 2);

    // 9a. Duplicate concurrent identical request (same doc + config) hits 409 DUPLICATE_REQUEST without double-charging
    let releaseSlow!: () => void;
    const slowGate = new Promise<void>((r) => {
      releaseSlow = r;
    });
    let firstStarted!: () => void;
    const firstStartedPromise = new Promise<void>((r) => {
      firstStarted = r;
    });

    // Use a dedicated app with controlled gate to test concurrent identical lock + concurrent limit-1 race
    const appRace = await createExamForgeApp({
      enableVite: false,
      usageLedger: new SessionUsageLedger(),
      firebaseAdminSdk: sdk,
      env: {
        ...VALID_FIREBASE_ENV_WITHOUT_BUCKET,
        EXAMFORGE_MAX_MONTHLY_GENERATIONS: '1',
      },
      serviceOverrides: {
        objInvoker: async () => {
          firstStarted();
          await slowGate;
          return { text: makeObjInvokerResponse(), inputTokens: 50, outputTokens: 40 };
        },
        maxRetries: 0,
        nowProvider: () => new Date('2026-12-05T10:00:00.000Z'),
      },
    });
    const raceServer = appRace.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => raceServer.once('listening', resolve));
    const raceUrl = `http://127.0.0.1:${(raceServer.address() as AddressInfo).port}`;

    try {
      // Launch req 1 and wait until it enters invoker
      const p1 = fetch(`${raceUrl}/api/exams/generate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-bob',
          'Idempotency-Key': 'race-key-1',
        },
        body: JSON.stringify(makeObjBody('same-doc', { userId: 'spoof-1', usage: { generationsUsed: 0 } })),
      });
      await firstStartedPromise;

      // Identical doc + config while active -> 409 DUPLICATE_REQUEST
      const dupRes = await fetch(`${raceUrl}/api/exams/generate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-bob',
        },
        body: JSON.stringify(makeObjBody('same-doc', { userId: 'spoof-2' })),
      });
      assert.equal(dupRes.status, 409);

      // Different doc concurrently at limit - 1 (already reserved 1 of 1) -> 429 QUOTA_EXCEEDED
      const overLimitConcurrentRes = await fetch(`${raceUrl}/api/exams/generate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-bob',
        },
        body: JSON.stringify(makeObjBody('other-doc', { userId: 'spoof-3' })),
      });
      assert.equal(overLimitConcurrentRes.status, 429);

      releaseSlow();
      const firstDone = await p1;
      assert.equal(firstDone.status, 200);

      // 9b. Retrying with SAME Idempotency-Key after completion does NOT double-count even though limit (1/1) is already reached
      const retrySameKeyRes = await fetch(`${raceUrl}/api/exams/generate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-bob',
          'Idempotency-Key': 'race-key-1',
        },
        body: JSON.stringify(makeObjBody('same-doc')),
      });
      assert.equal(retrySameKeyRes.status, 200);
      assert.equal(sharedStore.get('usageRecords/firebase-uid-bob_2026-12')?.generationsUsed, 1);
    } finally {
      await new Promise<void>((resolve) => raceServer.close(() => resolve()));
    }
  } finally {
    await new Promise<void>((resolve) => server1.close(() => resolve()));
  }

  // 11. Restart simulation: fresh Express app + fresh SessionUsageLedger pointing to SAME Firestore store
  const appAfterRestart = await createExamForgeApp({
    enableVite: false,
    usageLedger: new SessionUsageLedger(),
    firebaseAdminSdk: sdk,
    env: {
      ...VALID_FIREBASE_ENV_WITHOUT_BUCKET,
      EXAMFORGE_MAX_MONTHLY_GENERATIONS: '1',
    },
    serviceOverrides: {
      objInvoker: async () => ({ text: makeObjInvokerResponse(), inputTokens: 50, outputTokens: 40 }),
      maxRetries: 0,
      nowProvider: () => new Date('2026-12-05T12:00:00.000Z'),
    },
  });
  const server2 = appAfterRestart.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server2.once('listening', resolve));
  const baseUrl2 = `http://127.0.0.1:${(server2.address() as AddressInfo).port}`;

  try {
    // /api/usage still reflects Bob's 1 used generation after restart
    const usageRes = await fetch(`${baseUrl2}/api/usage`, {
      headers: { Authorization: 'Bearer tok-bob' },
    });
    assert.equal(usageRes.status, 200);
    const usageJson = (await usageRes.json()) as {
      usage: { generationsUsed: number; generationsRemaining: number };
    };
    assert.equal(usageJson.usage.generationsUsed, 1);
    assert.equal(usageJson.usage.generationsRemaining, 0);

    // 13. Even with spoofed body.userId and spoofed body.usage, limit stays enforced (429)
    const blockedRes = await fetch(`${baseUrl2}/api/exams/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-bob',
      },
      body: JSON.stringify(
        makeObjBody('after-restart', {
          userId: 'fake-unlimited-user',
          usage: { generationsUsed: 0, generationsRemaining: 999 },
        }),
      ),
    });
    assert.equal(blockedRes.status, 429);
  } finally {
    await new Promise<void>((resolve) => server2.close(() => resolve()));
  }
});

test('10b. Two simultaneous different-doc requests at limit-1 via HTTP allow only 1 winner', async () => {
  const fsMock = createMockFirestore();
  const { sdk } = createMockFirebaseSdkWithFirestore(
    { 'tok-cara': 'firebase-uid-cara' },
    fsMock.client,
  );
  const app = await createExamForgeApp({
    enableVite: false,
    usageLedger: new SessionUsageLedger(),
    firebaseAdminSdk: sdk,
    env: {
      ...VALID_FIREBASE_ENV_WITHOUT_BUCKET,
      EXAMFORGE_MAX_MONTHLY_GENERATIONS: '1',
    },
    serviceOverrides: {
      summaryInvoker: async () => ({ text: makeSummarySectionResponse() }),
      summaryConsolidationInvoker: async () => ({ text: makeSummaryConsolidationResponse() }),
      objInvoker: async () => ({ text: makeObjInvokerResponse(), inputTokens: 60, outputTokens: 40 }),
      maxRetries: 0,
      nowProvider: () => new Date('2026-12-02T15:00:00.000Z'),
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    const [r1, r2] = await Promise.all([
      fetch(`${baseUrl}/api/exams/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-cara' },
        body: JSON.stringify(makeObjBody('race-a')),
      }),
      fetch(`${baseUrl}/api/exams/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-cara' },
      body: JSON.stringify(makeObjBody('race-b')),
      }),
    ]);
    assert.deepEqual([r1.status, r2.status].sort((a, b) => a - b), [200, 429]);
    assert.equal(fsMock.store.get('usageRecords/firebase-uid-cara_2026-12')?.generationsUsed, 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('12 & 14. Firestore failures fail closed with 503 USAGE_PERSISTENCE_ERROR (JSON & SSE), avoid secret leakage, flip /api/health to false, and preserve Guest', async () => {
  const fsMock = createMockFirestore();
  const { sdk } = createMockFirebaseSdkWithFirestore(
    { 'tok-dan': 'firebase-uid-dan' },
    fsMock.client,
  );
  const ledger = new SessionUsageLedger();
  const app = await createExamForgeApp({
    enableVite: false,
    usageLedger: ledger,
    firebaseAdminSdk: sdk,
    env: VALID_FIREBASE_ENV_WITHOUT_BUCKET,
    serviceOverrides: {
      objInvoker: async () => ({ text: makeObjInvokerResponse() }),
      summaryInvoker: async () => ({ text: makeSummarySectionResponse() }),
      summaryConsolidationInvoker: async () => ({ text: makeSummaryConsolidationResponse() }),
      maxRetries: 0,
    },
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // Initially connected
    const okHealth = (await (await fetch(`${baseUrl}/api/health`)).json()) as {
      usageTrackingConnected: boolean;
    };
    assert.equal(okHealth.usageTrackingConnected, true);

    // Induce Firestore probe failure + transaction failure
    fsMock.setVerifyConnectionResult('throw');
    fsMock.setFailTransactions(true, 'DEADLINE_EXCEEDED AIzaSyLeakedSecret12345678901234');

    // Clear 30s positive verify cache by failing a repository call -> marks repo unusable immediately
    const failUsageRes = await fetch(`${baseUrl}/api/usage`, {
      headers: { Authorization: 'Bearer tok-dan' },
    });
    assert.equal(failUsageRes.status, 503);
    const failUsageText = await failUsageRes.text();
    assert.ok(!failUsageText.includes('AIzaSy'));
    const failUsageJson = JSON.parse(failUsageText) as { code: string; retryable: boolean };
    assert.equal(failUsageJson.code, 'USAGE_PERSISTENCE_ERROR');
    assert.equal(failUsageJson.retryable, true);

    // /api/health & /api/limits report usageTrackingConnected: false without crashing
    const degradedHealth = (await (await fetch(`${baseUrl}/api/health`)).json()) as {
      usageTrackingConnected: boolean;
    };
    assert.equal(degradedHealth.usageTrackingConnected, false);
    const degradedLimits = (await (await fetch(`${baseUrl}/api/limits`)).json()) as {
      usageTrackingConnected: boolean;
    };
    assert.equal(degradedLimits.usageTrackingConnected, false);

    // Authenticated AI routes return 503 USAGE_PERSISTENCE_ERROR and MUST NOT fall back to SessionUsageLedger
    const failGenRes = await fetch(`${baseUrl}/api/exams/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-dan' },
      body: JSON.stringify(makeObjBody('fail-1')),
    });
    assert.equal(failGenRes.status, 503);
    assert.equal(ledger.getUserGenerationCount('firebase-uid-dan'), 0);

    // SSE summary also surfaces USAGE_PERSISTENCE_ERROR cleanly
    const failSseRes = await fetch(`${baseUrl}/api/summaries/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        Authorization: 'Bearer tok-dan',
      },
      body: JSON.stringify(makeSummaryBody('fail-sse')),
    });
    assert.equal(failSseRes.status, 200);
    const failSseText = await failSseRes.text();
    assert.ok(failSseText.includes('event: error'));
    assert.ok(failSseText.includes('"code":"USAGE_PERSISTENCE_ERROR"'));
    assert.ok(failSseText.includes('"status":503'));

    // Guest mode STILL works cleanly even when Firestore is failing
    const guestRes = await fetch(`${baseUrl}/api/exams/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeObjBody('guest-while-fs-down')),
    });
    assert.equal(guestRes.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('15. adaptAdminFirestoreToUsageClient and fallback probe use examforge-healthcheck (never reserved __*__ IDs)', async () => {
  const adminStore = new Map<string, Record<string, unknown>>();
  const probedPaths: string[] = [];
  let failProbe = false;

  const assertNonReservedFirestoreId = (fullPath: string) => {
    const docId = fullPath.split('/').pop() ?? '';
    if (/^__.*__$/.test(docId)) {
      throw Object.assign(new Error(`Invalid document ID "${docId}": reserved pattern`), {
        code: 3,
      });
    }
  };

  const fakeAdminFirestore = {
    doc(fullPath: string) {
      probedPaths.push(fullPath);
      return {
        id: fullPath.split('/').pop() ?? '',
        path: fullPath,
        async get() {
          assertNonReservedFirestoreId(fullPath);
          if (failProbe) throw new Error('Network unreachable');
          const data = adminStore.get(fullPath);
          return { exists: Boolean(data), data: () => (data ? { ...data } : undefined) };
        },
      };
    },
    collection(colPath: string) {
      return { path: colPath };
    },
    async runTransaction<T>(fn: (tx: { get: (ref: { path: string }) => Promise<unknown>; set: (ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => void }) => Promise<T>): Promise<T> {
      return fn({
        async get(ref) {
          assertNonReservedFirestoreId(ref.path);
          const val = adminStore.get(ref.path);
          return { exists: Boolean(val), data: () => (val ? { ...val } : undefined) };
        },
        set(ref, data, opts) {
          if (opts?.merge) {
            adminStore.set(ref.path, { ...(adminStore.get(ref.path) ?? {}), ...data });
          } else {
            adminStore.set(ref.path, { ...data });
          }
        },
      });
    },
  };

  const adapted = adaptAdminFirestoreToUsageClient(fakeAdminFirestore as never);
  const repo = new FirestoreUsageRepository(adapted, {
    nowProvider: () => new Date('2026-12-02T10:00:00.000Z'),
  });

  assert.equal(await repo.verifyUsable(), true);
  assert.ok(probedPaths.includes('usageRecords/examforge-healthcheck'));
  assert.ok(!probedPaths.some((p) => p.includes('__' + 'healthcheck__')));

  // Fallback usage repository probe (when verifyConnection is not defined on client)
  const fallbackProbedPaths: string[] = [];
  const fallbackRepo = new FirestoreUsageRepository({
    doc(collectionPath: string, docId: string) {
      const fullPath = `${collectionPath}/${docId}`;
      fallbackProbedPaths.push(fullPath);
      return { id: docId, path: fullPath };
    },
    runTransaction: fakeAdminFirestore.runTransaction as never,
  });
  assert.equal(await fallbackRepo.verifyUsable(), true);
  assert.deepEqual(fallbackProbedPaths, ['usageRecords/examforge-healthcheck']);

  const reserved = await repo.reserveAndCommit({
    userId: 'uid-admin-adapter',
    kind: 'summary',
    maxMonthlyLimit: 5,
    idempotencyKey: 'key-adapter-1',
  });
  assert.equal(reserved.allowed, true);
  assert.equal(reserved.record.summariesUsed, 1);
  assert.ok(adminStore.has('usageRecords/uid-admin-adapter_2026-12'));
  assert.ok(adminStore.has('usageRequests/uid-admin-adapter_2026-12_key-adapter-1'));

  await repo.commitReserved({
    userId: 'uid-admin-adapter',
    monthKey: '2026-12',
    kind: 'summary',
    idempotencyKey: 'key-adapter-1',
    estimatedCostUsd: 0.0123,
  });
  assert.equal(adminStore.get('usageRecords/uid-admin-adapter_2026-12')?.spendUsd, 0.0123);

  // When Admin probe fails, verifyUsable returns false (after markUnusable resets cache)
  repo.markUnusable();
  failProbe = true;
  assert.equal(await repo.verifyUsable(), false);

  // UsagePersistenceError preserves 503 contract
  const err = new UsagePersistenceError('test');
  assert.equal(err.httpStatus, 503);
  assert.equal(err.code, 'USAGE_PERSISTENCE_ERROR');
});
