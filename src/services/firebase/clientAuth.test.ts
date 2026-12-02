import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  getFirebaseClientConfig,
  getFirebaseConfigurationStatus,
  isFirebaseClientConfigured,
} from './config';
import {
  AuthTokenRetrievalError,
  createFirebaseAuthService,
  mapFirebaseAuthError,
  type FirebaseAuthLike,
  type FirebaseAuthSdkAdapter,
  type FirebaseUserLike,
} from './authService';
import { AuthProvider, deriveAuthSessionStatus, useAuth } from '../../context/AuthContext';
import {
  ExamApiError,
  fetchServerUsage,
  generateObjectiveExam,
  generateSmartSummary,
  generateTheoryExam,
  resetApiAuthTokenProvider,
  setApiAuthTokenProvider,
  validateUploadWithServerPolicy,
  verifyQuestionSet,
} from '../api/examApi';
import {
  buildIsolatedWorkspaceState,
  filterDocumentsForProfile,
  filterQuestionSetsForProfile,
  filterSummariesForProfile,
  getAccountScopeKey,
} from '../../utils/authIsolation';
import type { DocumentRecord, QuestionSet, SummaryRecord } from '../../types/domain';

function createMockFirebaseClientAuthSdk(options: {
  configured?: boolean;
  initialUser?: FirebaseUserLike | null;
} = {}) {
  const configured = options.configured ?? true;
  const authInstance: FirebaseAuthLike = {
    currentUser: options.initialUser ?? null,
  };
  let listener: ((user: FirebaseUserLike | null) => void) | null = null;
  let updatedDisplayName: string | null = null;
  let resetEmailSentTo: string | null = null;
  let signOutCalled = false;

  const notify = (nextUser: FirebaseUserLike | null) => {
    authInstance.currentUser = nextUser;
    listener?.(nextUser);
  };

  const sdk: FirebaseAuthSdkAdapter = {
    isConfigured: () => configured,
    getAuthInstance: () => (configured ? authInstance : null),
    async createUserWithEmailAndPassword(_auth, email, password) {
      if (email === 'exists@university.edu') {
        throw Object.assign(new Error('Email in use'), { code: 'auth/email-already-in-use' });
      }
      if (password.length < 8) {
        throw Object.assign(new Error('Weak password'), { code: 'auth/weak-password' });
      }
      const created: FirebaseUserLike = {
        uid: 'uid-new-student',
        email,
        displayName: null,
        emailVerified: false,
        getIdToken: async (forceRefresh) => (forceRefresh ? 'fresh-reg-token' : 'reg-token'),
      };
      notify(created);
      return { user: created };
    },
    async signInWithEmailAndPassword(_auth, email, password) {
      if (email === 'network@university.edu') {
        throw Object.assign(new Error('Network down'), { code: 'auth/network-request-failed' });
      }
      if (password !== 'CorrectPass1') {
        throw Object.assign(new Error('Bad credentials'), { code: 'auth/invalid-credential' });
      }
      const signedIn: FirebaseUserLike = {
        uid: 'uid-existing-student',
        email,
        displayName: 'Amina Bello',
        emailVerified: true,
        getIdToken: async (forceRefresh) => (forceRefresh ? 'fresh-login-token' : 'login-token'),
      };
      notify(signedIn);
      return { user: signedIn };
    },
    async sendPasswordResetEmail(_auth, email) {
      if (email === 'bad-config@university.edu') {
        throw Object.assign(new Error('Invalid API key'), { code: 'auth/invalid-api-key' });
      }
      resetEmailSentTo = email;
    },
    async signOut() {
      signOutCalled = true;
      notify(null);
    },
    async updateProfile(user, profile) {
      updatedDisplayName = profile.displayName ?? null;
      user.displayName = updatedDisplayName;
    },
    onAuthStateChanged(_auth, callback) {
      listener = callback;
      callback(authInstance.currentUser);
      return () => {
        if (listener === callback) listener = null;
      };
    },
  };

  return {
    sdk,
    authInstance,
    emitUser: notify,
    getUpdatedDisplayName: () => updatedDisplayName,
    getResetEmailSentTo: () => resetEmailSentTo,
    wasSignOutCalled: () => signOutCalled,
  };
}

