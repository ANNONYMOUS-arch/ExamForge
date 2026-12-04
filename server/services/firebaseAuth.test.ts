import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { deleteApp, getApps, type App } from 'firebase-admin/app';
import { createExamForgeApp } from '../../server';
import { SessionUsageLedger } from './costTracker';
import {
  IdentityVerificationError,
  resolveServerUserIdentity,
} from './authContext';
import {
  getFirebaseAdminReadiness,
  getFirebaseTokenVerifier,
  normalizeFirebasePrivateKey,
  resetFirebaseAdminCacheForTests,
  verifyFirebaseIdToken,
  type FirebaseAdminSdkAdapter,
} from './firebaseAdmin';

import type {
  FirestoreDocRefLike,
  FirestoreTransactionLike,
  FirestoreUsageClientLike,
} from './usageRepository';

function generateEscapedTestPrivateKey(): string {
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  return privateKey.replace(/\n/g, '\\n');
}

function createInMemoryFirestoreMock(): {
  client: FirestoreUsageClientLike;
  store: Map<string, Record<string, unknown>>;
} {
  const store = new Map<string, Record<string, unknown>>();
  let queue: Promise<unknown> = Promise.resolve();

  const client: FirestoreUsageClientLike = {
    doc(collectionPath: string, docId: string): FirestoreDocRefLike {
      return { id: docId, path: `${collectionPath}/${docId}` };
    },
    runTransaction<T>(fn: (tx: FirestoreTransactionLike) => Promise<T>): Promise<T> {
      const next = queue.then(async () => {
        const pendingWrites = new Map<string, Record<string, unknown>>();
        const result = await fn({
          async get(ref) {
            const val = store.get(ref.path);
            return {
              exists: Boolean(val),
              data: () => (val ? { ...val } : undefined) as never,
            };
          },
          set(ref, data, options) {
            const incoming = { ...(data as Record<string, unknown>) };
            if (options?.merge) {
              const base = pendingWrites.get(ref.path) ?? store.get(ref.path) ?? {};
              pendingWrites.set(ref.path, { ...base, ...incoming });
            } else {
              pendingWrites.set(ref.path, incoming);
            }
          },
        });
        for (const [k, v] of pendingWrites.entries()) {
          store.set(k, v);
        }
        return result;
      });
      queue = next.catch(() => undefined);
      return next;
    },
  };

  return { client, store };
}

function createMockFirebaseSdk(
  tokenMap: Record<string, { uid?: string; error?: Error }>,
  options: { firestoreClient?: FirestoreUsageClientLike } = {},
): {
  sdk: FirebaseAdminSdkAdapter;
  getInitCount: () => number;
  getCapturedPrivateKey: () => string | null;
} {
  let initCount = 0;
  let capturedPrivateKey: string | null = null;
  const mockApps: App[] = [];

  const sdk: FirebaseAdminSdkAdapter = {
    cert(serviceAccount) {
      capturedPrivateKey = serviceAccount.privateKey;
      return { getAccessToken: async () => ({ access_token: 'mock', expires_in: 3600 }) } as never;
    },
    getApps() {
      return mockApps;
    },
    initializeApp(_options, name) {
      initCount += 1;
      const app = { name: name ?? '[DEFAULT]', options: {} } as unknown as App;
      mockApps.push(app);
      return app;
    },
    getAuth() {
      return {
        async verifyIdToken(idToken: string) {
          const entry = tokenMap[idToken];
          if (!entry) {
            const err = new Error('Decoding Firebase ID token failed.') as Error & {
              code?: string;
            };
            err.code = 'auth/argument-error';
            throw err;
          }
          if (entry.error) {
            throw entry.error;
          }
          return { uid: entry.uid } as never;
        },
      };
    },
    ...(options.firestoreClient
      ? {
          getFirestore() {
            return options.firestoreClient!;
          },
        }
      : {}),
  };

  return {
    sdk,
    getInitCount: () => initCount,
    getCapturedPrivateKey: () => capturedPrivateKey,
  };
}

