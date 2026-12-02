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
): string {
  if (status === 'authenticated' && user?.uid) {
    return `auth:${user.uid}`;
  }
  return 'guest';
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
 * Creates a cleanly isolated workspace state when entering guest mode or switching Firebase accounts.
 * - Authenticated accounts receive an empty private workspace scoped strictly to `user.uid` (no demo or prior-user records).
 * - Guest mode receives the clearly labelled sample demonstration dataset under `DEMO_STUDENT_PROFILE`.
 */
export function buildIsolatedWorkspaceState(
  status: AuthSessionStatus,
  user: AuthUserSummary | null,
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

  return {
    accountScopeKey: 'guest',
    profile: { ...DEMO_STUDENT_PROFILE, isDemoAccount: true },
    documents: DEMO_DOCUMENTS.map((doc) => ({
      ...doc,
      ownerId: DEMO_STUDENT_PROFILE.id,
      isDemonstrationData: true,
    })),
    questionSets: DEMO_QUESTION_SETS.map((set) => ({ ...set })),
    summaries: DEMO_SUMMARIES.map((summary) => ({ ...summary })),
    recentActivity: DEMO_RECENT_ACTIVITY.map((entry) => ({ ...entry })),
  };
}

/**
 * Ensures guest records are never accidentally saved under a Firebase UID and authenticated
 * records only surface when matching the active user's scope.
 */
export function filterDocumentsForProfile(
  documents: DocumentRecord[],
  profile: UserProfile,
): DocumentRecord[] {
  return documents.filter((doc) => doc.ownerId === profile.id);
}

export function filterQuestionSetsForProfile(
  questionSets: QuestionSet[],
  profile: UserProfile,
): QuestionSet[] {
  if (profile.isDemoAccount) {
    return questionSets;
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
    return summaries;
  }
  return summaries.filter(
    (summary) => !summary.isDemonstrationData && summary.ownerId === profile.id,
  );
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