test('Firebase client config supports optional storageBucket and handles missing configuration safely', () => {
  const emptyStatus = getFirebaseConfigurationStatus({});
  assert.equal(emptyStatus.configured, false);
  assert.deepEqual(emptyStatus.missingRequiredKeys, [
    'VITE_FIREBASE_API_KEY',
    'VITE_FIREBASE_AUTH_DOMAIN',
    'VITE_FIREBASE_PROJECT_ID',
    'VITE_FIREBASE_APP_ID',
  ]);
  assert.equal(isFirebaseClientConfigured({}), false);

  // Valid without VITE_FIREBASE_STORAGE_BUCKET or VITE_FIREBASE_MESSAGING_SENDER_ID
  const authOnlyEnv = {
    VITE_FIREBASE_API_KEY: 'test-public-web-key',
    VITE_FIREBASE_AUTH_DOMAIN: 'examforge.firebaseapp.com',
    VITE_FIREBASE_PROJECT_ID: 'examforge',
    VITE_FIREBASE_APP_ID: '1:12345:web:abcdef',
  };
  assert.equal(isFirebaseClientConfigured(authOnlyEnv), true);
  const status = getFirebaseConfigurationStatus(authOnlyEnv);
  assert.equal(status.configured, true);
  assert.equal(status.storageConfigured, false);
  assert.equal(getFirebaseClientConfig(authOnlyEnv).storageBucket, '');
});

test('firebaseAuthService implements registration, login, password reset, sign-out, auth state observer, and friendly error mapping', async () => {
  const { sdk, getUpdatedDisplayName, getResetEmailSentTo, wasSignOutCalled } =
    createMockFirebaseClientAuthSdk({ configured: true });
  const service = createFirebaseAuthService(sdk);

  const observedStates: Array<string | null> = [];
  const unsubscribe = service.subscribeToAuthState((u) => {
    observedStates.push(u?.uid ?? null);
  });
  assert.deepEqual(observedStates, [null]);

  // Registration + display name update
  const regOk = await service.registerWithEmail({
    fullName: 'Chidi Okonkwo',
    universityEmail: 'chidi@university.edu',
    password: 'Password123',
  });
  assert.equal(regOk.code, 'OK');
  assert.equal(regOk.connected, true);
  assert.equal(getUpdatedDisplayName(), 'Chidi Okonkwo');
  assert.equal(service.getCurrentUser()?.uid, 'uid-new-student');
  assert.equal(await service.getCurrentIdToken(), 'reg-token');

  // Duplicate email error
  const regDup = await service.registerWithEmail({
    fullName: 'Duplicate User',
    universityEmail: 'exists@university.edu',
    password: 'Password123',
  });
  assert.equal(regDup.code, 'AUTH_ERROR');
  assert.match(regDup.message, /already exists/i);

  // Sign-out
  const logoutRes = await service.logout();
  assert.equal(logoutRes.code, 'OK');
  assert.equal(wasSignOutCalled(), true);
  assert.equal(service.getCurrentUser(), null);
  assert.equal(await service.getCurrentIdToken(), null);

  // Incorrect login vs valid login
  const badLogin = await service.loginWithEmail({
    email: 'amina@university.edu',
    password: 'WrongPassword1',
  });
  assert.equal(badLogin.code, 'AUTH_ERROR');
  assert.match(badLogin.message, /incorrect email or password/i);

  const netErr = await service.loginWithEmail({
    email: 'network@university.edu',
    password: 'CorrectPass1',
  });
  assert.equal(netErr.code, 'NETWORK_ERROR');

  const okLogin = await service.loginWithEmail({
    email: 'amina@university.edu',
    password: 'CorrectPass1',
  });
  assert.equal(okLogin.code, 'OK');
  assert.equal(await service.getCurrentIdToken(), 'login-token');
  assert.equal(await service.getCurrentIdToken(true), 'fresh-login-token');

  // Password reset
  const resetOk = await service.sendPasswordReset('amina@university.edu');
  assert.equal(resetOk.code, 'OK');
  assert.equal(getResetEmailSentTo(), 'amina@university.edu');

  const resetConfigErr = await service.sendPasswordReset('bad-config@university.edu');
  assert.equal(resetConfigErr.code, 'FIREBASE_NOT_CONNECTED');

  assert.deepEqual(observedStates, [null, 'uid-new-student', null, 'uid-existing-student']);
  unsubscribe();

  assert.equal(mapFirebaseAuthError({ code: 'auth/invalid-email' }).code, 'VALIDATION_ERROR');
  assert.equal(mapFirebaseAuthError({ code: 'auth/weak-password' }).code, 'VALIDATION_ERROR');
});

test('Guest mode works cleanly without Firebase configuration and never returns fake tokens', async () => {
  const { sdk } = createMockFirebaseClientAuthSdk({ configured: false });
  const service = createFirebaseAuthService(sdk);

  assert.equal(service.isConnected(), false);
  let callbackUid: string | null = 'unset';
  const unsub = service.subscribeToAuthState((u) => {
    callbackUid = u?.uid ?? null;
  });
  assert.equal(callbackUid, null);
  unsub();

  assert.equal(await service.getCurrentIdToken(), null);
  const reg = await service.registerWithEmail({
    fullName: 'Guest Test',
    universityEmail: 'guest@university.edu',
    password: 'Password123',
  });
  assert.equal(reg.code, 'FIREBASE_NOT_CONNECTED');
  assert.equal(reg.connected, false);
});