function makeSampleObjPages() {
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

function makeValidObjResponse() {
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
        topic: 'Bioenergetics',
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
        topic: 'Glycolysis',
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
        topic: 'Citric Acid Cycle',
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
        topic: 'Chemiosmosis',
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
        topic: 'Electron Transport Chain',
        sourcePageNumber: 1,
        sourceExcerpt: 'Oxygen acts as the terminal electron acceptor at Complex IV of the electron transport chain.',
      },
    ],
  });
}

test('normalizeFirebasePrivateKey converts escaped newlines and rejects placeholders or blanks', () => {
  assert.equal(normalizeFirebasePrivateKey(undefined), null);
  assert.equal(normalizeFirebasePrivateKey('   '), null);
  assert.equal(normalizeFirebasePrivateKey('MY_FIREBASE_PRIVATE_KEY'), null);
  assert.equal(
    normalizeFirebasePrivateKey('"-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----\\n"'),
    '-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----',
  );
  assert.equal(
    normalizeFirebasePrivateKey("'-----BEGIN PRIVATE KEY-----\\r\\nXYZ\\r\\n-----END PRIVATE KEY-----'"),
    '-----BEGIN PRIVATE KEY-----\nXYZ\n-----END PRIVATE KEY-----',
  );
});

test('getFirebaseAdminReadiness returns configured: false when credentials are missing or invalid without crashing', () => {
  resetFirebaseAdminCacheForTests();

  const missing = getFirebaseAdminReadiness({ env: {} });
  assert.equal(missing.configured, false);
  assert.equal(missing.initialized, false);
  assert.equal(missing.persistenceMode, 'session_only');

  const partial = getFirebaseAdminReadiness({
    env: {
      FIREBASE_PROJECT_ID: 'examforge-test',
      FIREBASE_CLIENT_EMAIL: 'firebase-admin@examforge-test.iam.gserviceaccount.com',
    },
  });
  assert.equal(partial.configured, false);
  assert.equal(partial.initialized, false);

  const invalidPem = getFirebaseAdminReadiness({
    env: {
      FIREBASE_PROJECT_ID: 'examforge-test',
      FIREBASE_CLIENT_EMAIL: 'firebase-admin@examforge-test.iam.gserviceaccount.com',
      FIREBASE_PRIVATE_KEY: 'not-a-valid-pem-key',
    },
  });
  assert.equal(invalidPem.configured, false);
  assert.equal(invalidPem.initialized, false);
  assert.equal(invalidPem.persistenceMode, 'session_only');
});

test('Firebase Admin initializes cleanly once with real firebase-admin SDK and escaped \\n RSA key', async () => {
  resetFirebaseAdminCacheForTests();
  const escapedKey = generateEscapedTestPrivateKey();
  const customEnv = {
    FIREBASE_PROJECT_ID: 'examforge-unit-test',
    FIREBASE_CLIENT_EMAIL: 'firebase-adminsdk@examforge-unit-test.iam.gserviceaccount.com',
    FIREBASE_PRIVATE_KEY: escapedKey,
    FIREBASE_STORAGE_BUCKET: 'examforge-unit-test.appspot.com',
  };

  try {
    const first = getFirebaseAdminReadiness({ env: customEnv });
    assert.equal(first.configured, true);
    assert.equal(first.initialized, true);
    assert.equal(first.projectId, 'examforge-unit-test');
    assert.equal(first.storageBucket, 'examforge-unit-test.appspot.com');
    assert.equal(first.cloudPersistenceReady, true);
    assert.equal(first.persistenceMode, 'firebase_ready');

    const appsAfterFirst = getApps().filter((app) => app.name.startsWith('examforge-'));
    assert.equal(appsAfterFirst.length, 1);

    // Calling readiness again must reuse the existing app instead of initializing a second app
    const second = getFirebaseAdminReadiness({ env: customEnv });
    assert.equal(second.configured, true);
    const appsAfterSecond = getApps().filter((app) => app.name.startsWith('examforge-'));
    assert.equal(appsAfterSecond.length, 1);
  } finally {
    await Promise.all(
      getApps()
        .filter((app) => app.name.startsWith('examforge-'))
        .map((app) => deleteApp(app)),
    );
    resetFirebaseAdminCacheForTests();
  }
});

