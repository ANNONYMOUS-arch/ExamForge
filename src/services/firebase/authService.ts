import type { AuthActionResult } from '../../types/domain';
import { isFirebaseClientConfigured } from './config';

export interface RegistrationPayload {
  fullName: string;
  universityEmail: string;
  password: string;
}

export interface LoginPayload {
  email: string;
  password: string;
}

/**
 * Firebase Authentication adapter structure.
 * Phase 1 validates form inputs cleanly and reports integration readiness honestly
 * instead of simulating fake account registration or fake session persistence.
 */
export const firebaseAuthService = {
  isConnected(): boolean {
    return isFirebaseClientConfigured();
  },

  async registerWithEmail(_payload: RegistrationPayload): Promise<AuthActionResult> {
    if (!isFirebaseClientConfigured()) {
      return {
        connected: false,
        code: 'FIREBASE_NOT_CONNECTED',
        message:
          'Firebase Authentication is not connected yet. Your form passed validation; account creation will activate once Firebase Auth is provisioned in Phase 2.',
      };
    }

    return {
      connected: false,
      code: 'FIREBASE_NOT_CONNECTED',
      message:
        'Firebase client configuration detected, and the live SDK handshake will be enabled in Phase 2.',
    };
  },

  async loginWithEmail(_payload: LoginPayload): Promise<AuthActionResult> {
    if (!isFirebaseClientConfigured()) {
      return {
        connected: false,
        code: 'FIREBASE_NOT_CONNECTED',
        message:
          'Firebase Authentication is not connected yet. Use "Explore Demo Workspace" below to inspect the Student Dashboard with clearly labelled demonstration data.',
      };
    }

    return {
      connected: false,
      code: 'FIREBASE_NOT_CONNECTED',
      message:
        'Firebase client configuration detected, and live sign-in will be enabled in Phase 2.',
    };
  },

  async sendPasswordReset(_email: string): Promise<AuthActionResult> {
    return {
      connected: false,
      code: 'FIREBASE_NOT_CONNECTED',
      message:
        'Password recovery emails require live Firebase Authentication. The recovery request flow is prepared for Phase 2 connection.',
    };
  },
};