test('deriveAuthSessionStatus and AuthProvider cleanly distinguish loading, authenticated, guest, and unauthenticated states', () => {
  assert.equal(
    deriveAuthSessionStatus({ authReady: false, user: null, guestModeActive: false }),
    'loading',
  );
  assert.equal(
    deriveAuthSessionStatus({
      authReady: true,
      user: { uid: 'u1', email: 'a@b.edu', displayName: 'A', emailVerified: true },
      guestModeActive: false,
    }),
    'authenticated',
  );
  assert.equal(
    deriveAuthSessionStatus({ authReady: true, user: null, guestModeActive: true }),
    'guest',
  );
  assert.equal(
    deriveAuthSessionStatus({ authReady: true, user: null, guestModeActive: false }),
    'unauthenticated',
  );

  const { sdk } = createMockFirebaseClientAuthSdk({ configured: false });
  const unconfiguredService = createFirebaseAuthService(sdk);

  const Probe: React.FC = () => {
    const auth = useAuth();
    return React.createElement(
      'div',
      null,
      `${auth.status}|configured=${String(auth.isFirebaseConfigured)}`,
    );
  };

  const html = renderToStaticMarkup(
    React.createElement(AuthProvider, {
      authService: unconfiguredService,
      children: React.createElement(Probe),
    }),
  );
  assert.ok(html.includes('unauthenticated|configured=false'));
});

