export interface FirebaseAdminReadiness {
  configured: boolean;
  projectId: string | null;
  storageBucket: string | null;
  persistenceMode: 'session_only' | 'firebase_ready';
}

export function getFirebaseAdminReadiness(): FirebaseAdminReadiness {
  const rawProjectId = process.env.FIREBASE_PROJECT_ID?.trim() || null;
  const projectId =
    rawProjectId && !rawProjectId.startsWith('MY_') ? rawProjectId : null;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim() || null;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.trim() || null;
  const storageBucket = process.env.FIREBASE_STORAGE_BUCKET?.trim() || null;
  const configured = Boolean(
    projectId &&
      clientEmail &&
      !clientEmail.startsWith('MY_') &&
      privateKey &&
      !privateKey.startsWith('MY_'),
  );
  return {
    configured,
    projectId,
    storageBucket,
    persistenceMode: configured ? 'firebase_ready' : 'session_only',
  };
}
