export type ThemeMode = 'light' | 'dark';

export type AppRoute =
  | '/'
  | '/login'
  | '/register'
  | '/forgot-password'
  | '/dashboard'
  | '/documents'
  | '/library'
  | '/summaries'
  | '/settings';

export type ProcessingStatus =
  | 'ready'
  | 'uploading'
  | 'extracting'
  | 'no_text_ocr_required'
  | 'queued'
  | 'preview_only'
  | 'error';

export type GenerationKind = 'obj' | 'theory' | 'mixed';

export interface UserProfile {
  id: string;
  fullName: string;
  universityEmail: string;
  universityName: string;
  faculty: string;
  department: string;
  level: string;
  isDemoAccount: boolean;
}

export interface ExtractedPdfPage {
  pageNumber: number;
  text: string;
  characterCount: number;
  wordCount: number;
  hasExtractableText: boolean;
}

export interface ExtractedPdfSectionChunk {
  chunkIndex: number;
  startPage: number;
  endPage: number;
  pageNumbers: number[];
  characterCount: number;
}

export interface DocumentMetadata {
  originalFileName: string;
  documentTitle: string;
  fileSizeBytes: number;
  pageCount: number;
  extractionStatus: 'completed' | 'no_text_ocr_required' | 'failed';
  uploadedAt: string;
  extractedTextLength: number;
  processingDurationMs: number;
}

export interface DocumentProcessingProgress {
  stage:
    | 'validating'
    | 'uploading'
    | 'loading_pdf'
    | 'extracting_pages'
    | 'normalizing'
    | 'completed'
    | 'failed';
  uploadPercent: number;
  processingPercent: number;
  currentPage: number;
  totalPages: number;
  message: string;
}

export interface DocumentRecord {
  id: string;
  ownerId: string;
  name: string;
  fileName: string;
  courseCode: string;
  courseName: string;
  department: string;
  pageCount: number;
  fileSizeBytes: number;
  uploadDate: string;
  status: ProcessingStatus;
  isDemonstrationData: boolean;
  persistenceStatus?: PersistenceStatus;
  chunkCount?: number;
  extractedTextLength?: number;
  metadata?: DocumentMetadata;
  pages?: ExtractedPdfPage[];
  sectionPlan?: ExtractedPdfSectionChunk[];
  extractionError?: string;
}

export type AnswerOptionKey = 'A' | 'B' | 'C' | 'D';

export type QuestionDifficulty = 'Easy' | 'Medium' | 'Hard';
export type ObjDifficulty = QuestionDifficulty | 'Mixed';
export type ObjQuestionStyle = 'Recall' | 'Understanding' | 'Application' | 'Mixed';
export type ObjQuestionCount = 5 | 10 | 15 | 20;

export type PersistenceStatus = 'demonstration' | 'session_only' | 'firestore_saved';

export interface ObjectiveOption {
  key: AnswerOptionKey;
  text: string;
}

export type VerificationStatus =
  | 'VERIFIED'
  | 'NEEDS_REVIEW'
  | 'UNSUPPORTED'
  | 'VERIFICATION_FAILED';

export type CorrectionResolutionState = 'pending' | 'accepted' | 'rejected';

export interface ObjVerificationChecks {
  answerSupportedBySource: boolean | null;
  explanationAgreesWithAnswer: boolean | null;
  singleDefensibleAnswer: boolean | null;
  multiplePotentiallyCorrect: boolean | null;
  introducesUnsupportedInfo: boolean | null;
}

export interface TheoryVerificationChecks {
  modelAnswerSupported: boolean | null;
  markingPointsCorrespond: boolean | null;
  coversImportantSourceInfo: boolean | null;
  markingAllocationConsistent: boolean | null;
  containsUnsupportedStatements: boolean | null;
}

export interface SubsectionEvidenceEntry {
  label: string;
  pageNumbers: number[];
  excerpt: string;
  verifiedAgainstPages: boolean;
}

export interface SubsectionVerificationResult {
  label: string;
  modelAnswerSupported: boolean | null;
  markingPointsCorrespond: boolean | null;
  coversImportantSourceInfo: boolean | null;
  markingAllocationConsistent: boolean | null;
  containsUnsupportedStatements: boolean | null;
  evidencePageNumbers: number[];
  evidenceExcerpt: string;
  verifiedAgainstPages: boolean;
  warning?: string;
}

