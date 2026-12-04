import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AUTH_PAUSED_NOTICE, isAuthEnabled } from '../config/authConfig';
import type { AuthActionResult, AuthSessionStatus, AuthUserSummary } from '../types/domain';
import {
  firebaseAuthService,
  type LoginPayload,
  type RegistrationPayload,
} from '../services/firebase/authService';

export interface AuthServiceContract {
  isConnected(): boolean;
  registerWithEmail(payload: RegistrationPayload): Promise<AuthActionResult>;
  loginWithEmail(payload: LoginPayload): Promise<AuthActionResult>;
  sendPasswordReset(email: string): Promise<AuthActionResult>;
  logout(): Promise<AuthActionResult>;
  subscribeToAuthState(callback: (user: AuthUserSummary | null) => void): () => void;
  getCurrentUser(): AuthUserSummary | null;
  getCurrentIdToken(forceRefresh?: boolean): Promise<string | null>;
}

export interface AuthContextValue {
  status: AuthSessionStatus;
  user: AuthUserSummary | null;
  authEnabled: boolean;
  isFirebaseConfigured: boolean;
  isLoading: boolean;
  isAuthenticated: boolean;
  isGuest: boolean;
  registerWithEmail: (payload: RegistrationPayload) => Promise<AuthActionResult>;
  loginWithEmail: (payload: LoginPayload) => Promise<AuthActionResult>;
  sendPasswordReset: (email: string) => Promise<AuthActionResult>;
  logout: () => Promise<AuthActionResult>;
  enterGuestMode: () => void;
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface AuthProviderProps {
  children: React.ReactNode;
  authService?: AuthServiceContract;
  authEnabled?: boolean;
}

export function deriveAuthSessionStatus(input: {
  authReady: boolean;
  user: AuthUserSummary | null;
  guestModeActive: boolean;
}): AuthSessionStatus {
  if (!input.authReady) return 'loading';
  if (input.user) return 'authenticated';
  if (input.guestModeActive) return 'guest';
  return 'unauthenticated';
}

export const AuthProvider: React.FC<AuthProviderProps> = ({
  children,
  authService = firebaseAuthService,
  authEnabled = isAuthEnabled(),
}) => {
  const isFirebaseConfigured = authService.isConnected();
  const [authReady, setAuthReady] = useState<boolean>(() => !isFirebaseConfigured || !authEnabled);
  const [user, setUser] = useState<AuthUserSummary | null>(() =>
    authEnabled && isFirebaseConfigured ? authService.getCurrentUser() : null,
  );
  const [guestModeActive, setGuestModeActive] = useState<boolean>(false);

  useEffect(() => {
    if (!authEnabled) {
      setUser(null);
      setAuthReady(true);
      return () => undefined;
    }

    let active = true;
    const unsubscribe = authService.subscribeToAuthState((nextUser) => {
      if (!active) return;
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        setGuestModeActive(false);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [authService, authEnabled]);

  const status: AuthSessionStatus = useMemo(
    () => deriveAuthSessionStatus({ authReady, user, guestModeActive }),
    [authReady, user, guestModeActive],
  );

  const registerWithEmail = useCallback(
    async (payload: RegistrationPayload): Promise<AuthActionResult> => {
      if (!authEnabled) {
        return {
          connected: isFirebaseConfigured,
          code: 'AUTH_ERROR',
          message: AUTH_PAUSED_NOTICE,
        };
      }
      const result = await authService.registerWithEmail(payload);
      if (result.code === 'OK') {
        const current = authService.getCurrentUser();
        if (current) {
          setUser(current);
          setGuestModeActive(false);
        }
      }
      return result;
    },
    [authEnabled, authService, isFirebaseConfigured],
  );

  const loginWithEmail = useCallback(
    async (payload: LoginPayload): Promise<AuthActionResult> => {
      if (!authEnabled) {
        return {
          connected: isFirebaseConfigured,
          code: 'AUTH_ERROR',
          message: AUTH_PAUSED_NOTICE,
        };
      }
      const result = await authService.loginWithEmail(payload);
      if (result.code === 'OK') {
        const current = authService.getCurrentUser();
        if (current) {
          setUser(current);
          setGuestModeActive(false);
        }
      }
      return result;
    },
    [authEnabled, authService, isFirebaseConfigured],
  );

  const sendPasswordReset = useCallback(
    async (email: string): Promise<AuthActionResult> => {
      if (!authEnabled) {
        return {
          connected: isFirebaseConfigured,
          code: 'AUTH_ERROR',
          message: AUTH_PAUSED_NOTICE,
        };
      }
      return authService.sendPasswordReset(email);
    },
    [authEnabled, authService, isFirebaseConfigured],
  );

  const logout = useCallback(async () => {
    const result = await authService.logout();
    setUser(null);
    setGuestModeActive(false);
    return result;
  }, [authService]);

  const enterGuestMode = useCallback(() => {
    setGuestModeActive(true);
  }, []);

  const getIdToken = useCallback(
    (forceRefresh = false) => {
      if (!authEnabled) {
        return Promise.resolve(null);
      }
      return authService.getCurrentIdToken(forceRefresh);
    },
    [authEnabled, authService],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      authEnabled,
      isFirebaseConfigured,
      isLoading: status === 'loading',
      isAuthenticated: status === 'authenticated',
      isGuest: status === 'guest',
      registerWithEmail,
      loginWithEmail,
      sendPasswordReset,
      logout,
      enterGuestMode,
      getIdToken,
    }),
    [
      status,
      user,
      authEnabled,
      isFirebaseConfigured,
      registerWithEmail,
      loginWithEmail,
      sendPasswordReset,
      logout,
      enterGuestMode,
      getIdToken,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider.');
  }
  return ctx;
}