test('examApi attaches dynamic Bearer token (and refreshes on 401) for authenticated calls, omits Bearer for guests, and never downgrades on token retrieval failure', async () => {
  const originalFetch = globalThis.fetch;
  const recordedRequests: Array<{ url: string; authHeader: string | null; acceptHeader: string | null }> = [];

  try {
    // 1. Authenticated requests (including SSE & 401 refresh retry)
    let forceRefreshCount = 0;
    setApiAuthTokenProvider(async (forceRefresh) => {
      if (forceRefresh) {
        forceRefreshCount += 1;
        return 'refreshed-firebase-jwt';
      }
      return 'initial-firebase-jwt';
    });

    let firstGenerateAttempt = true;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const url = String(input);
      const authHeader = headers.Authorization ?? null;
      const acceptHeader = headers.Accept ?? null;
      recordedRequests.push({ url, authHeader, acceptHeader });

      if (url.endsWith('/api/exams/generate') && firstGenerateAttempt) {
        firstGenerateAttempt = false;
        return new Response(JSON.stringify({ error: 'Token expired' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.endsWith('/api/summaries/generate')) {
        const sseBody = [
          'event: progress\ndata: {"stage":"planning","message":"Starting"}\n\n',
          'event: result\ndata: {"summary":{"id":"sum-1","title":"OK"},"metadata":{"sectionsProcessed":1}}\n\n',
        ].join('');
        return new Response(sseBody, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }

      return new Response(JSON.stringify({ ok: true, allowed: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await fetchServerUsage();
    await validateUploadWithServerPolicy({ fileSizeBytes: 1024, currentMonthlyUploads: 0 });
    await generateObjectiveExam({} as never);
    await generateTheoryExam({} as never);
    await verifyQuestionSet({} as never);
    const sseResult = await generateSmartSummary({} as never, { onProgress: () => undefined });
    assert.equal(sseResult.summary.id, 'sum-1');

    assert.equal(forceRefreshCount, 1);
    assert.equal(recordedRequests[0].authHeader, 'Bearer initial-firebase-jwt');
    assert.equal(recordedRequests[2].authHeader, 'Bearer initial-firebase-jwt');
    assert.equal(recordedRequests[3].authHeader, 'Bearer refreshed-firebase-jwt');
    const sseReq = recordedRequests.find((r) => r.url.endsWith('/api/summaries/generate'));
    assert.equal(sseReq?.authHeader, 'Bearer initial-firebase-jwt');
    assert.ok(sseReq?.acceptHeader?.includes('text/event-stream'));

    // 2. Guest mode sends NO Authorization header
    recordedRequests.length = 0;
    setApiAuthTokenProvider(async () => null);
    await fetchServerUsage();
    await validateUploadWithServerPolicy({ fileSizeBytes: 1024, currentMonthlyUploads: 0 });
    await generateObjectiveExam({} as never);
    await generateSmartSummary({} as never, { onProgress: () => undefined });
    for (const req of recordedRequests) {
      assert.equal(req.authHeader, null);
    }

    // 3. Token retrieval failure must NOT downgrade silently to guest (0 fetch calls made)
    recordedRequests.length = 0;
    const { sdk } = createMockFirebaseClientAuthSdk({
      configured: true,
      initialUser: {
        uid: 'uid-broken-token',
        email: 'broken@university.edu',
        displayName: 'Broken Token User',
        emailVerified: true,
        getIdToken: async () => {
          throw new Error('Firebase token refresh failed');
        },
      },
    });
    const brokenService = createFirebaseAuthService(sdk);
    await assert.rejects(
      () => brokenService.getCurrentIdToken(),
      (err: unknown) => err instanceof AuthTokenRetrievalError,
    );

    setApiAuthTokenProvider((forceRefresh) => brokenService.getCurrentIdToken(forceRefresh));
    for (const call of [
      () => fetchServerUsage(),
      () => validateUploadWithServerPolicy({ fileSizeBytes: 1024, currentMonthlyUploads: 0 }),
      () => generateObjectiveExam({} as never),
      () => generateTheoryExam({} as never),
      () => verifyQuestionSet({} as never),
      () => generateSmartSummary({} as never, { onProgress: () => undefined }),
    ]) {
      await assert.rejects(
        call,
        (err: unknown) => err instanceof ExamApiError && err.code === 'TOKEN_RETRIEVAL_FAILED',
      );
    }
    assert.equal(recordedRequests.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    resetApiAuthTokenProvider();
  }
});

test('Account isolation helpers separate demo state, prevent cross-account leakage, and clear private records on sign-out/switch', () => {
  const guestState = buildIsolatedWorkspaceState('guest', null);
  assert.equal(guestState.accountScopeKey, 'guest');
  assert.equal(guestState.profile.isDemoAccount, true);
  assert.ok(guestState.documents.length > 0);
  assert.ok(guestState.questionSets.length > 0);
  assert.ok(guestState.summaries.length > 0);

  const aliceState = buildIsolatedWorkspaceState('authenticated', {
    uid: 'uid-alice',
    email: 'alice@university.edu',
    displayName: 'Alice Student',
    emailVerified: true,
  });
  assert.equal(aliceState.accountScopeKey, 'auth:uid-alice');
  assert.equal(aliceState.profile.id, 'uid-alice');
  assert.equal(aliceState.profile.isDemoAccount, false);
  assert.deepEqual(aliceState.documents, []);
  assert.deepEqual(aliceState.questionSets, []);
  assert.deepEqual(aliceState.summaries, []);
  assert.deepEqual(aliceState.recentActivity, []);

  // Switching to Bob wipes Alice's in-memory workspace completely
  const bobState = buildIsolatedWorkspaceState('authenticated', {
    uid: 'uid-bob',
    email: 'bob@university.edu',
    displayName: 'Bob Student',
    emailVerified: true,
  });
  assert.notEqual(
    getAccountScopeKey('authenticated', { uid: 'uid-alice', email: null, displayName: null, emailVerified: false }),
    getAccountScopeKey('authenticated', { uid: 'uid-bob', email: null, displayName: null, emailVerified: false }),
  );
  assert.deepEqual(bobState.documents, []);
  assert.equal(bobState.profile.id, 'uid-bob');

  // Filters block cross-owner documents/summaries and demo question sets inside authenticated workspaces
  const mixedDocs: DocumentRecord[] = [
    { ...guestState.documents[0], ownerId: 'demo-student-01', isDemonstrationData: true },
    { ...guestState.documents[0], id: 'doc-alice', ownerId: 'uid-alice', isDemonstrationData: false },
    { ...guestState.documents[0], id: 'doc-bob', ownerId: 'uid-bob', isDemonstrationData: false },
  ];
  assert.deepEqual(
    filterDocumentsForProfile(mixedDocs, aliceState.profile).map((d) => d.id),
    ['doc-alice'],
  );
  assert.deepEqual(
    filterDocumentsForProfile(mixedDocs, guestState.profile).map((d) => d.id),
    [guestState.documents[0].id],
  );

  const mixedSets: QuestionSet[] = [
    { ...guestState.questionSets[0], id: 'demo-set', isDemonstrationData: true },
    { ...guestState.questionSets[0], id: 'alice-private-set', isDemonstrationData: false },
  ];
  assert.deepEqual(
    filterQuestionSetsForProfile(mixedSets, aliceState.profile).map((s) => s.id),
    ['alice-private-set'],
  );

  const mixedSummaries: SummaryRecord[] = [
    { ...guestState.summaries[0], id: 'demo-sum', ownerId: 'demo-student-01', isDemonstrationData: true },
    { ...guestState.summaries[0], id: 'alice-sum', ownerId: 'uid-alice', isDemonstrationData: false },
  ];
  assert.deepEqual(
    filterSummariesForProfile(mixedSummaries, aliceState.profile).map((s) => s.id),
    ['alice-sum'],
  );
});