test('verifyFirebaseIdToken and getFirebaseTokenVerifier accept valid tokens, reject invalid/expired tokens, and normalize escaped private keys', async () => {
  const expiredError = Object.assign(new Error('Firebase ID token has expired.'), {
    code: 'auth/id-token-expired',
  });
  const { sdk, getCapturedPrivateKey, getInitCount } = createMockFirebaseSdk({
    'valid-jwt-1': { uid: 'firebase-uid-alpha' },
    'expired-jwt-1': { error: expiredError },
    'no-uid-jwt': { uid: '' },
  });

  const env = {
    FIREBASE_PROJECT_ID: 'examforge-proj',
    FIREBASE_CLIENT_EMAIL: 'admin@examforge-proj.iam.gserviceaccount.com',
    FIREBASE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nLINE1\\nLINE2\\n-----END PRIVATE KEY-----\\n',
    FIREBASE_STORAGE_BUCKET: 'examforge-proj.appspot.com',
  };

  const readiness = getFirebaseAdminReadiness({ env, sdk });
  assert.equal(readiness.configured, true);
  assert.equal(readiness.initialized, true);
  assert.equal(getInitCount(), 1);
  assert.equal(
    getCapturedPrivateKey(),
    '-----BEGIN PRIVATE KEY-----\nLINE1\nLINE2\n-----END PRIVATE KEY-----',
  );

  assert.deepEqual(await verifyFirebaseIdToken('valid-jwt-1', { env, sdk }), {
    uid: 'firebase-uid-alpha',
  });
  assert.equal(await verifyFirebaseIdToken('expired-jwt-1', { env, sdk }), null);
  assert.equal(await verifyFirebaseIdToken('malformed-jwt', { env, sdk }), null);
  assert.equal(await verifyFirebaseIdToken('no-uid-jwt', { env, sdk }), null);
  assert.equal(await verifyFirebaseIdToken('', { env, sdk }), null);

  const verifier = getFirebaseTokenVerifier({ env, sdk });
  assert.ok(verifier);
  assert.deepEqual(await verifier('valid-jwt-1'), { uid: 'firebase-uid-alpha' });
  assert.equal(await verifier('expired-jwt-1'), null);

  // Unconfigured environment returns undefined verifier and null verification
  assert.equal(getFirebaseTokenVerifier({ env: {} }), undefined);
  assert.equal(await verifyFirebaseIdToken('valid-jwt-1', { env: {} }), null);
});

