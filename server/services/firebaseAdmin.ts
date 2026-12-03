import crypto from 'node:crypto';
import {
  cert,
  getApps,
  initializeApp,
  type App,
  type AppOptions,
  type Credential,
} from 'firebase-admin/app';
import { getAuth, type Auth, type DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import type { FirebaseTokenVerifier } from './authContext';
import type {
  CloudBatchWriteOperation,
  CloudCollectionQueryOptions,
  CloudDocRefLike,
  CloudPersistenceClientLike,
} from './cloudPersistenceRepository';
import type {
  FirestoreDocRefLike,
  FirestoreTransactionLike,
  FirestoreUsageClientLike,
} from './usageRepository';

export interface FirebaseAdminReadiness {
  configured: boolean;
  initialized: boolean;
  firestoreInitialized: boolean;
  cloudPersistenceReady: boolean;
  projectId: string | null;
  storageBucket: string | null;
  persistenceMode: 'session_only' | 'firebase_ready';
}

export interface FirebaseAuthLike {
  verifyIdToken(idToken: string): Promise<Pick<DecodedIdToken, 'uid'> & Record<string, unknown>>;
}

export interface FirebaseAdminSdkAdapter {
  cert(serviceAccount: {
    projectId: string;
    clientEmail: string;
    privateKey: string;
  }): Credential;
  getApps(): App[];
  initializeApp(options: AppOptions, name?: string): App;
  getAuth(app: App): FirebaseAuthLike;
  getFirestore?(app: App): Firestore | FirestoreUsageClientLike | CloudPersistenceClientLike;
}

export interface FirebaseAdminOptions {
  env?: Record<string, string | undefined>;
  sdk?: FirebaseAdminSdkAdapter;
}

interface ParsedFirebaseCredentials {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  storageBucket: string | null;
  fingerprint: string;
  useDefaultAppName: boolean;
}

interface CachedFirebaseAdminInstance {
  fingerprint: string;
  app: App;
  auth: FirebaseAuthLike;
  firestore: FirestoreUsageClientLike | null;
  cloudPersistence: CloudPersistenceClientLike | null;
  projectId: string;
  storageBucket: string | null;
}

const DEFAULT_FIREBASE_SDK: FirebaseAdminSdkAdapter = {
  cert: (serviceAccount) => cert(serviceAccount),
  getApps: () => getApps(),
  initializeApp: (options, name) => (name ? initializeApp(options, name) : initializeApp(options)),
  getAuth: (app) => getAuth(app) as Auth,
  getFirestore: (app) => getFirestore(app),
};

const defaultInstanceByAppKey = new Map<string, CachedFirebaseAdminInstance>();
const failedCredentialFingerprints = new Set<string>();

function extractFirestoreProbeErrorDetails(error: unknown): {
  name: string;
  code: string | number | null;
  message: string;
} {
  const errObj =
    error && typeof error === 'object' ? (error as Record<string, unknown>) : null;
  const name =
    error instanceof Error
      ? error.name || 'Error'
      : typeof errObj?.name === 'string' && errObj.name
        ? errObj.name
        : 'UnknownError';
  const rawCode = errObj?.code;
  const code =
    typeof rawCode === 'string' || typeof rawCode === 'number' ? rawCode : null;
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof errObj?.message === 'string'
        ? errObj.message
        : typeof error === 'string'
          ? error
          : 'Unknown Firestore connection error';
  const message = rawMessage
    .replace(
      /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
      '[REDACTED_PRIVATE_KEY]',
    )
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED_TOKEN]');

  return {
    name,
    code,
    message: message || 'Unknown Firestore connection error',
  };
}

export function adaptAdminFirestoreToUsageClient(db: Firestore): FirestoreUsageClientLike {
  return {
    doc(collectionPath: string, docId: string): FirestoreDocRefLike<any> {
      return db.doc(`${collectionPath}/${docId}`) as unknown as FirestoreDocRefLike<any>;
    },
    runTransaction<T>(fn: (tx: FirestoreTransactionLike) => Promise<T>): Promise<T> {
      return db.runTransaction((adminTx) =>
        fn({
          get: (ref) => adminTx.get(ref as never) as never,
          set: (ref, data, options) => {
            if (options) {
              adminTx.set(ref as never, data as never, options);
            } else {
              adminTx.set(ref as never, data as never);
            }
          },
        }),
      );
    },
    async verifyConnection(): Promise<boolean> {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          db.doc('usageRecords/examforge-healthcheck').get(),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => reject(new Error('Firestore probe timed out')), 2_500);
          }),
        ]);
        return true;
      } catch (error) {
        const details = extractFirestoreProbeErrorDetails(error);
        console.warn(
          '[ExamForge] Firestore verifyConnection() failed (usage client):',
          details,
        );
        return false;
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
  };
}

