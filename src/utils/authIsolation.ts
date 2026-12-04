import {
  DEMO_DOCUMENTS,
  DEMO_QUESTION_SETS,
  DEMO_RECENT_ACTIVITY,
  DEMO_STUDENT_PROFILE,
  DEMO_SUMMARIES,
} from '../data/demoData';
import type {
  ActivityEntry,
  AuthSessionStatus,
  AuthUserSummary,
  DocumentRecord,
  QuestionSet,
  SummaryRecord,
  UserProfile,
} from '../types/domain';

export interface IsolatedWorkspaceState {
  accountScopeKey: string;
  profile: UserProfile;
  documents: DocumentRecord[];
  questionSets: QuestionSet[];
  summaries: SummaryRecord[];
  recentActivity: ActivityEntry[];
}

function deriveDisplayNameFromEmail(email: string | null): string {
  if (!email) return 'ExamForge Student';
  const localPart = email.split('@')[0]?.trim() ?? '';
  if (!localPart) return 'ExamForge Student';
  return localPart
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function getAccountScopeKey(
  status: AuthSessionStatus,
  user: AuthUserSummary | null,
  guestSessionId?: string | null,
): string {
  if (status === 'authenticated' && user?.uid) {
    return `auth:${user.uid}`;
  }
  const normalizedGuestId = typeof guestSessionId === 'string' ? guestSessionId.trim() : '';
  return normalizedGuestId ? `guest:${normalizedGuestId}` : 'guest';
}

export function buildAuthenticatedUserProfile(user: AuthUserSummary): UserProfile {
  return {
    id: user.uid,
    fullName: user.displayName?.trim() || deriveDisplayNameFromEmail(user.email),
    universityEmail: user.email ?? '',
    universityName: 'University Workspace',
    faculty: 'Academic Faculty',
    department: 'General Studies',
    level: 'Undergraduate',
    isDemoAccount: false,
  };
}

/**
 * Creates a cleanly isolated workspace state when entering guest mode, switching guest sessions,
 * or switching Firebase accounts.
 * - Authenticated accounts receive an empty private workspace scoped strictly to `user.uid` (no demo or prior-user records).
 * - Guest sessions receive a unique session-scoped profile (when `guestSessionId` is provided) plus clearly labelled
 *   read-only `isDemonstrationData` preview samples that never count toward guest quotas or get persisted.
 */
export function buildIsolatedWorkspaceState(
  status: AuthSessionStatus,
  user: AuthUserSummary | null,
  guestSessionId?: string | null,
): IsolatedWorkspaceState {
  if (status === 'authenticated' && user?.uid) {
    return {
      accountScopeKey: `auth:${user.uid}`,
      profile: buildAuthenticatedUserProfile(user),
      documents: [],
      questionSets: [],
      summaries: [],
      recentActivity: [],
    };
  }

  const normalizedGuestId = typeof guestSessionId === 'string' ? guestSessionId.trim() : '';
  const ownerId = normalizedGuestId || DEMO_STUDENT_PROFILE.id;

  return {
    accountScopeKey: getAccountScopeKey(status, user, normalizedGuestId),
    profile: {
      ...DEMO_STUDENT_PROFILE,
      id: ownerId,
      isDemoAccount: true,
    },
    documents: DEMO_DOCUMENTS.map((doc) => ({
      ...doc,
      ownerId,
      isDemonstrationData: true,
      persistenceStatus: 'demonstration',
    })),
    questionSets: DEMO_QUESTION_SETS.map((set) => ({
      ...set,
      ownerId,
      isDemonstrationData: true,
      persistenceStatus: 'demonstration',
    })),
    summaries: DEMO_SUMMARIES.map((summary) => ({
      ...summary,
      ownerId,
      isDemonstrationData: true,
      persistenceStatus: 'demonstration',
    })),
    recentActivity: DEMO_RECENT_ACTIVITY.map((entry) => ({ ...entry })),
  };
}

/**
 * Ensures guest records are never accidentally saved under a Firebase UID, guest sessions cannot
 * see another guest session's non-demonstration items, and authenticated records only surface
 * when matching the active user's scope.
 */
export function filterDocumentsForProfile(
  documents: DocumentRecord[],
  profile: UserProfile,
): DocumentRecord[] {
  if (profile.isDemoAccount) {
    return documents.filter((doc) => doc.isDemonstrationData || doc.ownerId === profile.id);
  }
  return documents.filter((doc) => !doc.isDemonstrationData && doc.ownerId === profile.id);
}

export function filterQuestionSetsForProfile(
  questionSets: QuestionSet[],
  profile: UserProfile,
): QuestionSet[] {
  if (profile.isDemoAccount) {
    return questionSets.filter(
      (set) => set.isDemonstrationData || set.ownerId === profile.id,
    );
  }
  return questionSets.filter(
    (set) => !set.isDemonstrationData && (!set.ownerId || set.ownerId === profile.id),
  );
}

export function filterSummariesForProfile(
  summaries: SummaryRecord[],
  profile: UserProfile,
): SummaryRecord[] {
  if (profile.isDemoAccount) {
    return summaries.filter(
      (summary) => summary.isDemonstrationData || summary.ownerId === profile.id,
    );
  }
  return summaries.filter(
    (summary) => !summary.isDemonstrationData && summary.ownerId === profile.id,
  );
}

export function countNonDemoDocuments(documents: DocumentRecord[]): number {
  return documents.filter((doc) => !doc.isDemonstrationData).length;
}

export function countNonDemoQuestionSets(questionSets: QuestionSet[]): number {
  return questionSets.filter((set) => !set.isDemonstrationData).length;
}

export function hasDocumentExtractableText(doc: DocumentRecord): boolean {
  if (doc.isDemonstrationData || doc.status !== 'ready') {
    return false;
  }
  if (Array.isArray(doc.pages) && doc.pages.some((p) => p.hasExtractableText)) {
    return true;
  }
  return doc.persistenceStatus === 'firestore_saved' && (doc.chunkCount ?? 0) > 0;
}

export function needsDocumentChunkHydration(doc: DocumentRecord): boolean {
  return (
    !doc.isDemonstrationData &&
    doc.status === 'ready' &&
    doc.persistenceStatus === 'firestore_saved' &&
    (!Array.isArray(doc.pages) || doc.pages.length === 0)
  );
}