export interface VerificationEvidence {
  documentName: string;
  pageNumbers: number[];
  excerpt: string;
  verifiedAgainstPages: boolean;
  subsectionEvidence?: SubsectionEvidenceEntry[];
}

export interface ProposedObjCorrection {
  correctAnswer?: AnswerOptionKey;
  explanation?: string;
  sourcePageNumbers?: number[];
  sourceExcerpt?: string;
  rationale: string;
}

export interface ProposedTheoryCorrection {
  modelAnswer?: string;
  keyPoints?: string[];
  markingGuide?: TheoryMarkingBreakdownItem[];
  subsections?: TheorySubsection[];
  sourcePageNumbers?: number[];
  sourceExcerpt?: string;
  rationale: string;
}

export interface OriginalObjSnapshot {
  correctAnswer: AnswerOptionKey;
  explanation: string;
  sourcePageNumber?: number;
  sourcePageNumbers?: number[];
  sourceExcerpt?: string;
}

export interface OriginalTheorySnapshot {
  modelAnswer: string;
  keyPoints: string[];
  markingGuide: TheoryMarkingBreakdownItem[];
  subsections?: TheorySubsection[];
  sourcePageNumbers: number[];
  sourceExcerpt?: string;
}

export interface QuestionVerificationRecord {
  status: VerificationStatus;
  verifiedAt: string;
  model: string;
  summary: string;
  warnings: string[];
  evidence: VerificationEvidence;
  objChecks?: ObjVerificationChecks;
  theoryChecks?: TheoryVerificationChecks;
  diagnosticsComplete?: boolean;
  missingDiagnosticFields?: string[];
  subsectionResults?: SubsectionVerificationResult[];
  proposedObjCorrection?: ProposedObjCorrection;
  proposedTheoryCorrection?: ProposedTheoryCorrection;
  correctionState?: CorrectionResolutionState;
  resolvedAt?: string;
  originalObjSnapshot?: OriginalObjSnapshot;
  originalTheorySnapshot?: OriginalTheorySnapshot;
}

export interface QuestionSetVerificationSummary {
  verifiedCount: number;
  needsReviewCount: number;
  unsupportedCount: number;
  failedCount: number;
  unverifiedCount: number;
  totalQuestions: number;
  lastVerifiedAt: string;
  model: string;
}

export interface ObjectiveQuestion {
  id: string;
  prompt: string;
  options: ObjectiveOption[];
  correctAnswer: AnswerOptionKey;
  explanation: string;
  topic: string;
  difficulty: QuestionDifficulty;
  sourceDocumentId: string;
  sourceDocumentName: string;
  sourcePageNumber?: number;
  sourcePageNumbers?: number[];
  sourceExcerpt?: string;
  supportStatus?: GroundingSupportStatus;
  verification?: QuestionVerificationRecord;
}

export type TheoryQuestionFormat = 'short_answer' | 'structured' | 'essay' | 'mixed';
export type ConcreteTheoryType = 'short_answer' | 'structured' | 'essay';
export type TheoryQuestionCount = 1 | 3 | 5 | 10;
export type GroundingSupportStatus = 'fully_supported' | 'needs_review';

export interface TheoryMarkingBreakdownItem {
  criterion: string;
  marks: number;
}

export interface TheorySubsection {
  label: string;
  prompt: string;
  marks: number;
  modelAnswer: string;
  keyPoints: string[];
  markingGuide?: TheoryMarkingBreakdownItem[];
}

export interface TheoryQuestion {
  id: string;
  questionType: ConcreteTheoryType;
  prompt: string;
  difficulty: QuestionDifficulty;
  topic: string;
  marks: number;
  modelAnswer: string;
  keyPoints: string[];
  markingGuide: TheoryMarkingBreakdownItem[];
  subsections?: TheorySubsection[];
  sourceDocumentId: string;
  sourceDocumentName: string;
  sourcePageNumbers: number[];
  sourceExcerpt?: string;
  supportStatus: GroundingSupportStatus;
  groundingWarning?: string;
  verification?: QuestionVerificationRecord;
}

export interface ProcessedSectionSummary {
  chunkIndex: number;
  startPage: number;
  endPage: number;
  pageNumbers: number[];
  status: 'processed' | 'skipped_no_text';
  questionsAccepted: number;
  topicsIdentified: string[];
}

export interface ExamGenerationConfig {
  questionCount: ObjQuestionCount;
  difficulty: ObjDifficulty;
  questionStyle: ObjQuestionStyle;
  includeExplanations: true;
  includeSourcePageReferences: true;
}