export function adaptAdminFirestoreToCloudPersistenceClient(
  db: Firestore,
): CloudPersistenceClientLike {
  return {
    doc(fullPath: string): CloudDocRefLike {
      const ref = db.doc(fullPath);
      return {
        id: ref.id,
        path: ref.path,
        async get() {
          const snap = await ref.get();
          return {
            exists: snap.exists,
            id: snap.id,
            data: () => snap.data() as Record<string, unknown> | undefined,
          };
        },
        async set(data, options) {
          if (options) {
            await ref.set(data, options);
          } else {
            await ref.set(data);
          }
        },
        async delete() {
          await ref.delete();
        },
      };
    },
    async listCollection(
      collectionPath: string,
      options: CloudCollectionQueryOptions,
    ): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
      let query: FirebaseFirestore.Query = db.collection(collectionPath);
      if (options.equals && options.equals.length > 0) {
        for (const filter of options.equals) {
          query = query.where(filter.field, '==', filter.value);
        }
        const snap = await query.get();
        const items = snap.docs.map((doc) => ({
          id: doc.id,
          data: doc.data() as Record<string, unknown>,
        }));
        items.sort((a, b) => {
          const av = String(a.data[options.orderByField] ?? '');
          const bv = String(b.data[options.orderByField] ?? '');
          return options.orderDirection === 'asc'
            ? av.localeCompare(bv)
            : bv.localeCompare(av);
        });
        const filtered = options.startAfterValue
          ? items.filter((item) => {
              const v = String(item.data[options.orderByField] ?? '');
              return options.orderDirection === 'asc'
                ? v > options.startAfterValue!
                : v < options.startAfterValue!;
            })
          : items;
        return filtered.slice(0, options.limit);
      }

      query = query.orderBy(options.orderByField, options.orderDirection);
      if (options.startAfterValue !== undefined) {
        query = query.startAfter(options.startAfterValue);
      }
      query = query.limit(options.limit);
      const snap = await query.get();
      return snap.docs.map((doc) => ({
        id: doc.id,
        data: doc.data() as Record<string, unknown>,
      }));
    },
    async listSubcollection(
      collectionPath: string,
      orderByField?: string,
    ): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
      let query: FirebaseFirestore.Query = db.collection(collectionPath);
      if (orderByField) {
        query = query.orderBy(orderByField, 'asc');
      }
      const snap = await query.get();
      return snap.docs.map((doc) => ({
        id: doc.id,
        data: doc.data() as Record<string, unknown>,
      }));
    },
    async batchWrite(operations: CloudBatchWriteOperation[]): Promise<void> {
      const MAX_BATCH_OPS = 400;
      for (let i = 0; i < operations.length; i += MAX_BATCH_OPS) {
        const slice = operations.slice(i, i + MAX_BATCH_OPS);
        const batch = db.batch();
        for (const op of slice) {
          const ref = db.doc(op.path);
          if (op.type === 'delete') {
            batch.delete(ref);
          } else if (op.merge) {
            batch.set(ref, op.data, { merge: true });
          } else {
            batch.set(ref, op.data);
          }
        }
        await batch.commit();
      }
    },
    async verifyConnection(): Promise<boolean> {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          db.doc('users/examforge-healthcheck').get(),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => reject(new Error('Firestore probe timed out')), 2_500);
          }),
        ]);
        return true;
      } catch (error) {
        const details = extractFirestoreProbeErrorDetails(error);
        console.warn(
          '[ExamForge] Firestore verifyConnection() failed (cloud persistence client):',
          details,
        );
        return false;
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
  };
}

function toFirestoreClients(raw: unknown): {
  usageClient: FirestoreUsageClientLike | null;
  cloudPersistenceClient: CloudPersistenceClientLike | null;
} {
  if (!raw || typeof raw !== 'object') {
    return { usageClient: null, cloudPersistenceClient: null };
  }
  const candidate = raw as Partial<FirestoreUsageClientLike> &
    Partial<CloudPersistenceClientLike> &
    Partial<Firestore>;
  const isAdminFirestore =
    typeof candidate.collection === 'function' &&
    typeof candidate.doc === 'function' &&
    candidate.doc.length <= 1 &&
    typeof candidate.batch === 'function';

  if (isAdminFirestore) {
    return {
      usageClient: adaptAdminFirestoreToUsageClient(raw as Firestore),
      cloudPersistenceClient: adaptAdminFirestoreToCloudPersistenceClient(raw as Firestore),
    };
  }

  const usageClient =
    typeof candidate.doc === 'function' && typeof candidate.runTransaction === 'function'
      ? (raw as FirestoreUsageClientLike)
      : null;

  const cloudPersistenceClient =
    typeof candidate.doc === 'function' &&
    typeof candidate.listCollection === 'function' &&
    typeof candidate.listSubcollection === 'function' &&
    typeof candidate.batchWrite === 'function'
      ? (raw as CloudPersistenceClientLike)
      : null;

  return { usageClient, cloudPersistenceClient };
}

