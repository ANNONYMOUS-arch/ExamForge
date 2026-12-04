import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createExamForgeApp } from '../../server';
import { SessionUsageLedger } from './costTracker';
import type { FirebaseAdminSdkAdapter } from './firebaseAdmin';
import {
  createInMemoryCloudPersistenceClient,
  GUEST_SESSION_ID_PATTERN,
} from './guestSessionStore';
import type { FirestoreUsageClientLike } from './usageRepository';

function makeSamplePages() {
  return [
    {
      pageNumber: 1,
      text: [
        'Bioenergetics and Cellular Respiration.',
        'Mitochondria generate ATP through oxidative phosphorylation across the inner mitochondrial membrane.',
        'Glycolysis converts glucose into pyruvate in the cytosol while producing two net ATP molecules.',
        'The citric acid cycle oxidizes acetyl-CoA in the mitochondrial matrix to generate NADH and FADH2.',
        'ATP synthase uses the proton electrochemical gradient across cristae to phosphorylate ADP into ATP.',
        'Oxygen acts as the terminal electron acceptor at Complex IV of the electron transport chain.',
      ].join(' '),
      characterCount: 512,
      wordCount: 74,
      hasExtractableText: true,
    },
  ];
}

function makeValidObjResponse(topic = 'Bioenergetics') {
  return JSON.stringify({
    questions: [
      {
        prompt: 'Which organelle synthesizes ATP via oxidative phosphorylation across the inner membrane?',
        options: [
          { key: 'A', text: 'Mitochondria' },
          { key: 'B', text: 'Golgi apparatus' },
          { key: 'C', text: 'Lysosome' },
          { key: 'D', text: 'Peroxisome' },
        ],
        correctAnswer: 'A',
        explanation: 'Mitochondria synthesize ATP through oxidative phosphorylation.',
        difficulty: 'Easy',
        topic,
        sourcePageNumber: 1,
        sourceExcerpt: 'Mitochondria generate ATP through oxidative phosphorylation across the inner mitochondrial membrane.',
      },
      {
        prompt: 'Where in the cell does glycolysis convert glucose into pyruvate?',
        options: [
          { key: 'A', text: 'Nucleus' },
          { key: 'B', text: 'Cytosol' },
          { key: 'C', text: 'Endoplasmic reticulum' },
          { key: 'D', text: 'Mitochondrial matrix' },
        ],
        correctAnswer: 'B',
        explanation: 'Glycolysis takes place in the cytosol.',
        difficulty: 'Easy',
        topic,
        sourcePageNumber: 1,
        sourceExcerpt: 'Glycolysis converts glucose into pyruvate in the cytosol while producing two net ATP molecules.',
      },
      {
        prompt: 'Which molecule is oxidized by the citric acid cycle in the mitochondrial matrix?',
        options: [
          { key: 'A', text: 'Lactate' },
          { key: 'B', text: 'Ribose' },
          { key: 'C', text: 'Acetyl-CoA' },
          { key: 'D', text: 'Urea' },
        ],
        correctAnswer: 'C',
        explanation: 'The citric acid cycle oxidizes acetyl-CoA in the mitochondrial matrix.',
        difficulty: 'Easy',
        topic,
        sourcePageNumber: 1,
        sourceExcerpt: 'The citric acid cycle oxidizes acetyl-CoA in the mitochondrial matrix to generate NADH and FADH2.',
      },
      {
        prompt: 'What gradient drives ATP synthase to phosphorylate ADP into ATP?',
        options: [
          { key: 'A', text: 'Sodium concentration gradient' },
          { key: 'B', text: 'Calcium gradient' },
          { key: 'C', text: 'Chloride gradient' },
          { key: 'D', text: 'Proton electrochemical gradient' },
        ],
        correctAnswer: 'D',
        explanation: 'ATP synthase uses the proton electrochemical gradient across cristae.',
        difficulty: 'Easy',
        topic,
        sourcePageNumber: 1,
        sourceExcerpt: 'ATP synthase uses the proton electrochemical gradient across cristae to phosphorylate ADP into ATP.',
      },
      {
        prompt: 'Which molecule serves as the terminal electron acceptor at Complex IV?',
        options: [
          { key: 'A', text: 'Oxygen' },
          { key: 'B', text: 'Nitrogen' },
          { key: 'C', text: 'Carbon dioxide' },
          { key: 'D', text: 'Water' },
        ],
        correctAnswer: 'A',
        explanation: 'Oxygen acts as the terminal electron acceptor at Complex IV.',
        difficulty: 'Easy',
        topic,
        sourcePageNumber: 1,
        sourceExcerpt: 'Oxygen acts as the terminal electron acceptor at Complex IV of the electron transport chain.',
      },
    ],
  });
}

