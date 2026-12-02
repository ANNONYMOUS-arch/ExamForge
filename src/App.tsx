import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Upload } from 'lucide-react';
import {
  DEFAULT_FREE_USAGE_LIMITS,
  DEFAULT_GLOBAL_SPENDING_POLICY,
} from './config/usagePolicy';
import { useAuth } from './context/AuthContext';
import {
  DEMO_DOCUMENTS,
  DEMO_QUESTION_SETS,
  DEMO_SUMMARIES,
} from './data/demoData';
import { useRouter } from './hooks/useRouter';
import { useTheme } from './hooks/useTheme';
import {
  buildIsolatedWorkspaceState,
  filterDocumentsForProfile,
  filterQuestionSetsForProfile,
  filterSummariesForProfile,
  getAccountScopeKey,
  needsDocumentChunkHydration,
} from './utils/authIsolation';
import { AppShell } from './layouts/AppShell';
import { DashboardPage } from './pages/DashboardPage';
import { DocumentsPage } from './pages/DocumentsPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { LandingPage } from './pages/LandingPage';
import { LoginPage } from './pages/LoginPage';
import { QuestionLibraryPage } from './pages/QuestionLibraryPage';
import { RegisterPage } from './pages/RegisterPage';
import { SettingsPage } from './pages/SettingsPage';
import { SummariesPage } from './pages/SummariesPage';
import {
  fetchActiveUsageLimits,
  fetchBackendHealth,
  fetchServerUsage,
} from './services/api/examApi';
import {
  deleteCloudDocument,
  deleteCloudQuestionSet,
  deleteCloudSummary,
  getCloudDocumentChunks,
  listCloudDocuments,
  listCloudQuestionSets,
  listCloudSummaries,
  saveCloudDocument,
  saveCloudQuestionSet,
  saveCloudSummary,
  saveCloudVerificationResult,
} from './services/api/persistenceApi';
import { DocumentPreviewModal } from './components/documents/DocumentPreviewModal';
import { UploadPdfModal } from './components/documents/UploadPdfModal';
import { GenerateObjModal } from './components/exams/GenerateObjModal';
import { GenerateTheoryModal } from './components/exams/GenerateTheoryModal';
import { QuestionSetModal } from './components/library/QuestionSetModal';
import { GenerateSummaryModal } from './components/summaries/GenerateSummaryModal';
import type {
  ActivityEntry,
  BackendHealthStatus,
  DocumentRecord,
  ExamGenerationResponse,
  FreeUsageLimits,
  GlobalSpendingPolicy,
  QuestionSet,
  ServerUsageStatusResponse,
  SummaryGenerationResponse,
  SummaryRecord,
  TheoryGenerationResponse,
  UserProfile,
  VerificationResponse,
} from './types/domain';

const CLOUD_PAGE_SIZE = 25;

function mergeCloudItemsWithLocal<T extends { id: string }>(
  cloudItems: T[],
  existingItems: T[],
): T[] {
  const cloudIds = new Set(cloudItems.map((item) => item.id));
  const localOnly = existingItems.filter((item) => !cloudIds.has(item.id));
  return [...localOnly, ...cloudItems];
}

function appendUniqueCloudPage<T extends { id: string }>(
  existingItems: T[],
  nextPageItems: T[],
): T[] {
  const seen = new Set(existingItems.map((item) => item.id));
  const appended = nextPageItems.filter((item) => !seen.has(item.id));
  return [...existingItems, ...appended];
}

function buildInitialCloudActivity(
  docs: DocumentRecord[],
  sets: QuestionSet[],
  summaries: SummaryRecord[],
): ActivityEntry[] {
  const entries: ActivityEntry[] = [
    ...sets.slice(0, 4).map((set) => ({
      id: `cloud-set-${set.id}`,
      action:
        set.theoryCount > 0 && set.objCount === 0
          ? `Saved ${set.theoryCount} Theory question${set.theoryCount === 1 ? '' : 's'}`
          : `Saved ${set.objCount} OBJ question${set.objCount === 1 ? '' : 's'}`,
      target: set.name,
      courseCode: set.courseCode,
      timestamp: set.dateGenerated,
      kind: (set.theoryCount > 0 && set.objCount === 0 ? 'theory' : 'obj') as ActivityEntry['kind'],
    })),
    ...summaries.slice(0, 4).map((summary) => ({
      id: `cloud-sum-${summary.id}`,
      action: `Saved ${summary.format.replace(/_/g, ' ')} summary`,
      target: summary.title,
      courseCode: summary.courseCode,
      timestamp: summary.createdAt.slice(0, 10),
      kind: 'summary' as const,
    })),
    ...docs.slice(0, 4).map((doc) => ({
      id: `cloud-doc-${doc.id}`,
      action: `Synced ${doc.pageCount} extracted PDF page${doc.pageCount === 1 ? '' : 's'}`,
      target: doc.fileName,
      courseCode: doc.courseCode,
      timestamp: doc.uploadDate,
      kind: 'upload' as const,
    })),
  ];

  return entries
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .slice(0, 8);
}

