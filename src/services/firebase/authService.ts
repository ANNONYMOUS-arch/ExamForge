import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  type Auth,
  type Unsubscribe,
  type User,
} from 'firebase/auth';
import type { AuthActionResult, AuthUserSummary } from '../../types/domain';
import {
  getFirebaseClientAuth,
  isFirebaseClientConfigured,
} from './config';

export interface RegistrationPayload {
  fullName: string;
  universityEmail: string;
  password: string;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export class AuthTokenRetrievalError extends Error {
  readonly code = 'TOKEN_RETRIEVAL_FAILED';

  constructor(
    message = 'Unable to verify your login session. Please sign in again.',
  ) {
    super(message);
    this.name = 'AuthTokenRetrievalError';
  }
}

export interface FirebaseUserLike {
  uid: string;
  email: string | null;
  displayName: string | null;
  emailVerified: boolean;
  getIdToken(forceRefresh?: boolean): Promise<string>;
}

export interface FirebaseAuthLike {
  currentUser: FirebaseUserLike | null;
}

export interface FirebaseAuthSdkAdapter {
  isConfigured(): boolean;
  getAuthInstance(): FirebaseAuthLike | null;
  createUserWithEmailAndPassword(
    auth: FirebaseAuthLike,
    email: string,
    password: string,
  ): Promise<{ user: FirebaseUserLike }>;
  signInWithEmailAndPassword(
    auth: FirebaseAuthLike,
    email: string,
    password: string,
  ): Promise<{ user: FirebaseUserLike }>;
  sendPasswordResetEmail(auth: FirebaseAuthLike, email: string): Promise<void>;
  signOut(auth: FirebaseAuthLike): Promise<void>;
  updateProfile(user: FirebaseUserLike, profile: { displayName?: string }): Promise<void>;
  onAuthStateChanged(
    auth: FirebaseAuthLike,
    callback: (user: FirebaseUserLike | null) => void,
  ): Unsubscribe;
}

const DEFAULT_FIREBASE_AUTH_SDK: FirebaseAuthSdkAdapter = {
  isConfigured: () => isFirebaseClientConfigured(),
  getAuthInstance: () => getFirebaseClientAuth() as FirebaseAuthLike | null,
  createUserWithEmailAndPassword: (auth, email, password) =>
    createUserWithEmailAndPassword(auth as Auth, email, password),
  signInWithEmailAndPassword: (auth, email, password) =>
    signInWithEmailAndPassword(auth as Auth, email, password),
  sendPasswordResetEmail: (auth, email) =>
    sendPasswordResetEmail(auth as Auth, email),
  signOut: (auth) => signOut(auth as Auth),
  updateProfile: (user, profile) => updateProfile(user as User, profile),
  onAuthStateChanged: (auth, callback) =>
    onAuthStateChanged(auth as Auth, callback as (u: User | null) => void),
};

export function toAuthUserSummary(
  user: FirebaseUserLike | null | undefined,
): AuthUserSummary | null {
  if (!user || !user.uid) return null;
  return {
    uid: user.uid,
    email: user.email ?? null,
    displayName: user.displayName ?? null,
    emailVerified: Boolean(user.emailVerified),
  };
}

export function mapFirebaseAuthError(error: unknown): AuthActionResult {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';

  switch (code) {
    case 'auth/invalid-email':
      return {
        connected: true,
        code: 'VALIDATION_ERROR',
        message: 'Enter a valid email address.',
      };
    case 'auth/weak-password':
      return {
        connected: true,
        code: 'VALIDATION_ERROR',
        message: 'Password is too weak. Use at least 8 characters with letters and numbers.',
      };
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return {
        connected: true,
        code: 'AUTH_ERROR',
        message: 'Incorrect email or password. Please check your details and try again.',
      };
    case 'auth/email-already-in-use':
      return {
        connected: true,
        code: 'AUTH_ERROR',
        message:
          'An account with this email address already exists. Sign in or reset your password instead.',
      };
    case 'auth/too-many-requests':
      return {
        connected: true,
        code: 'AUTH_ERROR',
        message: 'Too many authentication attempts. Please wait a moment and try again.',
      };
    case 'auth/user-disabled':
      return {
        connected: true,
        code: 'AUTH_ERROR',
        message: 'This student account has been disabled. Contact support for assistance.',
      };
    case 'auth/network-request-failed':
      return {
        connected: true,
        code: 'NETWORK_ERROR',
        message:
          'Network error while contacting authentication services. Check your connection and retry.',
      };
    case 'auth/invalid-api-key':
    case 'auth/app-not-authorized':
    case 'auth/unauthorized-domain':
    case 'auth/operation-not-allowed':
    case 'auth/configuration-not-found':
    case 'auth/project-not-found':
      return {
        connected: false,
        code: 'FIREBASE_NOT_CONNECTED',
        message:
          'Firebase Authentication is not properly configured for this domain or project. Use guest mode in the meantime or check your Firebase web configuration.',
      };
    default:
      return {
        connected: true,
        code: 'AUTH_ERROR',
        message: 'Authentication could not be completed. Please try again.',
      };
  }
}

export function createFirebaseAuthService(
  sdk: FirebaseAuthSdkAdapter = DEFAULT_FIREBASE_AUTH_SDK,
) {
  let latestObservedUser: FirebaseUserLike | null = null;

  const getActiveAuth = (): FirebaseAuthLike | null => {
    if (!sdk.isConfigured()) {
      return null;
    }
    return sdk.getAuthInstance();
  };

  return {
    isConnected(): boolean {
      return sdk.isConfigured();
    },

    async registerWithEmail(payload: RegistrationPayload): Promise<AuthActionResult> {
      const auth = getActiveAuth();
      if (!auth) {
        return {
          connected: false,
          code: 'FIREBASE_NOT_CONNECTED',
          message:
            'Firebase Authentication is not configured for this environment yet. Use "Open Beta Workspace" to continue in guest mode without creating an account.',
        };
      }

      try {
        const credential = await sdk.createUserWithEmailAndPassword(
          auth,
          payload.universityEmail.trim(),
          payload.password,
        );
        const trimmedName = payload.fullName.trim();
        if (trimmedName) {
          try {
            await sdk.updateProfile(credential.user, { displayName: trimmedName });
          } catch {
            // Display name update failure must not invalidate account creation
          }
        }
        latestObservedUser = credential.user;
        return {
          connected: true,
          code: 'OK',
          message: 'Student account created successfully.',
        };
      } catch (error) {
        return mapFirebaseAuthError(error);
      }
    },

    async loginWithEmail(payload: LoginPayload): Promise<AuthActionResult> {
      const auth = getActiveAuth();
      if (!auth) {
        return {
          connected: false,
          code: 'FIREBASE_NOT_CONNECTED',
          message:
            'Firebase Authentication is not configured for this environment yet. Use "Open Beta Workspace" to continue in guest mode.',
        };
      }

      try {
        const credential = await sdk.signInWithEmailAndPassword(
          auth,
          payload.email.trim(),
          payload.password,
        );
        latestObservedUser = credential.user;
        return {
          connected: true,
          code: 'OK',
          message: 'Signed in successfully.',
        };
      } catch (error) {
        return mapFirebaseAuthError(error);
      }
    },

    async sendPasswordReset(email: string): Promise<AuthActionResult> {
      const auth = getActiveAuth();
      if (!auth) {
        return {
          connected: false,
          code: 'FIREBASE_NOT_CONNECTED',
          message:
            'Password recovery emails require Firebase Authentication configuration. You can still use ExamForge in guest mode.',
        };
      }

      try {
        await sdk.sendPasswordResetEmail(auth, email.trim());
        return {
          connected: true,
          code: 'OK',
          message:
            'If an account exists for this email address, a password reset link has been sent. Please check your inbox and spam folder.',
        };
      } catch (error) {
        return mapFirebaseAuthError(error);
      }
    },

    async logout(): Promise<AuthActionResult> {
      const auth = getActiveAuth();
      latestObservedUser = null;
      if (!auth) {
        return {
          connected: false,
          code: 'OK',
          message: 'Returned to guest session.',
        };
      }

      try {
        await sdk.signOut(auth);
        return {
          connected: true,
          code: 'OK',
          message: 'Signed out successfully.',
        };
      } catch (error) {
        return mapFirebaseAuthError(error);
      }
    },

    subscribeToAuthState(
      callback: (user: AuthUserSummary | null) => void,
    ): () => void {
      const auth = getActiveAuth();
      if (!auth) {
        latestObservedUser = null;
        callback(null);
        return () => undefined;
      }

      return sdk.onAuthStateChanged(auth, (fbUser) => {
        latestObservedUser = fbUser;
        callback(toAuthUserSummary(fbUser));
      });
    },

    getCurrentUser(): AuthUserSummary | null {
      const auth = getActiveAuth();
      const user = auth?.currentUser ?? latestObservedUser;
      return toAuthUserSummary(user);
    },

    /**
     * Returns null ONLY when no user is signed in (guest mode).
     * When a user IS signed in, failure to retrieve a non-empty token throws AuthTokenRetrievalError
     * so authenticated API calls never silently downgrade to guest mode.
     */
    async getCurrentIdToken(forceRefresh = false): Promise<string | null> {
      const auth = getActiveAuth();
      if (!auth) {
        return null;
      }
      const user = auth.currentUser ?? latestObservedUser;
      if (!user) {
        return null;
      }

      try {
        const token = await user.getIdToken(forceRefresh);
        const trimmed = typeof token === 'string' ? token.trim() : '';
        if (!trimmed) {
          throw new AuthTokenRetrievalError();
        }
        return trimmed;
      } catch (error) {
        if (error instanceof AuthTokenRetrievalError) {
          throw error;
        }
        throw new AuthTokenRetrievalError();
      }
    },
  };
}

export const firebaseAuthService = createFirebaseAuthService();