test('resolveServerUserIdentity handles Firebase UIDs, expired/empty Bearer rejection, and guest fallback without downgrade', async () => {
  const mockHeaders: Record<string, string | string[]> = {};
  const mockRes: {
    getHeader: (name: string) => string | string[] | undefined;
    setHeader: (name: string, val: string | number | readonly string[]) => typeof mockRes;
  } = {
    getHeader: (name) => mockHeaders[name.toLowerCase()],
    setHeader: (name, val) => {
      mockHeaders[name.toLowerCase()] = Array.isArray(val) ? [...val] : String(val);
      return mockRes;
    },
  };

  // First obtain a real signed guest cookie
  const guestIdentity = await resolveServerUserIdentity(
    { headers: {}, ip: '127.0.0.1', secure: false },
    mockRes as never,
  );
  assert.equal(guestIdentity.isAuthenticated, false);
  assert.equal(guestIdentity.authMode, 'signed_anon_cookie');
  const setCookie = String(mockHeaders['set-cookie']);
  const cookiePair = setCookie.split(';')[0];

  // Valid Bearer token takes precedence and yields verified UID
  const authed = await resolveServerUserIdentity(
    {
      headers: {
        authorization: 'Bearer valid-jwt-1',
        cookie: cookiePair,
      },
      ip: '127.0.0.1',
      secure: false,
    },
    undefined,
    {
      verifyFirebaseToken: async (token) => (token === 'valid-jwt-1' ? { uid: 'uid-from-firebase' } : null),
    },
  );
  assert.deepEqual(authed, {
    userId: 'uid-from-firebase',
    isAuthenticated: true,
    authMode: 'firebase_bearer',
  });

  // Invalid Bearer token with valid guest cookie MUST fail 401 and NOT fall back to guest
  await assert.rejects(
    () =>
      resolveServerUserIdentity(
        {
          headers: {
            authorization: 'Bearer invalid-jwt',
            cookie: cookiePair,
          },
          ip: '127.0.0.1',
          secure: false,
        },
        undefined,
        {
          verifyFirebaseToken: async () => null,
        },
      ),
    (err: unknown) => err instanceof IdentityVerificationError && err.httpStatus === 401,
  );

  // Thrown verifier error MUST fail 401 IdentityVerificationError
  await assert.rejects(
    () =>
      resolveServerUserIdentity(
        {
          headers: {
            authorization: 'Bearer expired-jwt',
            cookie: cookiePair,
          },
          ip: '127.0.0.1',
          secure: false,
        },
        undefined,
        {
          verifyFirebaseToken: async () => {
            throw new Error('auth/id-token-expired');
          },
        },
      ),
    (err: unknown) => err instanceof IdentityVerificationError && err.httpStatus === 401,
  );

  // Bare `Authorization: Bearer` with empty token MUST fail 401 and NOT fall back to guest
  await assert.rejects(
    () =>
      resolveServerUserIdentity(
        {
          headers: {
            authorization: 'Bearer',
            cookie: cookiePair,
          },
          ip: '127.0.0.1',
          secure: false,
        },
        undefined,
        {
          verifyFirebaseToken: async () => ({ uid: 'should-not-run' }),
        },
      ),
    (err: unknown) => err instanceof IdentityVerificationError && err.httpStatus === 401,
  );
});