export default function App() {
  const { route, summaryId: activeSummaryId, navigate, navigateToSummary } = useRouter();
  const { theme, setTheme, toggleTheme } = useTheme();
  const auth = useAuth();
  const {
    status: authStatus,
    user: authUser,
    isAuthenticated,
    isFirebaseConfigured,
    enterGuestMode,
    logout: authLogout,
  } = auth;

  const accountScopeKey = getAccountScopeKey(authStatus, authUser);
  const prevScopeKeyRef = useRef<string>(accountScopeKey);
  const scopeVersionRef = useRef<number>(0);
  const cloudAbortRef = useRef<AbortController | null>(null);
  const hydratingChunksMapRef = useRef<Map<string, Promise<DocumentRecord>>>(new Map());

  const initialWorkspace = useMemo(
    () => buildIsolatedWorkspaceState(authStatus, authUser),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [profile, setProfile] = useState<UserProfile>(initialWorkspace.profile);
  const [documents, setDocuments] = useState<DocumentRecord[]>(initialWorkspace.documents);
  const [questionSets, setQuestionSets] = useState<QuestionSet[]>(initialWorkspace.questionSets);
  const [summaries, setSummaries] = useState<SummaryRecord[]>(initialWorkspace.summaries);
  const [recentActivity, setRecentActivity] = useState<ActivityEntry[]>(
    initialWorkspace.recentActivity,
  );

  const [limits, setLimits] = useState<FreeUsageLimits>(DEFAULT_FREE_USAGE_LIMITS);
  const [spendingPolicy, setSpendingPolicy] = useState<GlobalSpendingPolicy>(
    DEFAULT_GLOBAL_SPENDING_POLICY,
  );
  const [backendHealth, setBackendHealth] = useState<BackendHealthStatus | null>(null);
  const [serverUsage, setServerUsage] = useState<ServerUsageStatusResponse | null>(null);

  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [cloudReloadToken, setCloudReloadToken] = useState(0);
  const [hydratingDocIds, setHydratingDocIds] = useState<Set<string>>(() => new Set());

  const [docsNextCursor, setDocsNextCursor] = useState<string | null>(null);
  const [docsHasMore, setDocsHasMore] = useState(false);
  const [loadingMoreDocs, setLoadingMoreDocs] = useState(false);

  const [setsNextCursor, setSetsNextCursor] = useState<string | null>(null);
  const [setsHasMore, setSetsHasMore] = useState(false);
  const [loadingMoreSets, setLoadingMoreSets] = useState(false);

  const [summariesNextCursor, setSummariesNextCursor] = useState<string | null>(null);
  const [summariesHasMore, setSummariesHasMore] = useState(false);
  const [loadingMoreSummaries, setLoadingMoreSummaries] = useState(false);

  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [generateModalOpen, setGenerateModalOpen] = useState(false);
  const [generateTargetDocId, setGenerateTargetDocId] = useState<string | null>(null);
  const [generateTheoryModalOpen, setGenerateTheoryModalOpen] = useState(false);
  const [generateTheoryTargetDocId, setGenerateTheoryTargetDocId] = useState<string | null>(null);
  const [generateSummaryModalOpen, setGenerateSummaryModalOpen] = useState(false);
  const [generateSummaryTargetDocId, setGenerateSummaryTargetDocId] = useState<string | null>(null);
  const [selectedDocument, setSelectedDocument] = useState<DocumentRecord | null>(null);
  const [selectedQuestionSet, setSelectedQuestionSet] = useState<QuestionSet | null>(null);

  const isCloudPersistenceActive =
    isAuthenticated &&
    (serverUsage?.persistenceMode === 'firebase_ready' ||
      backendHealth?.persistenceMode === 'firebase_ready');

  const isWorkspaceRoute =
    route === '/dashboard' ||
    route === '/documents' ||
    route === '/library' ||
    route === '/summaries' ||
    route === '/settings';

  // Never force login/registration when opening workspace routes directly
  useEffect(() => {
    if (isWorkspaceRoute && authStatus === 'unauthenticated') {
      enterGuestMode();
    }
  }, [isWorkspaceRoute, authStatus, enterGuestMode]);

  // Clear private in-memory state and abort in-flight cloud requests on sign-out or account switch
  useEffect(() => {
    if (prevScopeKeyRef.current === accountScopeKey) {
      if (authStatus === 'authenticated' && authUser) {
        setProfile((prev) => ({
          ...prev,
          id: authUser.uid,
          universityEmail: authUser.email ?? prev.universityEmail,
          fullName: authUser.displayName?.trim() || prev.fullName,
          isDemoAccount: false,
        }));
      }
      return;
    }

    prevScopeKeyRef.current = accountScopeKey;
    scopeVersionRef.current += 1;
    cloudAbortRef.current?.abort();
    cloudAbortRef.current = null;
    hydratingChunksMapRef.current.clear();
    setHydratingDocIds(new Set());
    setCloudLoading(false);
    setCloudSyncError(null);
    setServerUsage(null);
    setDocsNextCursor(null);
    setDocsHasMore(false);
    setLoadingMoreDocs(false);
    setSetsNextCursor(null);
    setSetsHasMore(false);
    setLoadingMoreSets(false);
    setSummariesNextCursor(null);
    setSummariesHasMore(false);
    setLoadingMoreSummaries(false);

    const isolated = buildIsolatedWorkspaceState(authStatus, authUser);
    setProfile(isolated.profile);
    setDocuments(isolated.documents);
    setQuestionSets(isolated.questionSets);
    setSummaries(isolated.summaries);
    setRecentActivity(isolated.recentActivity);
    setSelectedDocument(null);
    setSelectedQuestionSet(null);
    setUploadModalOpen(false);
    setGenerateModalOpen(false);
    setGenerateTheoryModalOpen(false);
    setGenerateSummaryModalOpen(false);
    if (activeSummaryId) {
      navigateToSummary(null);
    }
  }, [accountScopeKey, authStatus, authUser, activeSummaryId, navigateToSummary]);

  const refreshServerUsage = useCallback(() => {
    if (authStatus === 'loading') return;
    const capturedVersion = scopeVersionRef.current;
    void fetchServerUsage()
      .then((usageStatus) => {
        if (scopeVersionRef.current !== capturedVersion) return;
        if (usageStatus) {
          setServerUsage(usageStatus);
          setLimits(usageStatus.limits);
          setSpendingPolicy(usageStatus.spendingPolicy);
        }
      })
      .catch(() => {
        // Token retrieval errors never downgrade authenticated sessions to guest
      });
  }, [authStatus]);

  useEffect(() => {
    let active = true;
    void fetchBackendHealth().then((health) => {
      if (active && health) setBackendHealth(health);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (authStatus === 'loading') return;
    let active = true;
    const capturedVersion = scopeVersionRef.current;
    void fetchServerUsage()
      .then((usageStatus) => {
        if (!active || scopeVersionRef.current !== capturedVersion) return;
        if (usageStatus) {
          setServerUsage(usageStatus);
          setLimits(usageStatus.limits);
          setSpendingPolicy(usageStatus.spendingPolicy);
          return;
        }
        void fetchActiveUsageLimits().then((data) => {
          if (active && scopeVersionRef.current === capturedVersion) {
            setLimits(data.limits);
            setSpendingPolicy(data.spendingPolicy);
          }
        });
      })
      .catch(() => {
        // Keep configured defaults on auth token error without falling back to guest usage calls
      });
    return () => {
      active = false;
    };
  }, [authStatus, accountScopeKey]);

  // Load paginated cloud records when signed in with Firebase persistence active
  useEffect(() => {
    if (!isCloudPersistenceActive) return;

    const controller = new AbortController();
    cloudAbortRef.current?.abort();
    cloudAbortRef.current = controller;

    const capturedScope = accountScopeKey;
    const capturedVersion = scopeVersionRef.current;

    setCloudLoading(true);
    setCloudSyncError(null);

    void Promise.all([
      listCloudDocuments({ limit: CLOUD_PAGE_SIZE, signal: controller.signal }),
      listCloudQuestionSets({ limit: CLOUD_PAGE_SIZE, signal: controller.signal }),
      listCloudSummaries({ limit: CLOUD_PAGE_SIZE, signal: controller.signal }),
    ])
      .then(([docsPage, setsPage, summariesPage]) => {
        if (
          controller.signal.aborted ||
          scopeVersionRef.current !== capturedVersion ||
          prevScopeKeyRef.current !== capturedScope
        ) {
          return;
        }

        setDocuments((prev) => mergeCloudItemsWithLocal(docsPage.items, prev));
        setDocsHasMore(docsPage.hasMore);
        setDocsNextCursor(docsPage.nextCursor);

        setQuestionSets((prev) => mergeCloudItemsWithLocal(setsPage.items, prev));
        setSetsHasMore(setsPage.hasMore);
        setSetsNextCursor(setsPage.nextCursor);

        setSummaries((prev) => mergeCloudItemsWithLocal(summariesPage.items, prev));
        setSummariesHasMore(summariesPage.hasMore);
        setSummariesNextCursor(summariesPage.nextCursor);

        setRecentActivity((prev) =>
          prev.length > 0
            ? prev
            : buildInitialCloudActivity(docsPage.items, setsPage.items, summariesPage.items),
        );
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || scopeVersionRef.current !== capturedVersion) {
          return;
        }
        const message =
          error instanceof Error
            ? error.message
            : 'Unable to load your saved cloud records right now.';
        setCloudSyncError(message);
      })
      .finally(() => {
        if (!controller.signal.aborted && scopeVersionRef.current === capturedVersion) {
          setCloudLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [accountScopeKey, isCloudPersistenceActive, cloudReloadToken]);

  const handleLoadMoreDocuments = useCallback(async () => {
    if (!isCloudPersistenceActive || !docsHasMore || !docsNextCursor || loadingMoreDocs) return;
    const capturedVersion = scopeVersionRef.current;
    const signal = cloudAbortRef.current?.signal;
    setLoadingMoreDocs(true);
    try {
      const page = await listCloudDocuments({
        limit: CLOUD_PAGE_SIZE,
        cursor: docsNextCursor,
        signal,
      });
      if (scopeVersionRef.current !== capturedVersion || signal?.aborted) return;
      setDocuments((prev) => appendUniqueCloudPage(prev, page.items));
      setDocsHasMore(page.hasMore);
      setDocsNextCursor(page.nextCursor);
    } catch (error) {
      if (scopeVersionRef.current === capturedVersion && !signal?.aborted) {
        setCloudSyncError(
          error instanceof Error ? error.message : 'Unable to load more documents.',
        );
      }
    } finally {
      if (scopeVersionRef.current === capturedVersion) {
        setLoadingMoreDocs(false);
      }
    }
  }, [isCloudPersistenceActive, docsHasMore, docsNextCursor, loadingMoreDocs]);

  const handleLoadMoreQuestionSets = useCallback(async () => {
    if (!isCloudPersistenceActive || !setsHasMore || !setsNextCursor || loadingMoreSets) return;
    const capturedVersion = scopeVersionRef.current;
    const signal = cloudAbortRef.current?.signal;
    setLoadingMoreSets(true);
    try {
      const page = await listCloudQuestionSets({
        limit: CLOUD_PAGE_SIZE,
        cursor: setsNextCursor,
        signal,
      });
      if (scopeVersionRef.current !== capturedVersion || signal?.aborted) return;
      setQuestionSets((prev) => appendUniqueCloudPage(prev, page.items));
      setSetsHasMore(page.hasMore);
      setSetsNextCursor(page.nextCursor);
    } catch (error) {
      if (scopeVersionRef.current === capturedVersion && !signal?.aborted) {
        setCloudSyncError(
          error instanceof Error ? error.message : 'Unable to load more question sets.',
        );
      }
    } finally {
      if (scopeVersionRef.current === capturedVersion) {
        setLoadingMoreSets(false);
      }
    }
  }, [isCloudPersistenceActive, setsHasMore, setsNextCursor, loadingMoreSets]);

  const handleLoadMoreSummaries = useCallback(async () => {
    if (
      !isCloudPersistenceActive ||
      !summariesHasMore ||
      !summariesNextCursor ||
      loadingMoreSummaries
    ) {
      return;
    }
    const capturedVersion = scopeVersionRef.current;
    const signal = cloudAbortRef.current?.signal;
    setLoadingMoreSummaries(true);
    try {
      const page = await listCloudSummaries({
        limit: CLOUD_PAGE_SIZE,
        cursor: summariesNextCursor,
        signal,
      });
      if (scopeVersionRef.current !== capturedVersion || signal?.aborted) return;
      setSummaries((prev) => appendUniqueCloudPage(prev, page.items));
      setSummariesHasMore(page.hasMore);
      setSummariesNextCursor(page.nextCursor);
    } catch (error) {
      if (scopeVersionRef.current === capturedVersion && !signal?.aborted) {
        setCloudSyncError(
          error instanceof Error ? error.message : 'Unable to load more smart summaries.',
        );
      }
    } finally {
      if (scopeVersionRef.current === capturedVersion) {
        setLoadingMoreSummaries(false);
      }
    }
  }, [isCloudPersistenceActive, summariesHasMore, summariesNextCursor, loadingMoreSummaries]);

  const ensureDocumentChunksLoaded = useCallback(
    async (doc: DocumentRecord): Promise<DocumentRecord> => {
      if (!isCloudPersistenceActive || !needsDocumentChunkHydration(doc)) {
        return doc;
      }

      const existingPromise = hydratingChunksMapRef.current.get(doc.id);
      if (existingPromise) {
        return existingPromise;
      }

      const capturedVersion = scopeVersionRef.current;
      const signal = cloudAbortRef.current?.signal;

      setHydratingDocIds((prev) => {
        const next = new Set(prev);
        next.add(doc.id);
        return next;
      });

      const task = getCloudDocumentChunks(doc.id, { signal })
        .then((res) => {
          if (scopeVersionRef.current !== capturedVersion || signal?.aborted) {
            throw new Error('Account scope changed while loading document chunks.');
          }
          const hydratedDoc: DocumentRecord = {
            ...doc,
            ...res.document,
            pages: res.pages,
            chunkCount: res.chunkCount,
            persistenceStatus: 'firestore_saved',
            extractedTextLength:
              res.document.extractedTextLength ?? doc.extractedTextLength,
            metadata: res.document.metadata ?? doc.metadata,
          };
          setDocuments((prev) =>
            prev.map((entry) => (entry.id === doc.id ? hydratedDoc : entry)),
          );
          setSelectedDocument((prev) =>
            prev && prev.id === doc.id ? hydratedDoc : prev,
          );
          return hydratedDoc;
        })
        .finally(() => {
          hydratingChunksMapRef.current.delete(doc.id);
          if (scopeVersionRef.current === capturedVersion) {
            setHydratingDocIds((prev) => {
              if (!prev.has(doc.id)) return prev;
              const next = new Set(prev);
              next.delete(doc.id);
              return next;
            });
          }
        });

      hydratingChunksMapRef.current.set(doc.id, task);
      return task;
    },
    [isCloudPersistenceActive],
  );

  const handlePreviewDocument = useCallback(
    (doc: DocumentRecord) => {
      setSelectedDocument(doc);
      if (isCloudPersistenceActive && needsDocumentChunkHydration(doc)) {
        void ensureDocumentChunksLoaded(doc).catch((error) => {
          setCloudSyncError(
            error instanceof Error
              ? error.message
              : 'Unable to load extracted pages from cloud.',
          );
        });
      }
    },
    [isCloudPersistenceActive, ensureDocumentChunksLoaded],
  );

  const handleLogout = useCallback(async () => {
    scopeVersionRef.current += 1;
    cloudAbortRef.current?.abort();
    cloudAbortRef.current = null;
    hydratingChunksMapRef.current.clear();
    setHydratingDocIds(new Set());
    setCloudLoading(false);
    setCloudSyncError(null);
    setServerUsage(null);
    await authLogout();
    setSelectedDocument(null);
    setSelectedQuestionSet(null);
    setDocuments([]);
    setQuestionSets([]);
    setSummaries([]);
    setRecentActivity([]);
    navigate('/login');
  }, [authLogout, navigate]);

  // Scope documents, question sets, and summaries strictly to the active profile
  const studentDocuments = useMemo(
    () => filterDocumentsForProfile(documents, profile),
    [documents, profile],
  );

  const studentQuestionSets = useMemo(
    () => filterQuestionSetsForProfile(questionSets, profile),
    [questionSets, profile],
  );

  const studentSummaries = useMemo(
    () => filterSummariesForProfile(summaries, profile),
    [summaries, profile],
  );

  // Count non-demonstration PDFs uploaded by the student in the workspace
  const monthlyUploadedCount = useMemo(
    () => studentDocuments.filter((doc) => !doc.isDemonstrationData).length,
    [studentDocuments],
  );

  const handleOpenGenerateModal = (docId?: string) => {
    setGenerateTargetDocId(docId ?? null);
    setGenerateModalOpen(true);
  };

  const handleOpenGenerateTheoryModal = (docId?: string) => {
    setGenerateTheoryTargetDocId(docId ?? null);
    setGenerateTheoryModalOpen(true);
  };

  const handleOpenGenerateSummaryModal = (docId?: string) => {
    setGenerateSummaryTargetDocId(docId ?? null);
    setGenerateSummaryModalOpen(true);
  };

  const handleAddDocument = (doc: DocumentRecord) => {
    setDocuments((prev) => [doc, ...prev]);
    setRecentActivity((prev) => [
      {
        id: `act-${Date.now()}`,
        action:
          doc.status === 'no_text_ocr_required'
            ? 'Scanned PDF flagged (OCR unsupported)'
            : `Extracted ${doc.pageCount} page${doc.pageCount === 1 ? '' : 's'} from PDF`,
        target: doc.fileName,
        courseCode: doc.courseCode,
        timestamp: doc.uploadDate,
        kind: 'upload',
      },
      ...prev,
    ]);

    if (isCloudPersistenceActive && !doc.isDemonstrationData) {
      const capturedVersion = scopeVersionRef.current;
      const signal = cloudAbortRef.current?.signal;
      void saveCloudDocument(doc, { signal })
        .then(({ document: savedMeta, chunkCount }) => {
          if (scopeVersionRef.current !== capturedVersion || signal?.aborted) return;
          setDocuments((prev) =>
            prev.map((entry) =>
              entry.id === doc.id
                ? {
                    ...entry,
                    persistenceStatus: 'firestore_saved',
                    chunkCount,
                    extractedTextLength:
                      savedMeta.extractedTextLength ?? entry.extractedTextLength,
                  }
                : entry,
            ),
          );
          setSelectedDocument((prev) =>
            prev && prev.id === doc.id
              ? {
                  ...prev,
                  persistenceStatus: 'firestore_saved',
                  chunkCount,
                  extractedTextLength:
                    savedMeta.extractedTextLength ?? prev.extractedTextLength,
                }
              : prev,
          );
        })
        .catch((error) => {
          if (scopeVersionRef.current === capturedVersion && !signal?.aborted) {
            setCloudSyncError(
              error instanceof Error
                ? `Uploaded locally, but cloud sync failed: ${error.message}`
                : 'Uploaded locally, but failed to save document to Firestore.',
            );
          }
        });
    }
  };

  const handleExamGenerated = (result: ExamGenerationResponse) => {
    const scopedSet: QuestionSet = {
      ...result.questionSet,
      ownerId: profile.id,
      isDemonstrationData: false,
    };
    setQuestionSets((prev) => [scopedSet, ...prev]);
    setRecentActivity((prev) => [
      {
        id: `act-${Date.now()}`,
        action: `Generated ${scopedSet.objCount} grounded OBJ questions`,
        target: scopedSet.name,
        courseCode: scopedSet.courseCode,
        timestamp: scopedSet.dateGenerated,
        kind: 'obj',
      },
      ...prev,
    ]);
    refreshServerUsage();

    if (isCloudPersistenceActive) {
      const capturedVersion = scopeVersionRef.current;
      const signal = cloudAbortRef.current?.signal;
      void saveCloudQuestionSet(scopedSet, { signal })
        .then(({ questionSet: savedSet }) => {
          if (scopeVersionRef.current !== capturedVersion || signal?.aborted) return;
          const syncedSet: QuestionSet = {
            ...savedSet,
            persistenceStatus: 'firestore_saved',
          };
          setQuestionSets((prev) =>
            prev.map((entry) => (entry.id === scopedSet.id ? syncedSet : entry)),
          );
          setSelectedQuestionSet((prev) =>
            prev && prev.id === scopedSet.id ? syncedSet : prev,
          );
        })
        .catch((error) => {
          if (scopeVersionRef.current === capturedVersion && !signal?.aborted) {
            setCloudSyncError(
              error instanceof Error
                ? `Generated OBJ set, but failed to save to cloud: ${error.message}`
                : 'Generated OBJ set, but failed to save to Firestore.',
            );
          }
        });
    }
  };

  const handleTheoryGenerated = (result: TheoryGenerationResponse) => {
    const scopedSet: QuestionSet = {
      ...result.questionSet,
      ownerId: profile.id,
      isDemonstrationData: false,
    };
    setQuestionSets((prev) => [scopedSet, ...prev]);
    setRecentActivity((prev) => [
      {
        id: `act-${Date.now()}`,
        action: `Generated ${scopedSet.theoryCount} grounded Theory question${scopedSet.theoryCount === 1 ? '' : 's'}`,
        target: scopedSet.name,
        courseCode: scopedSet.courseCode,
        timestamp: scopedSet.dateGenerated,
        kind: 'theory',
      },
      ...prev,
    ]);
    refreshServerUsage();

    if (isCloudPersistenceActive) {
      const capturedVersion = scopeVersionRef.current;
      const signal = cloudAbortRef.current?.signal;
      void saveCloudQuestionSet(scopedSet, { signal })
        .then(({ questionSet: savedSet }) => {
          if (scopeVersionRef.current !== capturedVersion || signal?.aborted) return;
          const syncedSet: QuestionSet = {
            ...savedSet,
            persistenceStatus: 'firestore_saved',
          };
          setQuestionSets((prev) =>
            prev.map((entry) => (entry.id === scopedSet.id ? syncedSet : entry)),
          );
          setSelectedQuestionSet((prev) =>
            prev && prev.id === scopedSet.id ? syncedSet : prev,
          );
        })
        .catch((error) => {
          if (scopeVersionRef.current === capturedVersion && !signal?.aborted) {
            setCloudSyncError(
              error instanceof Error
                ? `Generated Theory set, but failed to save to cloud: ${error.message}`
                : 'Generated Theory set, but failed to save to Firestore.',
            );
          }
        });
    }
  };

  const handleDeleteDocument = (id: string) => {
    const targetDoc = documents.find((doc) => doc.id === id);
    setDocuments((prev) => prev.filter((doc) => doc.id !== id));
    if (selectedDocument?.id === id) {
      setSelectedDocument(null);
    }

    if (isCloudPersistenceActive && targetDoc && !targetDoc.isDemonstrationData) {
      const capturedVersion = scopeVersionRef.current;
      const signal = cloudAbortRef.current?.signal;
      void deleteCloudDocument(id, { signal }).catch((error) => {
        if (scopeVersionRef.current === capturedVersion && !signal?.aborted) {
          setDocuments((prev) =>
            prev.some((d) => d.id === targetDoc.id) ? prev : [targetDoc, ...prev],
          );
          setCloudSyncError(
            error instanceof Error
              ? `Could not delete document from cloud: ${error.message}`
              : 'Could not delete document from Firestore.',
          );
        }
      });
    }
  };

  const handleDeleteQuestionSet = (id: string) => {
    const targetSet = questionSets.find((set) => set.id === id);
    setQuestionSets((prev) => prev.filter((set) => set.id !== id));
    if (selectedQuestionSet?.id === id) {
      setSelectedQuestionSet(null);
    }

    if (isCloudPersistenceActive && targetSet && !targetSet.isDemonstrationData) {
      const capturedVersion = scopeVersionRef.current;
      const signal = cloudAbortRef.current?.signal;
      void deleteCloudQuestionSet(id, { signal }).catch((error) => {
        if (scopeVersionRef.current === capturedVersion && !signal?.aborted) {
          setQuestionSets((prev) =>
            prev.some((s) => s.id === targetSet.id) ? prev : [targetSet, ...prev],
          );
          setCloudSyncError(
            error instanceof Error
              ? `Could not delete question set from cloud: ${error.message}`
              : 'Could not delete question set from Firestore.',
          );
        }
      });
    }
  };

  const handleSummaryGenerated = (result: SummaryGenerationResponse) => {
    const scopedSummary: SummaryRecord = {
      ...result.summary,
      ownerId: profile.id,
      isDemonstrationData: false,
    };
    setSummaries((prev) => [scopedSummary, ...prev]);
    setRecentActivity((prev) => [
      {
        id: `act-${Date.now()}`,
        action: `Generated ${result.summary.format.replace(/_/g, ' ')} summary (${result.metadata.sectionsProcessed} section${result.metadata.sectionsProcessed === 1 ? '' : 's'})`,
        target: result.summary.title,
        courseCode: result.summary.courseCode,
        timestamp: result.summary.createdAt.slice(0, 10),
        kind: 'summary',
      },
      ...prev,
    ]);
    refreshServerUsage();

    if (isCloudPersistenceActive) {
      const capturedVersion = scopeVersionRef.current;
      const signal = cloudAbortRef.current?.signal;
      void saveCloudSummary(scopedSummary, { signal })
        .then(({ summary: savedSummary }) => {
          if (scopeVersionRef.current !== capturedVersion || signal?.aborted) return;
          const syncedSummary: SummaryRecord = {
            ...savedSummary,
            persistenceStatus: 'firestore_saved',
          };
          setSummaries((prev) =>
            prev.map((entry) => (entry.id === scopedSummary.id ? syncedSummary : entry)),
          );
        })
        .catch((error) => {
          if (scopeVersionRef.current === capturedVersion && !signal?.aborted) {
            setCloudSyncError(
              error instanceof Error
                ? `Summary generated, but failed to save to cloud: ${error.message}`
                : 'Summary generated, but failed to save to Firestore.',
            );
          }
        });
    }
  };

  const handleDeleteSummary = (id: string) => {
    const targetSummary = summaries.find((s) => s.id === id);
    setSummaries((prev) => prev.filter((s) => s.id !== id));
    if (activeSummaryId === id) {
      navigateToSummary(null);
    }

    if (isCloudPersistenceActive && targetSummary && !targetSummary.isDemonstrationData) {
      const capturedVersion = scopeVersionRef.current;
      const signal = cloudAbortRef.current?.signal;
      void deleteCloudSummary(id, { signal }).catch((error) => {
        if (scopeVersionRef.current === capturedVersion && !signal?.aborted) {
          setSummaries((prev) =>
            prev.some((s) => s.id === targetSummary.id) ? prev : [targetSummary, ...prev],
          );
          setCloudSyncError(
            error instanceof Error
              ? `Could not delete summary from cloud: ${error.message}`
              : 'Could not delete summary from Firestore.',
          );
        }
      });
    }
  };

  const handleUpdateQuestionSet = (
    updated: QuestionSet,
    options?: { skipCloudSave?: boolean },
  ) => {
    setQuestionSets((prev) => prev.map((set) => (set.id === updated.id ? updated : set)));
    setSelectedQuestionSet((prev) => (prev && prev.id === updated.id ? updated : prev));

    if (
      isCloudPersistenceActive &&
      !options?.skipCloudSave &&
      !updated.isDemonstrationData
    ) {
      const capturedVersion = scopeVersionRef.current;
      const signal = cloudAbortRef.current?.signal;
      void saveCloudQuestionSet(updated, { signal })
        .then(({ questionSet: savedSet }) => {
          if (scopeVersionRef.current !== capturedVersion || signal?.aborted) return;
          const syncedSet: QuestionSet = {
            ...savedSet,
            persistenceStatus: 'firestore_saved',
          };
          setQuestionSets((prev) =>
            prev.map((entry) => (entry.id === updated.id ? syncedSet : entry)),
          );
          setSelectedQuestionSet((prev) =>
            prev && prev.id === updated.id ? syncedSet : prev,
          );
        })
        .catch((error) => {
          if (scopeVersionRef.current === capturedVersion && !signal?.aborted) {
            setCloudSyncError(
              error instanceof Error
                ? `Updated set locally, but cloud sync failed: ${error.message}`
                : 'Updated set locally, but failed to save changes to Firestore.',
            );
          }
        });
    }
  };

  const handlePersistVerification = (
    updatedSet: QuestionSet,
    response: VerificationResponse,
    mode: 'set' | 'single',
    targetQuestionId?: string,
  ) => {
    if (!isCloudPersistenceActive || updatedSet.isDemonstrationData) return;
    const capturedVersion = scopeVersionRef.current;
    const signal = cloudAbortRef.current?.signal;
    const verificationId = `ver-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    void saveCloudVerificationResult(
      {
        id: verificationId,
        questionSetId: updatedSet.id,
        documentId: updatedSet.documentId,
        documentTitle: updatedSet.sourceDocumentName,
        mode,
        targetQuestionId,
        overallStatus: response.overallStatus,
        failureReason: response.failureReason,
        results: response.results,
        metadata: response.metadata,
        updatedQuestionSet: updatedSet,
      },
      { signal },
    )
      .then(({ questionSet: savedSet }) => {
        if (scopeVersionRef.current !== capturedVersion || signal?.aborted) return;
        if (savedSet) {
          const syncedSet: QuestionSet = {
            ...savedSet,
            persistenceStatus: 'firestore_saved',
          };
          setQuestionSets((prev) =>
            prev.map((entry) => (entry.id === updatedSet.id ? syncedSet : entry)),
          );
          setSelectedQuestionSet((prev) =>
            prev && prev.id === updatedSet.id ? syncedSet : prev,
          );
        }
      })
      .catch((error) => {
        if (scopeVersionRef.current === capturedVersion && !signal?.aborted) {
          setCloudSyncError(
            error instanceof Error
              ? `Verification finished, but cloud save failed: ${error.message}`
              : 'Verification finished, but failed to save verification record to Firestore.',
          );
        }
      });
  };

  const handleLogVerificationActivity = (
    setName: string,
    courseCode: string,
    summaryText: string,
  ) => {
    setRecentActivity((prev) => [
      {
        id: `act-${Date.now()}`,
        action: summaryText,
        target: setName,
        courseCode,
        timestamp: new Date().toISOString().slice(0, 10),
        kind: 'verify',
      },
      ...prev,
    ]);
  };

  const linkedSourceDocument = useMemo(() => {
    if (!selectedQuestionSet) return null;
    return studentDocuments.find((doc) => doc.id === selectedQuestionSet.documentId) ?? null;
  }, [selectedQuestionSet, studentDocuments]);

  if (route === '/') {
    return (
      <LandingPage
        theme={theme}
        onToggleTheme={toggleTheme}
        onNavigate={navigate}
        limits={limits}
      />
    );
  }

  if (route === '/login') {
    return (
      <LoginPage theme={theme} onToggleTheme={toggleTheme} onNavigate={navigate} />
    );
  }

  if (route === '/register') {
    return (
      <RegisterPage theme={theme} onToggleTheme={toggleTheme} onNavigate={navigate} />
    );
  }

  if (route === '/forgot-password') {
    return (
      <ForgotPasswordPage
        theme={theme}
        onToggleTheme={toggleTheme}
        onNavigate={navigate}
      />
    );
  }

  const pageMeta: Record<
    '/dashboard' | '/documents' | '/library' | '/summaries' | '/settings',
    { title: string; subtitle: string }
  > = {
    '/dashboard': {
      title: 'Student Dashboard',
      subtitle: `${profile.universityName} · ExamForge Workspace`,
    },
    '/documents': {
      title: 'PDF Documents',
      subtitle: 'Upload course materials, inspect extracted pages, and generate OBJ, Theory, or Smart Summaries',
    },
    '/library': {
      title: 'Question Library',
      subtitle: isCloudPersistenceActive
        ? 'Cloud-synced OBJ & Theory sets, source verification, and model answers'
        : 'Session-generated OBJ & Theory sets, source verification, and demonstration sets',
    },
    '/summaries': {
      title: 'Smart PDF Summaries',
      subtitle: 'Structured study summaries, source references, reading workspace, and PDF export',
    },
    '/settings': {
      title: 'Settings',
      subtitle: 'Profile, theme preferences, and free-tier configuration',
    },
  };

  const workspaceRoute =
    route === '/documents' ||
    route === '/library' ||
    route === '/summaries' ||
    route === '/settings'
      ? route
      : '/dashboard';

  return (
    <>
      <AppShell
        currentRoute={workspaceRoute}
        pageTitle={pageMeta[workspaceRoute].title}
        pageSubtitle={pageMeta[workspaceRoute].subtitle}
        theme={theme}
        onToggleTheme={toggleTheme}
        onNavigate={navigate}
        profile={profile}
        isAuthenticated={isAuthenticated}
        authEmail={authUser?.email ?? null}
        onLogout={handleLogout}
        headerAction={
          workspaceRoute === '/library' || workspaceRoute === '/settings' ? (
            <button
              type="button"
              onClick={() => setUploadModalOpen(true)}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Upload PDF</span>
            </button>
          ) : undefined
        }
      >
        {cloudSyncError && (
          <div
            role="alert"
            className="mb-6 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 sm:flex-row sm:items-center sm:justify-between dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-100"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400"
                aria-hidden="true"
              />
              <span className="leading-relaxed">{cloudSyncError}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {isCloudPersistenceActive && (
                <button
                  type="button"
                  onClick={() => setCloudReloadToken((n) => n + 1)}
                  className="inline-flex min-h-8 items-center rounded-md border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium text-amber-950 transition-colors hover:bg-amber-100 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-100 dark:hover:bg-slate-800"
                >
                  Retry Sync
                </button>
              )}
              <button
                type="button"
                onClick={() => setCloudSyncError(null)}
                className="inline-flex min-h-8 items-center rounded-md px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100/80 dark:text-amber-200 dark:hover:bg-amber-900/40"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {workspaceRoute === '/dashboard' && (
          <DashboardPage
            profile={profile}
            documents={studentDocuments}
            questionSets={studentQuestionSets}
            recentActivity={recentActivity}
            limits={limits}
            isAuthenticated={isAuthenticated}
            isCloudSyncActive={isCloudPersistenceActive}
            onNavigate={navigate}
            onOpenUploadModal={() => setUploadModalOpen(true)}
            onOpenGenerateModal={handleOpenGenerateModal}
            onOpenGenerateTheoryModal={handleOpenGenerateTheoryModal}
            onOpenGenerateSummaryModal={handleOpenGenerateSummaryModal}
            onOpenQuestionSet={(set) => setSelectedQuestionSet(set)}
          />
        )}

        {workspaceRoute === '/documents' && (
          <DocumentsPage
            documents={studentDocuments}
            isAuthenticated={isAuthenticated}
            isCloudSyncActive={isCloudPersistenceActive}
            isLoadingCloud={cloudLoading}
            hasMore={docsHasMore}
            isLoadingMore={loadingMoreDocs}
            onLoadMore={() => void handleLoadMoreDocuments()}
            onOpenUploadModal={() => setUploadModalOpen(true)}
            onPreviewDocument={handlePreviewDocument}
            onGenerateObj={(doc) => handleOpenGenerateModal(doc.id)}
            onGenerateTheory={(doc) => handleOpenGenerateTheoryModal(doc.id)}
            onSummarizeDocument={(doc) => handleOpenGenerateSummaryModal(doc.id)}
            onDeleteDocument={handleDeleteDocument}
            onRestoreDemoDocuments={() =>
              setDocuments((prev) => [
                ...DEMO_DOCUMENTS.map((d) => ({ ...d, ownerId: profile.id })),
                ...prev.filter((d) => !d.isDemonstrationData),
              ])
            }
            onNavigate={navigate}
          />
        )}

        {workspaceRoute === '/library' && (
          <QuestionLibraryPage
            questionSets={studentQuestionSets}
            limits={limits}
            isAuthenticated={isAuthenticated}
            isCloudSyncActive={isCloudPersistenceActive}
            isLoadingCloud={cloudLoading}
            hasMore={setsHasMore}
            isLoadingMore={loadingMoreSets}
            onLoadMore={() => void handleLoadMoreQuestionSets()}
            onOpenQuestionSet={(set) => setSelectedQuestionSet(set)}
            onOpenGenerateModal={() => handleOpenGenerateModal()}
            onOpenGenerateTheoryModal={() => handleOpenGenerateTheoryModal()}
            onDeleteQuestionSet={handleDeleteQuestionSet}
            onRestoreDemoQuestionSets={() => setQuestionSets(DEMO_QUESTION_SETS)}
          />
        )}

        {workspaceRoute === '/summaries' && (
          <SummariesPage
            summaries={studentSummaries}
            documents={studentDocuments}
            activeSummaryId={activeSummaryId}
            limits={limits}
            serverUsage={serverUsage}
            isAuthenticated={isAuthenticated}
            isCloudSyncActive={isCloudPersistenceActive}
            isLoadingCloud={cloudLoading}
            hasMore={summariesHasMore}
            isLoadingMore={loadingMoreSummaries}
            onLoadMore={() => void handleLoadMoreSummaries()}
            onEnsureDocumentChunks={ensureDocumentChunksLoaded}
            onSelectSummary={(id) => navigateToSummary(id)}
            onOpenGenerateSummaryModal={handleOpenGenerateSummaryModal}
            onDeleteSummary={handleDeleteSummary}
            onRestoreDemoSummaries={() =>
              setSummaries(DEMO_SUMMARIES.map((s) => ({ ...s, ownerId: profile.id })))
            }
          />
        )}

        {workspaceRoute === '/settings' && (
          <SettingsPage
            profile={profile}
            onUpdateProfile={setProfile}
            theme={theme}
            onSetTheme={setTheme}
            limits={limits}
            spendingPolicy={spendingPolicy}
            backendHealth={backendHealth}
            serverUsage={serverUsage}
            authStatus={authStatus}
            authEmail={authUser?.email ?? null}
            isFirebaseClientConfigured={isFirebaseConfigured}
            onLogout={handleLogout}
            onNavigate={navigate}
          />
        )}
      </AppShell>

      <UploadPdfModal
        isOpen={uploadModalOpen}
        ownerId={profile.id}
        isCloudSyncActive={isCloudPersistenceActive}
        onClose={() => setUploadModalOpen(false)}
        onAddDocument={handleAddDocument}
        onPreviewDocument={handlePreviewDocument}
        currentMonthlyUploads={monthlyUploadedCount}
        limits={limits}
      />

      <GenerateObjModal
        isOpen={generateModalOpen}
        initialDocumentId={generateTargetDocId}
        documents={studentDocuments}
        profile={profile}
        limits={limits}
        serverUsage={serverUsage}
        isCloudSyncActive={isCloudPersistenceActive}
        onEnsureDocumentChunks={ensureDocumentChunksLoaded}
        onUsageRefresh={refreshServerUsage}
        onClose={() => setGenerateModalOpen(false)}
        onRequestUpload={() => setUploadModalOpen(true)}
        onGenerated={handleExamGenerated}
        onLaunchExam={(set) => setSelectedQuestionSet(set)}
      />

      <GenerateTheoryModal
        isOpen={generateTheoryModalOpen}
        initialDocumentId={generateTheoryTargetDocId}
        documents={studentDocuments}
        profile={profile}
        limits={limits}
        serverUsage={serverUsage}
        isCloudSyncActive={isCloudPersistenceActive}
        onEnsureDocumentChunks={ensureDocumentChunksLoaded}
        onUsageRefresh={refreshServerUsage}
        onClose={() => setGenerateTheoryModalOpen(false)}
        onRequestUpload={() => setUploadModalOpen(true)}
        onGenerated={handleTheoryGenerated}
        onLaunchExam={(set) => setSelectedQuestionSet(set)}
      />

      <GenerateSummaryModal
        isOpen={generateSummaryModalOpen}
        initialDocumentId={generateSummaryTargetDocId}
        documents={studentDocuments}
        profile={profile}
        limits={limits}
        serverUsage={serverUsage}
        isCloudSyncActive={isCloudPersistenceActive}
        onEnsureDocumentChunks={ensureDocumentChunksLoaded}
        onUsageRefresh={refreshServerUsage}
        onClose={() => setGenerateSummaryModalOpen(false)}
        onRequestUpload={() => setUploadModalOpen(true)}
        onGenerated={handleSummaryGenerated}
        onOpenSummary={(created) => {
          navigateToSummary(created.id);
        }}
      />

      <DocumentPreviewModal
        document={selectedDocument}
        isHydratingChunks={Boolean(selectedDocument && hydratingDocIds.has(selectedDocument.id))}
        onClose={() => setSelectedDocument(null)}
        onGenerateObj={(doc) => {
          setSelectedDocument(null);
          handleOpenGenerateModal(doc.id);
        }}
        onGenerateTheory={(doc) => {
          setSelectedDocument(null);
          handleOpenGenerateTheoryModal(doc.id);
        }}
        onSummarizeDocument={(doc) => {
          setSelectedDocument(null);
          handleOpenGenerateSummaryModal(doc.id);
        }}
      />

      <QuestionSetModal
        questionSet={selectedQuestionSet}
        sourceDocument={linkedSourceDocument}
        userId={profile.id}
        limits={limits}
        serverUsage={serverUsage}
        isCloudSyncActive={isCloudPersistenceActive}
        onEnsureDocumentChunks={ensureDocumentChunksLoaded}
        onPersistVerification={handlePersistVerification}
        onUsageRefresh={refreshServerUsage}
        onUpdateQuestionSet={handleUpdateQuestionSet}
        onVerificationLogged={handleLogVerificationActivity}
        onClose={() => setSelectedQuestionSet(null)}
      />
    </>
  );
}
