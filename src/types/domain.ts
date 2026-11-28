export type ThemeMode = 'light' | 'dark';

export type AppRoute =
  | '/'
  | '/login'
  | '/register'
  | '/forgot-password'
  | '/dashboard'
  | '/documents'
  | '/library'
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
  answerSupportedBySource: boolean;
  explanationAgreesWithAnswer: boolean;
  singleDefensibleAnswer: boolean;
  multiplePotentiallyCorrect: boolean;
  introducesUnsupportedInfo: boolean;
}

export interface TheoryVerificationChecks {
  modelAnswerSupported: boolean;
  markingPointsCorrespond: boolean;
  coversImportantSourceInfo: boolean;
  markingAllocationConsistent: boolean;
  containsUnsupportedStatements: boolean;
}

export interface VerificationEvidence {
  documentName: string;
  pageNumbers: number[];
  excerpt: string;
  verifiedAgainstPages: boolean;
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

export interface ActivityEntry {
  id: string;
  action: string;
  target: string;
  courseCode: string;
  timestamp: string;
  kind: 'upload' | 'obj' | 'theory' | 'verify' | 'export';
}

export interface FreeUsageLimits {
  planId: string;
  planName: string;
  maxMonthlyPdfUploads: number;
  maxMonthlyGenerations: number;
  maxMonthlyVerifications: number;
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

export interface AuthActionResult {
  connected: boolean;
  code: 'FIREBASE_NOT_CONNECTED' | 'VALIDATION_ERROR' | 'OK';
  message: string;
}

export interface BackendHealthStatus {
  status: 'ok';
  phase: number;
  geminiConfigured: boolean;
  geminiModel?: string;
  firebaseAdminConfigured: boolean;
  usageTrackingConnected: boolean;
  timestamp: string;
}
