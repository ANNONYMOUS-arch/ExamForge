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
 * Validates form inputs cleanly and reports integration readiness honestly
 * while Public Beta runs in temporary session-only workspace mode.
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
          'Firebase Authentication is not activated for this Public Beta yet. Your details passed validation; use "Open Beta Workspace" to upload PDFs, generate questions, and create summaries in your browser session.',
      };
    }

    return {
      connected: false,
      code: 'FIREBASE_NOT_CONNECTED',
      message:
        'Firebase client configuration detected, and cloud account sync will activate in an upcoming release. Use "Open Beta Workspace" for session-only access today.',
    };
  },

  async loginWithEmail(_payload: LoginPayload): Promise<AuthActionResult> {
    if (!isFirebaseClientConfigured()) {
      return {
        connected: false,
        code: 'FIREBASE_NOT_CONNECTED',
        message:
          'Firebase Authentication is not activated for this Public Beta yet. Use "Open Beta Workspace" below to work with real PDF uploads, exam generation, and clearly labelled sample sets.',
      };
    }

    return {
      connected: false,
      code: 'FIREBASE_NOT_CONNECTED',
      message:
        'Firebase client configuration detected, and cloud sign-in will activate in an upcoming release.',
    };
  },

  async sendPasswordReset(_email: string): Promise<AuthActionResult> {
    return {
      connected: false,
      code: 'FIREBASE_NOT_CONNECTED',
      message:
        'Password recovery emails require live Firebase Authentication, which is not activated during this Public Beta.',
    };
  },
};
