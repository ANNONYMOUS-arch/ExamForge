export interface FirebaseAdminReadiness {
  configured: boolean;
  projectId: string | null;
}

export function getFirebaseAdminReadiness(): FirebaseAdminReadiness {
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || null;
  return {
    configured: Boolean(projectId),
    projectId,
  };
}