function sanitizeEnvValue(raw: string | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('MY_')) return null;
  return trimmed;
}

/**
 * Normalizes a Firebase service-account private key loaded from environment variables.
 * Converts escaped `\n` / `\r\n` sequences to real newlines and strips accidental wrapping quotes.
 */
export function normalizeFirebasePrivateKey(rawPrivateKey: string | undefined): string | null {
  if (typeof rawPrivateKey !== 'string') return null;
  let value = rawPrivateKey.trim();
  if (!value || value.startsWith('MY_')) return null;

  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }

  value = value.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').replace(/\r\n/g, '\n').trim();
  return value || null;
}

function parseFirebaseCredentials(
  env: Record<string, string | undefined>,
): {
  projectId: string | null;
  storageBucket: string | null;
  credentials: ParsedFirebaseCredentials | null;
} {
  const projectId = sanitizeEnvValue(env.FIREBASE_PROJECT_ID);
  const clientEmail = sanitizeEnvValue(env.FIREBASE_CLIENT_EMAIL);
  const privateKey = normalizeFirebasePrivateKey(env.FIREBASE_PRIVATE_KEY);
  const storageBucket = sanitizeEnvValue(env.FIREBASE_STORAGE_BUCKET);

  const emailLooksValid = Boolean(
    clientEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail),
  );

  if (!projectId || !clientEmail || !emailLooksValid || !privateKey) {
    return {
      projectId,
      storageBucket,
      credentials: null,
    };
  }

  const fingerprint = crypto
    .createHash('sha256')
    .update(`${projectId}\0${clientEmail}\0${privateKey}\0${storageBucket ?? ''}`)
    .digest('hex');

  return {
    projectId,
    storageBucket,
    credentials: {
      projectId,
      clientEmail,
      privateKey,
      storageBucket,
      fingerprint,
      useDefaultAppName: env === process.env,
    },
  };
}

function getOrInitializeFirebaseInstance(
  options: FirebaseAdminOptions = {},
): {
  readiness: FirebaseAdminReadiness;
  auth: FirebaseAuthLike | null;
  firestore: FirestoreUsageClientLike | null;
  cloudPersistence: CloudPersistenceClientLike | null;
} {
  const env = options.env ?? process.env;
  const sdk = options.sdk ?? DEFAULT_FIREBASE_SDK;
  const parsed = parseFirebaseCredentials(env);

  if (!parsed.credentials) {
    return {
      readiness: {
        configured: false,
        initialized: false,
        firestoreInitialized: false,
        cloudPersistenceReady: false,
        projectId: parsed.projectId,
        storageBucket: parsed.storageBucket,
        persistenceMode: 'session_only',
      },
      auth: null,
      firestore: null,
      cloudPersistence: null,
    };
  }

  const creds = parsed.credentials;
  const appName = creds.useDefaultAppName
    ? '[DEFAULT]'
    : `examforge-${creds.fingerprint.slice(0, 12)}`;
  const cacheKey = options.sdk ? `custom:${appName}:${creds.fingerprint}` : appName;

  const cached = defaultInstanceByAppKey.get(cacheKey);
  if (cached && cached.fingerprint === creds.fingerprint) {
    return {
      readiness: {
        configured: true,
        initialized: true,
        firestoreInitialized: Boolean(cached.firestore),
        cloudPersistenceReady: Boolean(cached.cloudPersistence),
        projectId: cached.projectId,
        storageBucket: cached.storageBucket,
        persistenceMode: cached.cloudPersistence ? 'firebase_ready' : 'session_only',
      },
      auth: cached.auth,
      firestore: cached.firestore,
      cloudPersistence: cached.cloudPersistence,
    };
  }

  if (failedCredentialFingerprints.has(creds.fingerprint) && !options.sdk) {
    return {
      readiness: {
        configured: false,
        initialized: false,
        firestoreInitialized: false,
        cloudPersistenceReady: false,
        projectId: parsed.projectId,
        storageBucket: parsed.storageBucket,
        persistenceMode: 'session_only',
      },
      auth: null,
      firestore: null,
      cloudPersistence: null,
    };
  }

  try {
    const existingApp = sdk.getApps().find((candidate) => candidate.name === appName);
    let app: App;
    if (existingApp) {
      app = existingApp;
    } else {
      const credential = sdk.cert({
        projectId: creds.projectId,
        clientEmail: creds.clientEmail,
        privateKey: creds.privateKey,
      });
      const appOptions: AppOptions = {
        credential,
        projectId: creds.projectId,
        ...(creds.storageBucket ? { storageBucket: creds.storageBucket } : {}),
      };
      app = creds.useDefaultAppName
        ? sdk.initializeApp(appOptions)
        : sdk.initializeApp(appOptions, appName);
    }

    const auth = sdk.getAuth(app);
    if (!auth || typeof auth.verifyIdToken !== 'function') {
      throw new Error('Firebase Auth instance is unavailable.');
    }

    let firestore: FirestoreUsageClientLike | null = null;
    let cloudPersistence: CloudPersistenceClientLike | null = null;
    if (typeof sdk.getFirestore === 'function') {
      try {
        const adapted = toFirestoreClients(sdk.getFirestore(app));
        firestore = adapted.usageClient;
        cloudPersistence = adapted.cloudPersistenceClient;
      } catch {
        firestore = null;
        cloudPersistence = null;
      }
    }

    if (!options.sdk) {
      defaultInstanceByAppKey.set(cacheKey, {
        fingerprint: creds.fingerprint,
        app,
        auth,
        firestore,
        cloudPersistence,
        projectId: creds.projectId,
        storageBucket: creds.storageBucket,
      });
    }

    return {
      readiness: {
        configured: true,
        initialized: true,
        firestoreInitialized: Boolean(firestore),
        cloudPersistenceReady: Boolean(cloudPersistence),
        projectId: creds.projectId,
        storageBucket: creds.storageBucket,
        persistenceMode: cloudPersistence ? 'firebase_ready' : 'session_only',
      },
      auth,
      firestore,
      cloudPersistence,
    };
  } catch {
    if (!options.sdk && !failedCredentialFingerprints.has(creds.fingerprint)) {
      failedCredentialFingerprints.add(creds.fingerprint);
      console.warn(
        '[ExamForge] Firebase Admin initialization skipped: invalid or unusable service account configuration.',
      );
    }
    return {
      readiness: {
        configured: false,
        initialized: false,
        firestoreInitialized: false,
        cloudPersistenceReady: false,
        projectId: parsed.projectId,
        storageBucket: parsed.storageBucket,
        persistenceMode: 'session_only',
      },
      auth: null,
      firestore: null,
      cloudPersistence: null,
    };
  }
}