export interface TheoryGenerationConfig {
  format: TheoryQuestionFormat;
  questionCount: TheoryQuestionCount;
  difficulty: ObjDifficulty;
  topicFocus?: string;
  marksPerQuestion?: number;
}

export interface ExamGenerationMetadata {
  model: string;
  difficulty: ObjDifficulty;
  questionStyle: ObjQuestionStyle;
  requestedCount: number;
  generatedCount: number;
  chunksPlanned: number;
  chunksProcessed: number;
  sectionsProcessed: ProcessedSectionSummary[];
  topicsIdentified: string[];
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  rejectedCount: number;
  deduplicatedCount: number;
  durationMs: number;
}

export interface TheoryGenerationMetadata {
  model: string;
  format: TheoryQuestionFormat;
  difficulty: ObjDifficulty;
  topicFocus?: string;
  marksPerQuestion?: number;
  requestedCount: number;
  generatedCount: number;
  chunksPlanned: number;
  chunksProcessed: number;
  sectionsProcessed: ProcessedSectionSummary[];
  topicsIdentified: string[];
  warnings: string[];
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  rejectedCount: number;
  deduplicatedCount: number;
  durationMs: number;
}

export interface QuestionSet {
  id: string;
  ownerId?: string;
  name: string;
  documentId: string;
  sourceDocumentName: string;
  courseCode: string;
  courseName: string;
  objCount: number;
  theoryCount: number;
  dateGenerated: string;
  isDemonstrationData: boolean;
  persistenceStatus?: PersistenceStatus;
  generationMetadata?: ExamGenerationMetadata;
  theoryGenerationMetadata?: TheoryGenerationMetadata;
  verificationSummary?: QuestionSetVerificationSummary;
  objectiveQuestions: ObjectiveQuestion[];
  theoryQuestions: TheoryQuestion[];
}

export interface ExamGenerationRequestPayload {
  userId: string;
  documentId: string;
  documentTitle: string;
  courseCode: string;
  courseName: string;
  pages: ExtractedPdfPage[];
  sectionPlan?: ExtractedPdfSectionChunk[];
  config: ExamGenerationConfig;
}

export interface ExamGenerationResponse {
  questionSet: QuestionSet;
  metadata: ExamGenerationMetadata;
  usage: {
    sessionGenerationsUsed: number;
    maxMonthlyGenerations: number;
    remainingMonthlyGenerations: number;
    sessionSpendUsd: number;
    globalMonthlyCeilingUsd: number;
    usageTrackingConnected: boolean;
  };
}

export interface TheoryGenerationRequestPayload {
  userId: string;
  documentId: string;
  documentTitle: string;
  courseCode: string;
  courseName: string;
  pages: ExtractedPdfPage[];
  sectionPlan?: ExtractedPdfSectionChunk[];
  config: TheoryGenerationConfig;
}

export interface TheoryGenerationResponse {
  questionSet: QuestionSet;
  metadata: TheoryGenerationMetadata;
  usage: {
    sessionGenerationsUsed: number;
    maxMonthlyGenerations: number;
    remainingMonthlyGenerations: number;
    sessionSpendUsd: number;
    globalMonthlyCeilingUsd: number;
    usageTrackingConnected: boolean;
  };
}

export interface VerificationRequestPayload {
  userId: string;
  questionSetId: string;
  documentId: string;
  documentTitle: string;
  pages: ExtractedPdfPage[];
  mode: 'set' | 'single';
  targetQuestionId?: string;
  objectiveQuestions: ObjectiveQuestion[];
  theoryQuestions: TheoryQuestion[];
}

export interface VerificationQuestionResult {
  questionId: string;
  kind: 'obj' | 'theory';
  verification: QuestionVerificationRecord;
}

export interface VerificationResponse {
  questionSetId: string;
  results: VerificationQuestionResult[];
  overallStatus: 'completed' | 'partial_failure' | 'failed';
  failureReason?: string;
  metadata: {
    model: string;
    totalVerifiedAttempted: number;
    verifiedCount: number;
    needsReviewCount: number;
    unsupportedCount: number;
    failedCount: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
    durationMs: number;
  };
  usage: {
    sessionVerificationsUsed: number;
    maxMonthlyVerifications: number;
    remainingMonthlyVerifications: number;
    sessionSpendUsd: number;
    globalMonthlyCeilingUsd: number;
    usageTrackingConnected: boolean;
  };
}