test('Express routes enforce verified Firebase UID over body.userId, return accurate health flags, reject invalid Bearer tokens with 401, and preserve guest access', async () => {
  const expiredError = Object.assign(new Error('Token expired'), {
    code: 'auth/id-token-expired',
  });
  const { client: mockFirestore, store: firestoreStore } = createInMemoryFirestoreMock();
  const { sdk } = createMockFirebaseSdk(
    {
      'token-student-1': { uid: 'firebase-uid-student-1' },
      'token-expired': { error: expiredError },
    },
    { firestoreClient: mockFirestore },
  );

  const ledger = new SessionUsageLedger();
  const fixedNow = new Date('2026-12-02T12:00:00.000Z');
  const configuredApp = await createExamForgeApp({
    enableVite: false,
    usageLedger: ledger,
    firebaseAdminSdk: sdk,
    env: {
      FIREBASE_PROJECT_ID: 'examforge-auth-test',
      FIREBASE_CLIENT_EMAIL: 'admin@examforge-auth-test.iam.gserviceaccount.com',
      FIREBASE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nMOCKKEY\\n-----END PRIVATE KEY-----',
      EXAMFORGE_MAX_MONTHLY_GENERATIONS: '1',
    },
    serviceOverrides: {
      objInvoker: async () => ({ text: makeValidObjResponse(), inputTokens: 50, outputTokens: 40 }),
      maxRetries: 0,
      nowProvider: () => fixedNow,
    },
  });

  const server = configuredApp.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Health reflects initialized Firebase Admin + usable Firestore without leaking secrets
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthText = await healthRes.text();
    assert.ok(!healthText.includes('MOCKKEY'));
    assert.ok(!healthText.includes('iam.gserviceaccount.com'));
    const healthJson = JSON.parse(healthText) as {
      firebaseAdminConfigured: boolean;
      persistenceMode: string;
      usageTrackingConnected: boolean;
    };
    assert.equal(healthJson.firebaseAdminConfigured, true);
    assert.equal(healthJson.persistenceMode, 'session_only');
    assert.equal(healthJson.usageTrackingConnected, true);

    // 2. Guest flow without Bearer token receives independent ef_guest_session cookie and isolated usage tracking
    const guestUsageRes = await fetch(`${baseUrl}/api/usage`);
    assert.equal(guestUsageRes.status, 200);
    const guestCookie = (guestUsageRes.headers.get('set-cookie') ?? '').split(';')[0];
    assert.match(guestCookie, /^ef_guest_session=/);
    const guestUsageJson = (await guestUsageRes.json()) as {
      authMode: string;
      isAuthenticated: boolean;
      firebaseConfigured: boolean;
      persistenceMode: string;
      usageTrackingConnected: boolean;
    };
    assert.equal(guestUsageJson.isAuthenticated, false);
    assert.equal(guestUsageJson.authMode, 'signed_anon_cookie');
    assert.equal(guestUsageJson.firebaseConfigured, true);
    assert.equal(guestUsageJson.persistenceMode, 'session_only');
    assert.equal(guestUsageJson.usageTrackingConnected, true);

    // 3. Invalid and expired Bearer tokens return 401 even when valid guest cookie is present
    for (const badToken of ['invalid-token', 'token-expired']) {
      const badUsageRes = await fetch(`${baseUrl}/api/usage`, {
        headers: {
          Authorization: `Bearer ${badToken}`,
          Cookie: guestCookie,
        },
      });
      assert.equal(badUsageRes.status, 401);
      const errJson = (await badUsageRes.json()) as { code: string };
      assert.equal(errJson.code, 'AUTHENTICATION_FAILED');
    }

    // 4. Valid Firebase token authenticates as firebase_bearer and connects to Firestore
    const authUsageRes = await fetch(`${baseUrl}/api/usage`, {
      headers: { Authorization: 'Bearer token-student-1' },
    });
    assert.equal(authUsageRes.status, 200);
    const authUsageJson = (await authUsageRes.json()) as {
      authMode: string;
      isAuthenticated: boolean;
      usageTrackingConnected: boolean;
      usage: { generationsUsed: number; generationsRemaining: number };
    };
    assert.equal(authUsageJson.authMode, 'firebase_bearer');
    assert.equal(authUsageJson.isAuthenticated, true);
    assert.equal(authUsageJson.usageTrackingConnected, true);
    assert.equal(authUsageJson.usage.generationsRemaining, 1);

    // 5. Client-supplied body.userId cannot override verified Firebase UID and charges Firestore (not session ledger)
    const makeObjBody = (spoofedUserId: string) =>
      JSON.stringify({
        userId: spoofedUserId,
        documentId: 'doc-auth-1',
        documentTitle: 'Bioenergetics Notes',
        sourceFileName: 'Bio.pdf',
        courseCode: 'BIO 101',
        courseName: 'Biology',
        pages: makeSampleObjPages(),
        config: {
          questionCount: 5,
          difficulty: 'Easy',
          questionStyle: 'Recall',
          includeExplanations: true,
          includeSourcePageReferences: true,
        },
      });

    const gen1Res = await fetch(`${baseUrl}/api/exams/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-student-1',
      },
      body: makeObjBody('spoofed-user-a'),
    });
    assert.equal(gen1Res.status, 200);
    const gen1Json = (await gen1Res.json()) as {
      usage: { sessionGenerationsUsed: number; usageTrackingConnected: boolean };
    };
    assert.equal(gen1Json.usage.sessionGenerationsUsed, 1);
    assert.equal(gen1Json.usage.usageTrackingConnected, true);
    assert.equal(
      (firestoreStore.get('usageRecords/firebase-uid-student-1_2026-12')?.generationsUsed as number) ?? 0,
      1,
    );
    assert.equal(firestoreStore.get('usageRecords/spoofed-user-a_2026-12'), undefined);
    assert.equal(ledger.getUserGenerationCount('firebase-uid-student-1', fixedNow), 0);

    // Quota was consumed under verified UID, so different spoofed body.userId still hits 429
    const gen2Res = await fetch(`${baseUrl}/api/exams/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-student-1',
      },
      body: makeObjBody('spoofed-user-b'),
    });
    assert.equal(gen2Res.status, 429);

    // Meanwhile guest identity still has its own independent 1-generation guest allowance in session ledger
    const guestGenRes = await fetch(`${baseUrl}/api/exams/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: guestCookie,
      },
      body: makeObjBody('spoofed-guest'),
    });
    assert.equal(guestGenRes.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // 5b. Auth-only SDK without Firestore fails authenticated usage/AI routes cleanly with 503 while preserving Guest
  const { sdk: authOnlySdk } = createMockFirebaseSdk({
    'token-student-1': { uid: 'firebase-uid-student-1' },
  });
  const authOnlyApp = await createExamForgeApp({
    enableVite: false,
    firebaseAdminSdk: authOnlySdk,
    env: {
      FIREBASE_PROJECT_ID: 'examforge-auth-test',
      FIREBASE_CLIENT_EMAIL: 'admin@examforge-auth-test.iam.gserviceaccount.com',
      FIREBASE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nMOCKKEY\\n-----END PRIVATE KEY-----',
    },
  });
  const authOnlyServer = authOnlyApp.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => authOnlyServer.once('listening', resolve));
  const authOnlyPort = (authOnlyServer.address() as AddressInfo).port;
  const authOnlyBase = `http://127.0.0.1:${authOnlyPort}`;
  try {
    const hRes = await fetch(`${authOnlyBase}/api/health`);
    assert.equal(hRes.status, 200);
    const hJson = (await hRes.json()) as { firebaseAdminConfigured: boolean; usageTrackingConnected: boolean };
    assert.equal(hJson.firebaseAdminConfigured, true);
    assert.equal(hJson.usageTrackingConnected, false);

    const gRes = await fetch(`${authOnlyBase}/api/usage`);
    assert.equal(gRes.status, 200);

    const aRes = await fetch(`${authOnlyBase}/api/usage`, {
      headers: { Authorization: 'Bearer token-student-1' },
    });
    assert.equal(aRes.status, 503);
    const aErr = (await aRes.json()) as { code: string };
    assert.equal(aErr.code, 'USAGE_PERSISTENCE_ERROR');
  } finally {
    await new Promise<void>((resolve) => authOnlyServer.close(() => resolve()));
  }

  // 6. Unconfigured Firebase Admin mode preserves guest access and rejects Bearer tokens with 401
  const unconfiguredApp = await createExamForgeApp({
    enableVite: false,
    env: {},
  });
  const unconfiguredServer = unconfiguredApp.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => unconfiguredServer.once('listening', resolve));
  const unconfiguredPort = (unconfiguredServer.address() as AddressInfo).port;
  const unconfiguredBase = `http://127.0.0.1:${unconfiguredPort}`;

  try {
    const healthRes = await fetch(`${unconfiguredBase}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as {
      firebaseAdminConfigured: boolean;
      persistenceMode: string;
      usageTrackingConnected: boolean;
    };
    assert.equal(healthJson.firebaseAdminConfigured, false);
    assert.equal(healthJson.persistenceMode, 'session_only');
    assert.equal(healthJson.usageTrackingConnected, false);

    const guestRes = await fetch(`${unconfiguredBase}/api/usage`);
    assert.equal(guestRes.status, 200);
    const guestJson = (await guestRes.json()) as { isAuthenticated: boolean; firebaseConfigured: boolean };
    assert.equal(guestJson.isAuthenticated, false);
    assert.equal(guestJson.firebaseConfigured, false);

    const bearerRes = await fetch(`${unconfiguredBase}/api/usage`, {
      headers: { Authorization: 'Bearer some-token' },
    });
    assert.equal(bearerRes.status, 401);
  } finally {
    await new Promise<void>((resolve) => unconfiguredServer.close(() => resolve()));
  }
});