export function getFirebaseAdminReadiness(
  options: FirebaseAdminOptions = {},
): FirebaseAdminReadiness {
  return getOrInitializeFirebaseInstance(options).readiness;
}

export function getFirebaseFirestoreUsageClient(
  options: FirebaseAdminOptions = {},
): FirestoreUsageClientLike | null {
  const { readiness, firestore } = getOrInitializeFirebaseInstance(options);
  if (!readiness.initialized || !firestore) {
    return null;
  }
  return firestore;
}

export function getFirebaseCloudPersistenceClient(
  options: FirebaseAdminOptions = {},
): CloudPersistenceClientLike | null {
  const { readiness, cloudPersistence } = getOrInitializeFirebaseInstance(options);
  if (!readiness.initialized || !cloudPersistence) {
    return null;
  }
  return cloudPersistence;
}

export async function verifyFirebaseIdToken(
  idToken: string,
  options: FirebaseAdminOptions = {},
): Promise<{ uid: string } | null> {
  if (typeof idToken !== 'string') return null;
  const trimmedToken = idToken.trim();
  if (!trimmedToken || trimmedToken.length > 16_384) {
    return null;
  }

  const { readiness, auth } = getOrInitializeFirebaseInstance(options);
  if (!readiness.initialized || !auth) {
    return null;
  }

  try {
    const decoded = await auth.verifyIdToken(trimmedToken);
    if (!decoded || typeof decoded.uid !== 'string') {
      return null;
    }
    const uid = decoded.uid.trim();
    if (!uid) return null;
    return { uid };
  } catch {
    return null;
  }
}

export function getFirebaseTokenVerifier(
  options: FirebaseAdminOptions = {},
): FirebaseTokenVerifier | undefined {
  const { readiness, auth } = getOrInitializeFirebaseInstance(options);
  if (!readiness.initialized || !auth) {
    return undefined;
  }

  return async (idToken: string) => {
    if (typeof idToken !== 'string') return null;
    const trimmedToken = idToken.trim();
    if (!trimmedToken || trimmedToken.length > 16_384) {
      return null;
    }
    try {
      const decoded = await auth.verifyIdToken(trimmedToken);
      if (!decoded || typeof decoded.uid !== 'string') {
        return null;
      }
      const uid = decoded.uid.trim();
      return uid ? { uid } : null;
    } catch {
      return null;
    }
  };
}

export function resetFirebaseAdminCacheForTests(): void {
  defaultInstanceByAppKey.clear();
  failedCredentialFingerprints.clear();
}