function makeValidSectionSummary() {
  return JSON.stringify({
    title: 'Cellular Energetics',
    overview: 'Oxidative phosphorylation generates ATP inside mitochondria.',
    keyPoints: ['Mitochondria generate ATP (p. 1).'],
    definitions: [
      {
        term: 'Oxidative phosphorylation',
        definition: 'ATP synthesis driven by an inner membrane proton gradient.',
        sourcePages: [1],
      },
    ],
    formulas: [],
    examples: [],
    revisionPoints: ['Inner membrane hosts oxidative phosphorylation (p. 1).'],
    sourcePages: [1],
    warnings: [],
  });
}

function makeValidConsolidationSummary() {
  return JSON.stringify({
    mainSubject: 'Cellular Bioenergetics',
    overview: 'Covers mitochondrial ATP synthesis.',
    centralIdeas: ['ATP generation occurs via oxidative phosphorylation.'],
    conceptRelationships: ['Proton gradient drives ATP synthase.'],
    majorConclusions: ['Mitochondria supply cellular ATP.'],
    revisionPoints: ['Review oxidative phosphorylation on p. 1.'],
  });
}

function createSharedFirestoreUsageAndAdmin(uidTokens: Record<string, string>) {
  const store = new Map<string, Record<string, unknown>>();
  let txQueue: Promise<unknown> = Promise.resolve();

  const adminFirestore = {
    doc(fullPath: string) {
      return {
        id: fullPath.split('/').pop() ?? '',
        path: fullPath,
        async get() {
          const val = store.get(fullPath);
          return {
            exists: Boolean(val),
            data: () => (val ? structuredClone(val) : undefined),
          };
        },
        async set(data: Record<string, unknown>, opts?: { merge?: boolean }) {
          const prev = store.get(fullPath) ?? {};
          store.set(
            fullPath,
            opts?.merge ? { ...prev, ...structuredClone(data) } : structuredClone(data),
          );
        },
        async delete() {
          store.delete(fullPath);
        },
      };
    },
    collection(colPath: string) {
      return { path: colPath };
    },
    async runTransaction<T>(
      fn: (tx: {
        get: (ref: { path: string }) => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
        set: (ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => void;
      }) => Promise<T>,
    ): Promise<T> {
      const next = txQueue.then(async () => {
        const pending = new Map<string, Record<string, unknown>>();
        const result = await fn({
          async get(ref) {
            const val = pending.get(ref.path) ?? store.get(ref.path);
            return {
              exists: Boolean(val),
              data: () => (val ? structuredClone(val) : undefined),
            };
          },
          set(ref, data, opts) {
            const prev = pending.get(ref.path) ?? store.get(ref.path) ?? {};
            pending.set(
              ref.path,
              opts?.merge ? { ...prev, ...structuredClone(data) } : structuredClone(data),
            );
          },
        });
        for (const [k, v] of pending.entries()) {
          store.set(k, v);
        }
        return result;
      });
      txQueue = next.catch(() => undefined);
      return next;
    },
  };

  const sdk: FirebaseAdminSdkAdapter = {
    getApps: () => [{ name: 'mock-app', options: {} } as never],
    initializeApp: () => ({ name: 'mock-app', options: {} } as never),
    cert: () => ({ getAccessToken: async () => ({ access_token: 'mock', expires_in: 3600 }) }) as never,
    getAuth: () => ({
      async verifyIdToken(token: string) {
        const uid = uidTokens[token];
        if (!uid) throw new Error('Invalid token');
        return { uid };
      },
    }),
    getFirestore: () => adminFirestore as never,
  };

  const usageClient: FirestoreUsageClientLike = {
    doc(colPath, docId) {
      return { id: docId, path: `${colPath}/${docId}` };
    },
    runTransaction(fn) {
      return adminFirestore.runTransaction(fn as never);
    },
  };

  return { sdk, usageClient, store };
}

test('Two simultaneous Abdullahi visitors receive distinct CSPRNG guest sessions, completely isolated documents/sets/summaries/verifications, and independent monthly quotas', async () => {
  const sharedGuestClient = createInMemoryCloudPersistenceClient();
  const { sdk, usageClient } = createSharedFirestoreUsageAndAdmin({
    'tok-auth-user': 'uid-auth-real',
  });
  let currentNow = new Date('2026-12-03T12:00:00.000Z');

  const app = await createExamForgeApp({
    enableVite: false,
    usageLedger: new SessionUsageLedger(),
    firebaseAdminSdk: sdk,
    firestoreClient: usageClient,
    cloudPersistenceClient: sharedGuestClient,
    guestPersistenceClient: sharedGuestClient,
    env: {
      FIREBASE_PROJECT_ID: 'examforge-guest-test',
      FIREBASE_CLIENT_EMAIL: 'admin@examforge-guest-test.iam.gserviceaccount.com',
      FIREBASE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nMOCKKEY\\n-----END PRIVATE KEY-----',
      EXAMFORGE_GUEST_SESSION_TTL_HOURS: '24',
      EXAMFORGE_MAX_MONTHLY_PDF_UPLOADS: '2',
      EXAMFORGE_MAX_SAVED_QUESTION_SETS: '2',
      EXAMFORGE_MAX_MONTHLY_GENERATIONS: '3',
    },
    serviceOverrides: {
      objInvoker: async () => ({ text: makeValidObjResponse(), inputTokens: 40, outputTokens: 30 }),
      maxRetries: 0,
      nowProvider: () => currentNow,
    },
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 1. Two visitors on the same IP bootstrap independent unpredictable sessions
    const [bootA, bootB] = await Promise.all([
      fetch(`${baseUrl}/api/guest/session`),
      fetch(`${baseUrl}/api/guest/session`),
    ]);
    assert.equal(bootA.status, 200);
    assert.equal(bootB.status, 200);

    const cookieA = (bootA.headers.get('set-cookie') ?? '').split(';')[0];
    const cookieB = (bootB.headers.get('set-cookie') ?? '').split(';')[0];
    assert.match(cookieA, /^ef_guest_session=/);
    assert.match(cookieB, /^ef_guest_session=/);
    assert.notEqual(cookieA, cookieB);

    const jsonA = (await bootA.json()) as {
      workspaceName: string;
      sessionId: string;
      fallbackToken: string;
      ttlHours: number;
    };
    const jsonB = (await bootB.json()) as {
      workspaceName: string;
      sessionId: string;
      fallbackToken: string;
      ttlHours: number;
    };
    assert.equal(jsonA.workspaceName, 'Abdullahi');
    assert.equal(jsonA.ttlHours, 24);
    assert.match(jsonA.sessionId, GUEST_SESSION_ID_PATTERN);
    assert.match(jsonB.sessionId, GUEST_SESSION_ID_PATTERN);
    assert.notEqual(jsonA.sessionId, jsonB.sessionId);

    // 2. Concurrent uploads and question-set saves for Guest A and Guest B stay strictly separated
    const saveDocA = fetch(`${baseUrl}/api/guest/persistence/documents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        id: 'doc-a-1',
        ownerId: jsonB.sessionId, // attempted spoof must be ignored server-side
        name: 'Guest A Neuroanatomy',
        fileName: 'neuro-a.pdf',
        courseCode: 'ANA 301',
        courseName: 'Neuroanatomy',
        department: 'Medicine',
        pageCount: 1,
        fileSizeBytes: 2048,
        uploadDate: '2026-12-03',
        status: 'ready',
        isDemonstrationData: false,
        pages: makeSamplePages(),
      }),
    });
    const saveDocB = fetch(`${baseUrl}/api/guest/persistence/documents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieB },
      body: JSON.stringify({
        id: 'doc-b-1',
        ownerId: jsonA.sessionId, // attempted spoof must be ignored server-side
        name: 'Guest B Thermodynamics',
        fileName: 'thermo-b.pdf',
        courseCode: 'MEE 201',
        courseName: 'Thermodynamics',
        department: 'Engineering',
        pageCount: 1,
        fileSizeBytes: 2048,
        uploadDate: '2026-12-03',
        status: 'ready',
        isDemonstrationData: false,
        pages: makeSamplePages(),
      }),
    });

    const [docResA, docResB] = await Promise.all([saveDocA, saveDocB]);
    assert.equal(docResA.status, 200);
    assert.equal(docResB.status, 200);
    const savedA = (await docResA.json()) as { document: { ownerId: string; id: string } };
    const savedB = (await docResB.json()) as { document: { ownerId: string; id: string } };
    assert.equal(savedA.document.ownerId, jsonA.sessionId);
    assert.equal(savedB.document.ownerId, jsonB.sessionId);

    // List isolation: Guest A sees only doc-a-1, Guest B sees only doc-b-1
    const [listA, listB] = await Promise.all([
      fetch(`${baseUrl}/api/guest/persistence/documents`, { headers: { Cookie: cookieA } }),
      fetch(`${baseUrl}/api/guest/persistence/documents`, { headers: { Cookie: cookieB } }),
    ]);
    const listJsonA = (await listA.json()) as { items: Array<{ id: string }> };
    const listJsonB = (await listB.json()) as { items: Array<{ id: string }> };
    assert.deepEqual(
      listJsonA.items.map((d) => d.id),
      ['doc-a-1'],
    );
    assert.deepEqual(
      listJsonB.items.map((d) => d.id),
      ['doc-b-1'],
    );

    // Cross-guest direct read / chunk read returns 404
    const crossReadRes = await fetch(
      `${baseUrl}/api/guest/persistence/documents/doc-a-1`,
      { headers: { Cookie: cookieB } },
    );
    assert.equal(crossReadRes.status, 404);

    // Authenticated Firebase account routes do NOT see guest data and guest endpoints reject Firebase Bearer tokens
    const authDocsRes = await fetch(`${baseUrl}/api/persistence/documents`, {
      headers: { Authorization: 'Bearer tok-auth-user' },
    });
    assert.equal(authDocsRes.status, 200);
    assert.deepEqual(((await authDocsRes.json()) as { items: unknown[] }).items, []);

    const authOnGuestRoute = await fetch(`${baseUrl}/api/guest/persistence/documents`, {
      headers: { Authorization: 'Bearer tok-auth-user' },
    });
    assert.equal(authOnGuestRoute.status, 403);

    const guestOnUserRoute = await fetch(`${baseUrl}/api/persistence/documents`, {
      headers: { Cookie: cookieA },
    });
    assert.equal(guestOnUserRoute.status, 401);

    // 3. Server-enforced upload limits & deleting a doc does NOT reset monthly uploads
    const docA2 = await fetch(`${baseUrl}/api/guest/persistence/documents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        id: 'doc-a-2',
        name: 'Guest A Second Doc',
        fileName: 'second.pdf',
        courseCode: 'ANA 302',
        courseName: 'Histology',
        department: 'Medicine',
        pageCount: 1,
        fileSizeBytes: 1024,
        uploadDate: '2026-12-03',
        status: 'ready',
        isDemonstrationData: false,
        pages: makeSamplePages(),
      }),
    });
    assert.equal(docA2.status, 200);

    // Delete doc-a-2, then attempt 3rd upload with spoofed currentMonthlyUploads=0 -> MUST still fail 429
    const delA2 = await fetch(`${baseUrl}/api/guest/persistence/documents/doc-a-2`, {
      method: 'DELETE',
      headers: { Cookie: cookieA },
    });
    assert.equal(delA2.status, 200);

    const validateSpoof = await fetch(`${baseUrl}/api/documents/validate-upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ fileSizeBytes: 1024, currentMonthlyUploads: 0 }),
    });
    assert.equal(validateSpoof.status, 429);

    const thirdDocSave = await fetch(`${baseUrl}/api/guest/persistence/documents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        id: 'doc-a-3',
        name: 'Third Upload Blocked',
        fileName: 'third.pdf',
        courseCode: 'ANA 303',
        courseName: 'Embryology',
        department: 'Medicine',
        pageCount: 1,
        fileSizeBytes: 1024,
        uploadDate: '2026-12-03',
        status: 'ready',
        isDemonstrationData: false,
        pages: makeSamplePages(),
      }),
    });
    assert.equal(thirdDocSave.status, 429);

    // Meanwhile Guest B still has 1 upload remaining!
    const validateB = await fetch(`${baseUrl}/api/documents/validate-upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieB },
      body: JSON.stringify({ fileSizeBytes: 1024, currentMonthlyUploads: 0 }),
    });
    assert.equal(validateB.status, 200);

    // 4. Question set limit (maxSavedQuestionSets = 2) enforced on server
    for (let i = 1; i <= 2; i += 1) {
      const saveSet = await fetch(`${baseUrl}/api/guest/persistence/question-sets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieA },
        body: JSON.stringify({
          id: `qs-a-${i}`,
          name: `Set ${i}`,
          courseCode: 'ANA 301',
          courseName: 'Neuroanatomy',
          documentId: 'doc-a-1',
          sourceDocumentName: 'Guest A Neuroanatomy',
          dateGenerated: '2026-12-03',
          objCount: 0,
          theoryCount: 0,
          objectiveQuestions: [],
          theoryQuestions: [],
          isDemonstrationData: false,
        }),
      });
      assert.equal(saveSet.status, 200);
    }
    const blockedSet = await fetch(`${baseUrl}/api/guest/persistence/question-sets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        id: 'qs-a-3',
        name: 'Set 3 Blocked',
        courseCode: 'ANA 301',
        courseName: 'Neuroanatomy',
        documentId: 'doc-a-1',
        sourceDocumentName: 'Guest A Neuroanatomy',
        dateGenerated: '2026-12-03',
        objCount: 0,
        theoryCount: 0,
        objectiveQuestions: [],
        theoryQuestions: [],
        isDemonstrationData: false,
      }),
    });
    assert.equal(blockedSet.status, 429);

    // 5. Guest A advances clock by 12h (active refresh extends sliding TTL by another 24h!)
    currentNow = new Date(currentNow.getTime() + 12 * 60 * 60 * 1000);
    const activeRefresh = await fetch(`${baseUrl}/api/usage`, {
      headers: { Cookie: cookieA },
    });
    assert.equal(activeRefresh.status, 200);

    // 18h later (30h since creation, 18h since last active) -> STILL VALID thanks to sliding refresh
    currentNow = new Date(currentNow.getTime() + 18 * 60 * 60 * 1000);
    const stillValid = await fetch(`${baseUrl}/api/guest/persistence/documents`, {
      headers: { Cookie: cookieA },
    });
    assert.equal(stillValid.status, 200);

    // Advance 25h with NO activity -> EXPIRED (401 GUEST_SESSION_EXPIRED)
    currentNow = new Date(currentNow.getTime() + 25 * 60 * 60 * 1000);
    const expiredRes = await fetch(`${baseUrl}/api/guest/persistence/documents`, {
      headers: { Cookie: cookieA },
    });
    assert.equal(expiredRes.status, 401);
    assert.equal(((await expiredRes.json()) as { code: string }).code, 'GUEST_SESSION_EXPIRED');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Cross-origin signed fallback token persists across server restart, rotates safely with grace period, rejects forged tokens, and honors revocation + admin cleanup', async () => {
  const sharedGuestClient = createInMemoryCloudPersistenceClient();
  const { sdk, usageClient } = createSharedFirestoreUsageAndAdmin({
    'tok-non-admin': 'uid-student',
    'tok-admin-uid': 'uid-admin-1',
  });
  let currentNow = new Date('2026-12-03T12:00:00.000Z');

  const commonEnv = {
    FIREBASE_PROJECT_ID: 'examforge-xorigin-test',
    FIREBASE_CLIENT_EMAIL: 'admin@examforge-xorigin-test.iam.gserviceaccount.com',
    FIREBASE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nMOCKKEY\\n-----END PRIVATE KEY-----',
    ALLOWED_ORIGIN: 'https://examforge01.netlify.app',
    EXAMFORGE_GUEST_SESSION_TTL_HOURS: '24',
    EXAMFORGE_ADMIN_UIDS: 'uid-admin-1',
    EXAMFORGE_ADMIN_TOKEN: 'super-secret-admin-token',
    EXAMFORGE_SESSION_SECRET: '0123456789abcdef0123456789abcdef',
  };

  const app1 = await createExamForgeApp({
    enableVite: false,
    usageLedger: new SessionUsageLedger(),
    firebaseAdminSdk: sdk,
    firestoreClient: usageClient,
    cloudPersistenceClient: sharedGuestClient,
    guestPersistenceClient: sharedGuestClient,
    env: commonEnv,
    serviceOverrides: { nowProvider: () => currentNow },
  });
  const server1 = app1.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server1.once('listening', resolve));
  const url1 = `http://127.0.0.1:${(server1.address() as AddressInfo).port}`;

  let sessionId = '';
  let fallbackToken1 = '';
  let fallbackToken2 = '';

  try {
    // 1. Cross-origin bootstrap returns fallback token + CORS expose headers
    const bootRes = await fetch(`${url1}/api/guest/session`, {
      headers: { Origin: 'https://examforge01.netlify.app' },
    });
    assert.equal(bootRes.status, 200);
    assert.equal(
      bootRes.headers.get('access-control-expose-headers'),
      'X-Rotated-Guest-Session, X-Guest-Session-Expires',
    );
    const bootJson = (await bootRes.json()) as {
      sessionId: string;
      fallbackToken: string;
    };
    sessionId = bootJson.sessionId;
    fallbackToken1 = bootJson.fallbackToken;
    assert.ok(fallbackToken1);

    // Save a guest document using ONLY X-Guest-Session (simulating blocked third-party cookie)
    const saveRes = await fetch(`${url1}/api/guest/persistence/documents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://examforge01.netlify.app',
        'X-Guest-Session': fallbackToken1,
      },
      body: JSON.stringify({
        id: 'doc-xorigin-1',
        name: 'Cross Origin Lecture',
        fileName: 'xorigin.pdf',
        courseCode: 'CSC 401',
        courseName: 'Distributed Systems',
        department: 'CS',
        pageCount: 1,
        fileSizeBytes: 1024,
        uploadDate: '2026-12-03',
        status: 'ready',
        isDemonstrationData: false,
        pages: makeSamplePages(),
      }),
    });
    assert.equal(saveRes.status, 200);

    //Tampered / unsigned client token rejected with 401
    const badRes = await fetch(`${url1}/api/guest/persistence/documents`, {
      headers: { 'X-Guest-Session': `${sessionId}.forged-token-id.forged-sig` },
    });
    assert.equal(badRes.status, 401);
  } finally {
    await new Promise<void>((resolve) => server1.close(() => resolve()));
  }

  // 2. Restart server (app2) with same persistent store: fallbackToken1 rotates on /api/guest/session refresh
  const app2 = await createExamForgeApp({
    enableVite: false,
    usageLedger: new SessionUsageLedger(),
    firebaseAdminSdk: sdk,
    firestoreClient: usageClient,
    cloudPersistenceClient: sharedGuestClient,
    guestPersistenceClient: sharedGuestClient,
    env: commonEnv,
    serviceOverrides: { nowProvider: () => currentNow },
  });
  const server2 = app2.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server2.once('listening', resolve));
  const url2 = `http://127.0.0.1:${(server2.address() as AddressInfo).port}`;

  try {
    const refreshRes = await fetch(`${url2}/api/guest/session`, {
      headers: {
        Origin: 'https://examforge01.netlify.app',
        'X-Guest-Session': fallbackToken1,
      },
    });
    assert.equal(refreshRes.status, 200);
    const rotatedHeader = refreshRes.headers.get('x-rotated-guest-session');
    assert.ok(rotatedHeader);
    fallbackToken2 = rotatedHeader;
    assert.notEqual(fallbackToken2, fallbackToken1);

    // Data persists across server restart via rotated fallback token
    const listAfterRestart = await fetch(`${url2}/api/guest/persistence/documents`, {
      headers: { 'X-Guest-Session': fallbackToken2 },
    });
    assert.equal(listAfterRestart.status, 200);
    const docsJson = (await listAfterRestart.json()) as { items: Array<{ id: string }> };
    assert.deepEqual(
      docsJson.items.map((d) => d.id),
      ['doc-xorigin-1'],
    );

    // Within 15s grace period, old token still works for in-flight requests
    const withinGrace = await fetch(`${url2}/api/guest/persistence/documents`, {
      headers: { 'X-Guest-Session': fallbackToken1 },
    });
    assert.equal(withinGrace.status, 200);

    // After 16s grace period expires, old rotated token MUST be rejected
    currentNow = new Date(currentNow.getTime() + 16_000);
    const pastGrace = await fetch(`${url2}/api/guest/persistence/documents`, {
      headers: { 'X-Guest-Session': fallbackToken1 },
    });
    assert.equal(pastGrace.status, 401);

    // 3. Admin endpoints reject guests & non-admin users, allow admin UID or X-Admin-Token
    const guestDiag = await fetch(`${url2}/api/admin/diagnostics`, {
      headers: { 'X-Guest-Session': fallbackToken2 },
    });
    assert.equal(guestDiag.status, 401);

    const nonAdminDiag = await fetch(`${url2}/api/admin/diagnostics`, {
      headers: { Authorization: 'Bearer tok-non-admin' },
    });
    assert.equal(nonAdminDiag.status, 403);

    const adminUidDiag = await fetch(`${url2}/api/admin/diagnostics`, {
      headers: { Authorization: 'Bearer tok-admin-uid' },
    });
    assert.equal(adminUidDiag.status, 200);

    const adminTokenDiag = await fetch(`${url2}/api/admin/diagnostics`, {
      headers: { 'X-Admin-Token': 'super-secret-admin-token' },
    });
    assert.equal(adminTokenDiag.status, 200);

    // 4. Revoke guest session via admin route -> workspace purged and token rejected with 401 GUEST_SESSION_REVOKED
    const revokeRes = await fetch(`${url2}/api/admin/guest-sessions/${sessionId}/revoke`, {
      method: 'POST',
      headers: { 'X-Admin-Token': 'super-secret-admin-token' },
    });
    assert.equal(revokeRes.status, 200);
    const revokeJson = (await revokeRes.json()) as { revoked: boolean; purgedDeletedCount: number };
    assert.equal(revokeJson.revoked, true);
    assert.ok(revokeJson.purgedDeletedCount >= 1);

    const afterRevoke = await fetch(`${url2}/api/guest/persistence/documents`, {
      headers: { 'X-Guest-Session': fallbackToken2 },
    });
    assert.equal(afterRevoke.status, 401);
    assert.equal(((await afterRevoke.json()) as { code: string }).code, 'GUEST_SESSION_REVOKED');

    // 5. Create another guest session, expire it past TTL, and verify admin cleanup deletes it
    const bootExpired = await fetch(`${url2}/api/guest/session`);
    const expCookie = (bootExpired.headers.get('set-cookie') ?? '').split(';')[0];
    const expJson = (await bootExpired.json()) as { sessionId: string };
    await fetch(`${url2}/api/guest/persistence/documents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: expCookie },
      body: JSON.stringify({
        id: 'doc-to-purge',
        name: 'Expired Doc',
        fileName: 'exp.pdf',
        courseCode: 'CSC 499',
        courseName: 'Cleanup',
        department: 'CS',
        pageCount: 1,
        fileSizeBytes: 512,
        uploadDate: '2026-12-03',
        status: 'ready',
        isDemonstrationData: false,
        pages: makeSamplePages(),
      }),
    });

    currentNow = new Date(currentNow.getTime() + 25 * 60 * 60 * 1000);
    const cleanupRes = await fetch(`${url2}/api/admin/guest-sessions/cleanup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': 'super-secret-admin-token',
      },
      body: JSON.stringify({ limit: 50 }),
    });
    assert.equal(cleanupRes.status, 200);
    const cleanupJson = (await cleanupRes.json()) as {
      cleanedCount: number;
      cleanedSessionIds: string[];
    };
    assert.ok(cleanupJson.cleanedSessionIds.includes(expJson.sessionId));
  } finally {
    await new Promise<void>((resolve) => server2.close(() => resolve()));
  }
});

