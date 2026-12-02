import { getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';

export interface FirebaseClientConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

export interface FirebaseClientConfigurationStatus {
  configured: boolean;
  missingRequiredKeys: Array<
    | 'VITE_FIREBASE_API_KEY'
    | 'VITE_FIREBASE_AUTH_DOMAIN'
    | 'VITE_FIREBASE_PROJECT_ID'
    | 'VITE_FIREBASE_APP_ID'
  >;
  storageConfigured: boolean;
}

function readImportMetaEnv(): Record<string, string | undefined> {
  const meta = import.meta as unknown as { env?: Record<string, string | undefined> };
  return meta.env ?? {};
}

function sanitizeClientEnvValue(raw: string | undefined): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('MY_')) return '';
  return trimmed;
}

export function getFirebaseClientConfig(
  env: Record<string, string | undefined> = readImportMetaEnv(),
): FirebaseClientConfig {
  return {
    apiKey: sanitizeClientEnvValue(env.VITE_FIREBASE_API_KEY),
    authDomain: sanitizeClientEnvValue(env.VITE_FIREBASE_AUTH_DOMAIN),
    projectId: sanitizeClientEnvValue(env.VITE_FIREBASE_PROJECT_ID),
    storageBucket: sanitizeClientEnvValue(env.VITE_FIREBASE_STORAGE_BUCKET),
    messagingSenderId: sanitizeClientEnvValue(env.VITE_FIREBASE_MESSAGING_SENDER_ID),
    appId: sanitizeClientEnvValue(env.VITE_FIREBASE_APP_ID),
  };
}

export function getFirebaseConfigurationStatus(
  env: Record<string, string | undefined> = readImportMetaEnv(),
): FirebaseClientConfigurationStatus {
  const cfg = getFirebaseClientConfig(env);
  const missingRequiredKeys: FirebaseClientConfigurationStatus['missingRequiredKeys'] = [];

  if (!cfg.apiKey) missingRequiredKeys.push('VITE_FIREBASE_API_KEY');
  if (!cfg.authDomain) missingRequiredKeys.push('VITE_FIREBASE_AUTH_DOMAIN');
  if (!cfg.projectId) missingRequiredKeys.push('VITE_FIREBASE_PROJECT_ID');
  if (!cfg.appId) missingRequiredKeys.push('VITE_FIREBASE_APP_ID');

  return {
    configured: missingRequiredKeys.length === 0,
    missingRequiredKeys,
    storageConfigured: Boolean(cfg.storageBucket),
  };
}

export function isFirebaseClientConfigured(
  env: Record<string, string | undefined> = readImportMetaEnv(),
): boolean {
  return getFirebaseConfigurationStatus(env).configured;
}

export function buildFirebaseOptions(cfg: FirebaseClientConfig): FirebaseOptions {
  const options: FirebaseOptions = {
    apiKey: cfg.apiKey,
    authDomain: cfg.authDomain,
    projectId: cfg.projectId,
    appId: cfg.appId,
  };
  if (cfg.storageBucket) {
    options.storageBucket = cfg.storageBucket;
  }
  if (cfg.messagingSenderId) {
    options.messagingSenderId = cfg.messagingSenderId;
  }
  return options;
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;

export function getFirebaseClientApp(
  env: Record<string, string | undefined> = readImportMetaEnv(),
): FirebaseApp | null {
  if (!isFirebaseClientConfigured(env)) {
    return null;
  }
  if (cachedApp) {
    return cachedApp;
  }
  try {
    const existing = getApps()[0];
    cachedApp = existing ?? initializeApp(buildFirebaseOptions(getFirebaseClientConfig(env)));
    return cachedApp;
  } catch {
    return null;
  }
}

export function getFirebaseClientAuth(
  env: Record<string, string | undefined> = readImportMetaEnv(),
): Auth | null {
  if (cachedAuth) {
    return cachedAuth;
  }
  const app = getFirebaseClientApp(env);
  if (!app) {
    return null;
  }
  try {
    cachedAuth = getAuth(app);
    return cachedAuth;
  } catch {
    return null;
  }
}