export type SummaryFormat =
  | 'quick'
  | 'detailed'
  | 'chapter_by_chapter'
  | 'revision_notes'
  | 'simplified';

export type SummaryLength = 'short' | 'medium' | 'detailed';

export type SummarySectionProcessingStatus =
  | 'completed'
  | 'partial'
  | 'insufficient_content'
  | 'omitted'
  | 'failed';

export interface SummarySectionDescriptor {
  sectionId: string;
  index: number;
  title: string;
  detectedHeading?: string;
  startPage: number;
  endPage: number;
  pageNumbers: number[];
  characterCount: number;
  isThinContent: boolean;
}

export interface SummaryGenerationConfig {
  format: SummaryFormat;
  length: SummaryLength;
  targetSectionId: 'all' | string;
  includeDefinitions: boolean;
  includeFormulas: boolean;
  includeExamples: boolean;
  includeRevisionPoints: boolean;
}

export interface SummaryDefinitionItem {
  term: string;
  definition: string;
  pageNumbers: number[];
  sourceSupported: boolean;
}

export interface SummaryFormulaItem {
  name: string;
  expression: string;
  meaning: string;
  pageNumbers: number[];
  preservedFromSource: boolean;
}

export interface SummaryProcessItem {
  title: string;
  steps: string[];
  pageNumbers: number[];
}

export interface SummaryComparisonItem {
  topic: string;
  comparisonSummary: string;
  pageNumbers: number[];
}

export interface SummaryExampleItem {
  title: string;
  description: string;
  isIllustrative: boolean;
  pageNumbers: number[];
}

export interface SummarySectionOutput {
  sectionId: string;
  index: number;
  originalHeading: string;
  sourceDocumentName: string;
  pageNumbers: number[];
  processingStatus: SummarySectionProcessingStatus;
  statusNote?: string;
  sectionOverview: string;
  importantExplanations: string[];
  explanatoryWordingNotes: string[];
  keyPoints: string[];
  definitions: SummaryDefinitionItem[];
  formulas: SummaryFormulaItem[];
  processes: SummaryProcessItem[];
  comparisons: SummaryComparisonItem[];
  examples: SummaryExampleItem[];
  sourceEvidenceExcerpts: string[];
  evidenceVerifiedAgainstPages: boolean;
}

export interface SummaryConsolidationOutput {
  mainSubject: string;
  overview: string;
  centralIdeas: string[];
  conceptRelationships: string[];
  majorConclusions: string[];
  revisionPoints: string[];
}

export interface SummaryFormulaPreservationReport {
  sourceFormulasDetected: number;
  preservedCount: number;
  missingExpressions: string[];
  warnings: string[];
}

export interface SummaryGenerationMetadata {
  model: string;
  format: SummaryFormat;
  length: SummaryLength;
  targetSectionId: 'all' | string;
  stagesCompleted: Array<'document_analysis' | 'section_summarisation' | 'consolidation' | 'final_validation'>;
  sectionsDetected: number;
  sectionsProcessed: number;
  sectionsOmitted: number;
  omittedSectionTitles: string[];
  omissionReason?: string;
  formulaPreservation: SummaryFormulaPreservationReport;
  warnings: string[];
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  durationMs: number;
}

export interface SummaryRecord {
  id: string;
  ownerId: string;
  title: string;
  documentId: string;
  sourceDocumentName: string;
  sourceFileName?: string;
  courseCode: string;
  courseName: string;
  format: SummaryFormat;
  length: SummaryLength;
  createdAt: string;
  isDemonstrationData: boolean;
  persistenceStatus: PersistenceStatus;
  overallStatus: 'completed' | 'partial' | 'failed';
  consolidation: SummaryConsolidationOutput;
  sections: SummarySectionOutput[];
  metadata: SummaryGenerationMetadata;
}

export interface SummaryGenerationRequestPayload {
  userId: string;
  documentId: string;
  documentTitle: string;
  sourceFileName?: string;
  courseCode: string;
  courseName: string;
  pages: ExtractedPdfPage[];
  config: SummaryGenerationConfig;
}

export interface SummaryGenerationResponse {
  summary: SummaryRecord;
  metadata: SummaryGenerationMetadata;
  usage: {
    sessionSummariesUsed: number;
    maxMonthlySummaries: number;
    remainingMonthlySummaries: number;
    sessionSpendUsd: number;
    globalMonthlyCeilingUsd: number;
    usageTrackingConnected: boolean;
  };
}

