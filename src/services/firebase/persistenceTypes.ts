import type {
  PersistenceStatus,
  SummaryConsolidationOutput,
  SummaryFormat,
  SummaryLength,
  SummarySectionOutput,
} from '../../types/domain';

export type PersistenceErrorCode =
  | 'FIREBASE_NOT_CONNECTED'
  | 'UNAUTHENTICATED'
  | 'PERMISSION_DENIED'
  | 'VALIDATION_ERROR'
  | 'STORAGE_ERROR';

export class PersistenceError extends Error {
  constructor(
    public readonly code: PersistenceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PersistenceError';
  }
}

export interface PersistedPageSummaryEntry {
  pageNumber: number;
  characterCount: number;
  wordCount: number;
  hasExtractableText: boolean;
}

export interface PersistedDocumentRecord {
  id: string;
  ownerUserId: string;
  documentName: string;
  fileName: string;
  fileType: 'application/pdf';
  fileSizeBytes: number;
  storagePath: string;
  uploadTimestamp: string;
  pageCount: number;
  extractedTextLength: number;
  extractionStatus: 'completed' | 'no_text_ocr_required' | 'failed';
  courseCode: string;
  courseName: string;
  department: string;
  extractedPagesSummary?: PersistedPageSummaryEntry[];
}

export interface PersistedSummaryTocEntry {
  sectionId: string;
  title: string;
  pageNumbers: number[];
}

export interface PersistedSummaryRecord {
  id: string;
  ownerUserId: string;
  sourceDocumentId: string;
  sourceDocumentName: string;
  courseCode: string;
  courseName: string;
  summaryTitle: string;
  summaryFormat: SummaryFormat;
  summaryLength: SummaryLength;
  summaryContent: {
    consolidation: SummaryConsolidationOutput;
    sections: SummarySectionOutput[];
  };
  tableOfContents: PersistedSummaryTocEntry[];
  pageCitations: number[];
  createdAt: string;
  persistenceStatus: PersistenceStatus;
}

export interface PersistedUsageRecord {
  ownerUserId: string;
  monthKey: string;
  verificationsUsed: number;
  summariesUsed: number;
  generationsUsed: number;
  updatedAt: string;
}