test('Idempotency-Key prevents duplicate AI execution and double-charging on guest OBJ and SSE Summary endpoints and enforces 409 conflicts', async () => {
  let releaseSlow!: () => void;
  const slowGate = new Promise<void>((resolve) => {
    releaseSlow = resolve;
  });
  let slowStarted!: () => void;
  const slowStartedPromise = new Promise<void>((resolve) => {
    slowStarted = resolve;
  });

  let objCalls = 0;
  let summaryCalls = 0;
  const app = await createExamForgeApp({
    enableVite: false,
    usageLedger: new SessionUsageLedger(),
    serviceOverrides: {
      objInvoker: async () => {
        objCalls += 1;
        if (objCalls === 1) {
          slowStarted();
          await slowGate;
        }
        return { text: makeValidObjResponse(), inputTokens: 50, outputTokens: 30 };
      },
      summaryInvoker: async () => {
        summaryCalls += 1;
        return { text: makeValidSectionSummary() };
      },
      summaryConsolidationInvoker: async () => ({ text: makeValidConsolidationSummary() }),
      maxRetries: 0,
    },
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    const boot = await fetch(`${baseUrl}/api/guest/session`);
    const cookie = (boot.headers.get('set-cookie') ?? '').split(';')[0];

    const objBody = (docId: string) =>
      JSON.stringify({
        documentId: docId,
        documentTitle: 'Bioenergetics',
        sourceFileName: 'bio.pdf',
        courseCode: 'BIO 101',
        courseName: 'Biology',
        pages: makeSamplePages(),
        config: {
          questionCount: 5,
          difficulty: 'Easy',
          questionStyle: 'Recall',
          includeExplanations: true,
          includeSourcePageReferences: true,
        },
      });

    // Launch first request with Idempotency-Key and wait for invoker start
    const firstReq = fetch(`${baseUrl}/api/exams/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        'Idempotency-Key': 'guest-obj-key-1',
      },
      body: objBody('doc-idem-1'),
    });
    await slowStartedPromise;

    // Concurrent duplicate while in-flight -> 409 DUPLICATE_REQUEST
    const inFlightDup = await fetch(`${baseUrl}/api/exams/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        'Idempotency-Key': 'guest-obj-key-1',
      },
      body: objBody('doc-idem-1'),
    });
    assert.equal(inFlightDup.status, 409);
    assert.equal(((await inFlightDup.json()) as { code: string }).code, 'DUPLICATE_REQUEST');

    releaseSlow();
    const firstRes = await firstReq;
    assert.equal(firstRes.status, 200);
    assert.equal(objCalls, 1);

    // Same key + same payload after completion -> replayed without calling invoker again
    const replayRes = await fetch(`${baseUrl}/api/exams/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        'Idempotency-Key': 'guest-obj-key-1',
      },
      body: objBody('doc-idem-1'),
    });
    assert.equal(replayRes.status, 200);
    assert.equal(objCalls, 1);

    // Same key + DIFFERENT payload -> 409 IDEMPOTENCY_KEY_CONFLICT
    const conflictRes = await fetch(`${baseUrl}/api/exams/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        'Idempotency-Key': 'guest-obj-key-1',
      },
      body: objBody('doc-different'),
    });
    assert.equal(conflictRes.status, 409);
    assert.equal(((await conflictRes.json()) as { code: string }).code, 'IDEMPOTENCY_KEY_CONFLICT');

    // SSE summary endpoint replays completed summary cleanly on identical Idempotency-Key
    const sumBody = JSON.stringify({
      documentId: 'doc-sum-1',
      documentTitle: 'Bioenergetics',
      sourceFileName: 'bio.pdf',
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
    });
    const sse1 = await fetch(`${baseUrl}/api/summaries/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        Cookie: cookie,
        'Idempotency-Key': 'guest-sum-key-1',
      },
      body: sumBody,
    });
    assert.equal(sse1.status, 200);
    assert.ok((await sse1.text()).includes('event: result'));
    assert.equal(summaryCalls, 1);

    const sseReplay = await fetch(`${baseUrl}/api/summaries/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        Cookie: cookie,
        'Idempotency-Key': 'guest-sum-key-1',
      },
      body: sumBody,
    });
    assert.equal(sseReplay.status, 200);
    assert.ok((await sseReplay.text()).includes('event: result'));
    assert.equal(summaryCalls, 1);

    const usageRes = await fetch(`${baseUrl}/api/usage`, { headers: { Cookie: cookie } });
    const usageJson = (await usageRes.json()) as {
      usage: { generationsUsed: number; summariesUsed: number };
    };
    assert.equal(usageJson.usage.generationsUsed, 1);
    assert.equal(usageJson.usage.summariesUsed, 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
