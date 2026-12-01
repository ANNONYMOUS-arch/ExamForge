import { useCallback, useEffect, useMemo, useState } from 'react';
import { Upload } from 'lucide-react';
import {
  DEFAULT_FREE_USAGE_LIMITS,
  DEFAULT_GLOBAL_SPENDING_POLICY,
} from './config/usagePolicy';
import {
  DEMO_DOCUMENTS,
  DEMO_QUESTION_SETS,
  DEMO_RECENT_ACTIVITY,
  DEMO_STUDENT_PROFILE,
  DEMO_SUMMARIES,
} from './data/demoData';
import { useRouter } from './hooks/useRouter';
import { useTheme } from './hooks/useTheme';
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
} from './types/domain';

export default function App() {
  const { route, summaryId: activeSummaryId, navigate, navigateToSummary } = useRouter();
  const { theme, setTheme, toggleTheme } = useTheme();

  const [profile, setProfile] = useState<UserProfile>(DEMO_STUDENT_PROFILE);
  const [documents, setDocuments] = useState<DocumentRecord[]>(DEMO_DOCUMENTS);
  const [questionSets, setQuestionSets] = useState<QuestionSet[]>(DEMO_QUESTION_SETS);
  const [summaries, setSummaries] = useState<SummaryRecord[]>(DEMO_SUMMARIES);
  const [recentActivity, setRecentActivity] = useState<ActivityEntry[]>(DEMO_RECENT_ACTIVITY);

  const [limits, setLimits] = useState<FreeUsageLimits>(DEFAULT_FREE_USAGE_LIMITS);
  const [spendingPolicy, setSpendingPolicy] = useState<GlobalSpendingPolicy>(
    DEFAULT_GLOBAL_SPENDING_POLICY,
  );
  const [backendHealth, setBackendHealth] = useState<BackendHealthStatus | null>(null);
  const [serverUsage, setServerUsage] = useState<ServerUsageStatusResponse | null>(null);

  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [generateModalOpen, setGenerateModalOpen] = useState(false);
  const [generateTargetDocId, setGenerateTargetDocId] = useState<string | null>(null);
  const [generateTheoryModalOpen, setGenerateTheoryModalOpen] = useState(false);
  const [generateTheoryTargetDocId, setGenerateTheoryTargetDocId] = useState<string | null>(null);
  const [generateSummaryModalOpen, setGenerateSummaryModalOpen] = useState(false);
  const [generateSummaryTargetDocId, setGenerateSummaryTargetDocId] = useState<string | null>(null);
  const [selectedDocument, setSelectedDocument] = useState<DocumentRecord | null>(null);
  const [selectedQuestionSet, setSelectedQuestionSet] = useState<QuestionSet | null>(null);

  const refreshServerUsage = useCallback(() => {
    void fetchServerUsage().then((usageStatus) => {
      if (usageStatus) {
        setServerUsage(usageStatus);
        setLimits(usageStatus.limits);
        setSpendingPolicy(usageStatus.spendingPolicy);
      }
    });
  }, []);

  useEffect(() => {
    let active = true;
    void fetchBackendHealth().then((health) => {
      if (active && health) setBackendHealth(health);
    });
    void fetchServerUsage().then((usageStatus) => {
      if (!active) return;
      if (usageStatus) {
        setServerUsage(usageStatus);
        setLimits(usageStatus.limits);
        setSpendingPolicy(usageStatus.spendingPolicy);
        return;
      }
      void fetchActiveUsageLimits().then((data) => {
        if (active) {
          setLimits(data.limits);
          setSpendingPolicy(data.spendingPolicy);
        }
      });
    });
    return () => {
      active = false;
    };
  }, []);

  // Scope documents strictly to the active student profile
  const studentDocuments = useMemo(
    () => documents.filter((doc) => doc.ownerId === profile.id),
    [documents, profile.id],
  );

  // Count non-demonstration PDFs uploaded by the student in the current session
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
  };

  const handleExamGenerated = (result: ExamGenerationResponse) => {
    setQuestionSets((prev) => [result.questionSet, ...prev]);
    setRecentActivity((prev) => [
      {
        id: `act-${Date.now()}`,
        action: `Generated ${result.questionSet.objCount} grounded OBJ questions`,
        target: result.questionSet.name,
        courseCode: result.questionSet.courseCode,
        timestamp: result.questionSet.dateGenerated,
        kind: 'obj',
      },
      ...prev,
    ]);
    refreshServerUsage();
  };

  const handleTheoryGenerated = (result: TheoryGenerationResponse) => {
    setQuestionSets((prev) => [result.questionSet, ...prev]);
    setRecentActivity((prev) => [
      {
        id: `act-${Date.now()}`,
        action: `Generated ${result.questionSet.theoryCount} grounded Theory question${result.questionSet.theoryCount === 1 ? '' : 's'}`,
        target: result.questionSet.name,
        courseCode: result.questionSet.courseCode,
        timestamp: result.questionSet.dateGenerated,
        kind: 'theory',
      },
      ...prev,
    ]);
    refreshServerUsage();
  };

  const handleDeleteDocument = (id: string) => {
    setDocuments((prev) => prev.filter((doc) => doc.id !== id));
    if (selectedDocument?.id === id) {
      setSelectedDocument(null);
    }
  };

  const handleDeleteQuestionSet = (id: string) => {
    setQuestionSets((prev) => prev.filter((set) => set.id !== id));
    if (selectedQuestionSet?.id === id) {
      setSelectedQuestionSet(null);
    }
  };

  const handleSummaryGenerated = (result: SummaryGenerationResponse) => {
    setSummaries((prev) => [result.summary, ...prev]);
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
  };

  const handleDeleteSummary = (id: string) => {
    setSummaries((prev) => prev.filter((s) => s.id !== id));
    if (activeSummaryId === id) {
      navigateToSummary(null);
    }
  };

  const handleUpdateQuestionSet = (updated: QuestionSet) => {
    setQuestionSets((prev) => prev.map((set) => (set.id === updated.id ? updated : set)));
    setSelectedQuestionSet((prev) => (prev && prev.id === updated.id ? updated : prev));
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
      subtitle: 'Session-generated OBJ & Theory sets, source verification, and demonstration sets',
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
        {workspaceRoute === '/dashboard' && (
          <DashboardPage
            profile={profile}
            documents={studentDocuments}
            questionSets={questionSets}
            recentActivity={recentActivity}
            limits={limits}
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
            onOpenUploadModal={() => setUploadModalOpen(true)}
            onPreviewDocument={(doc) => setSelectedDocument(doc)}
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
            questionSets={questionSets}
            limits={limits}
            onOpenQuestionSet={(set) => setSelectedQuestionSet(set)}
            onOpenGenerateModal={() => handleOpenGenerateModal()}
            onOpenGenerateTheoryModal={() => handleOpenGenerateTheoryModal()}
            onDeleteQuestionSet={handleDeleteQuestionSet}
            onRestoreDemoQuestionSets={() => setQuestionSets(DEMO_QUESTION_SETS)}
          />
        )}

        {workspaceRoute === '/summaries' && (
          <SummariesPage
            summaries={summaries}
            documents={studentDocuments}
            activeSummaryId={activeSummaryId}
            limits={limits}
            serverUsage={serverUsage}
            onSelectSummary={(id) => navigateToSummary(id)}
            onOpenGenerateSummaryModal={handleOpenGenerateSummaryModal}
            onDeleteSummary={handleDeleteSummary}
            onRestoreDemoSummaries={() => setSummaries(DEMO_SUMMARIES)}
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
          />
        )}
      </AppShell>

      <UploadPdfModal
        isOpen={uploadModalOpen}
        ownerId={profile.id}
        onClose={() => setUploadModalOpen(false)}
        onAddDocument={handleAddDocument}
        onPreviewDocument={(doc) => setSelectedDocument(doc)}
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
        onUsageRefresh={refreshServerUsage}
        onUpdateQuestionSet={handleUpdateQuestionSet}
        onVerificationLogged={handleLogVerificationActivity}
        onClose={() => setSelectedQuestionSet(null)}
      />
    </>
  );
}