export interface SummaryPipelineProgressEvent {
  stage:
    | 'document_analysis'
    | 'section_summarisation'
    | 'consolidation'
    | 'final_validation'
    | 'completed';
  stepNumber: 1 | 2 | 3 | 4 | 5;
  message: string;
  sectionsCompleted: number;
  totalSections: number;
  elapsedMs: number;
}

export interface ActivityEntry {
  id: string;
  action: string;
  target: string;
  courseCode: string;
  timestamp: string;
  kind: 'upload' | 'obj' | 'theory' | 'verify' | 'summary' | 'export';
}

export interface FreeUsageLimits {
  planId: string;
  planName: string;
  maxMonthlyPdfUploads: number;
  maxMonthlyGenerations: number;
  maxMonthlyVerifications: number;
  maxMonthlySummaries: number;
  maxSummarySections: number;
  maxSummaryOutputTokens: number;
  maxUploadFileSizeBytes: number;
  maxObjQuestionsPerGeneration: number;
  maxTheoryQuestionsPerGeneration: number;
  maxSavedQuestionSets: number;
  answersAndExplanationsIncluded: boolean;
  practiceModeIncluded: boolean;
  pdfExportIncluded: boolean;
  configurableByAdmin: boolean;
}

export interface MonthlyUsageRecord {
  userId: string;
  monthKey: string; // e.g. "2026-11"
  pdfUploadsCount: number;
  generationsCount: number;
  objQuestionsGenerated: number;
  theoryQuestionsGenerated: number;
  savedQuestionSetsCount: number;
  isLiveTrackingConnected: boolean;
}

export interface ApiConsumptionRecord {
  requestId: string;
  userId: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  createdAt: string;
}

export interface GlobalSpendingPolicy {
  monthlyCeilingUsd: number;
  softAlertThresholdRatio: number;
  perUserRequestsPerMinute: number;
  perUserGenerationsPerDay: number;
}

export type AuthActionCode =
  | 'FIREBASE_NOT_CONNECTED'
  | 'VALIDATION_ERROR'
  | 'AUTH_ERROR'
  | 'NETWORK_ERROR'
  | 'OK';

export type AuthSessionStatus =
  | 'loading'
  | 'authenticated'
  | 'guest'
  | 'unauthenticated';

export interface AuthUserSummary {
  uid: string;
  email: string | null;
  displayName: string | null;
  emailVerified: boolean;
}

export interface AuthActionResult {
  connected: boolean;
  code: AuthActionCode;
  message: string;
}

export interface BackendHealthStatus {
  status: 'ok';
  phase: number;
  geminiConfigured: boolean;
  geminiModel?: string;
  firebaseAdminConfigured: boolean;
  persistenceMode?: 'session_only' | 'firebase_ready';
  cloudPersistenceConnected?: boolean;
  usageTrackingConnected: boolean;
  timestamp: string;
}

export interface PaginatedPersistenceResponse<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface SavedVerificationRecordSummary {
  id: string;
  ownerId: string;
  questionSetId: string;
  documentId: string;
  documentTitle: string;
  mode: 'set' | 'single';
  targetQuestionId?: string;
  overallStatus: VerificationResponse['overallStatus'];
  failureReason?: string;
  results: VerificationQuestionResult[];
  metadata: VerificationResponse['metadata'];
  createdAt: string;
  updatedAt: string;
}

export interface GuestSessionBootstrapResponse {
  workspaceName: string;
  sessionId: string;
  authMode: 'signed_anon_cookie' | 'guest_token';
  expiresAt: string;
  ttlHours: number;
  cookieAuthenticated: boolean;
  guestPersistenceMode: 'session_only' | 'firebase_ready';
  fallbackToken: string | null;
  fallbackExpiresAt: string | null;
}

export interface ServerUsageStatusResponse {
  monthKey: string;
  authMode: 'firebase_bearer' | 'signed_anon_cookie' | 'guest_token';
  sessionId?: string;
  expiresAt?: string;
  isAuthenticated: boolean;
  persistenceMode: 'session_only' | 'firebase_ready';
  firebaseConfigured: boolean;
  usageTrackingConnected: boolean;
  limits: FreeUsageLimits;
  spendingPolicy: GlobalSpendingPolicy;
  usage: {
    generationsUsed: number;
    generationsRemaining: number;
    verificationsUsed: number;
    verificationsRemaining: number;
    summariesUsed: number;
    summariesRemaining: number;
    uploadsUsed?: number;
    uploadsRemaining?: number;
    spendUsd: number;
  };
}

