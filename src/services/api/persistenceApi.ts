import type {
  DocumentRecord,
  ExtractedPdfPage,
  PaginatedPersistenceResponse,
  QuestionSet,
  SavedVerificationRecordSummary,
  SummaryRecord,
  VerificationResponse,
} from '../../types/domain';
import { ExamApiError, fetchWithDynamicFirebaseAuth } from './examApi';

async function parseJsonOrThrow<T>(response: Response): Promise<T> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const err = (body ?? {}) as {
      error?: string;
      code?: string;
      retryable?: boolean;
    };
    throw new ExamApiError(
      err.error ?? `Cloud persistence request failed with status ${response.status}.`,
      response.status,
      err.code,
      typeof err.retryable === 'boolean'
        ? err.retryable
        : response.status === 429 || response.status >= 500,
    );
  }

  return body as T;
}

function buildQueryString(params: Record<string, string | number | undefined>): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      qs.set(key, String(value));
    }
  }
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : '';
}

export async function listCloudDocuments(options: {
  limit?: number;
  cursor?: string | null;
  signal?: AbortSignal;
} = {}): Promise<PaginatedPersistenceResponse<DocumentRecord>> {
  const query = buildQueryString({
    limit: options.limit,
    cursor: options.cursor ?? undefined,
  });
  const { response } = await fetchWithDynamicFirebaseAuth(`/api/persistence/documents${query}`, {
    method: 'GET',
    signal: options.signal,
  });
  return parseJsonOrThrow<PaginatedPersistenceResponse<DocumentRecord>>(response);
}

export async function saveCloudDocument(
  document: DocumentRecord,
  options: { signal?: AbortSignal } = {},
): Promise<{ document: DocumentRecord; chunkCount: number }> {
  const { response } = await fetchWithDynamicFirebaseAuth('/api/persistence/documents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(document),
    signal: options.signal,
  });
  return parseJsonOrThrow<{ document: DocumentRecord; chunkCount: number }>(response);
}

export async function getCloudDocumentChunks(
  documentId: string,
  options: { signal?: AbortSignal } = {},
): Promise<{ document: DocumentRecord; pages: ExtractedPdfPage[]; chunkCount: number }> {
  const { response } = await fetchWithDynamicFirebaseAuth(
    `/api/persistence/documents/${encodeURIComponent(documentId)}/chunks`,
    {
      method: 'GET',
      signal: options.signal,
    },
  );
  return parseJsonOrThrow<{
    document: DocumentRecord;
    pages: ExtractedPdfPage[];
    chunkCount: number;
  }>(response);
}

export async function deleteCloudDocument(
  documentId: string,
  options: { signal?: AbortSignal } = {},
): Promise<{ deleted: boolean }> {
  const { response } = await fetchWithDynamicFirebaseAuth(
    `/api/persistence/documents/${encodeURIComponent(documentId)}`,
    {
      method: 'DELETE',
      signal: options.signal,
    },
  );
  return parseJsonOrThrow<{ deleted: boolean }>(response);
}

export async function listCloudQuestionSets(options: {
  limit?: number;
  cursor?: string | null;
  signal?: AbortSignal;
} = {}): Promise<PaginatedPersistenceResponse<QuestionSet>> {
  const query = buildQueryString({
    limit: options.limit,
    cursor: options.cursor ?? undefined,
  });
  const { response } = await fetchWithDynamicFirebaseAuth(
    `/api/persistence/question-sets${query}`,
    {
      method: 'GET',
      signal: options.signal,
    },
  );
  return parseJsonOrThrow<PaginatedPersistenceResponse<QuestionSet>>(response);
}

export async function saveCloudQuestionSet(
  questionSet: QuestionSet,
  options: { signal?: AbortSignal } = {},
): Promise<{ questionSet: QuestionSet }> {
  const { response } = await fetchWithDynamicFirebaseAuth('/api/persistence/question-sets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(questionSet),
    signal: options.signal,
  });
  return parseJsonOrThrow<{ questionSet: QuestionSet }>(response);
}

export async function deleteCloudQuestionSet(
  questionSetId: string,
  options: { signal?: AbortSignal } = {},
): Promise<{ deleted: boolean }> {
  const { response } = await fetchWithDynamicFirebaseAuth(
    `/api/persistence/question-sets/${encodeURIComponent(questionSetId)}`,
    {
      method: 'DELETE',
      signal: options.signal,
    },
  );
  return parseJsonOrThrow<{ deleted: boolean }>(response);
}

export async function listCloudSummaries(options: {
  limit?: number;
  cursor?: string | null;
  signal?: AbortSignal;
} = {}): Promise<PaginatedPersistenceResponse<SummaryRecord>> {
  const query = buildQueryString({
    limit: options.limit,
    cursor: options.cursor ?? undefined,
  });
  const { response } = await fetchWithDynamicFirebaseAuth(`/api/persistence/summaries${query}`, {
    method: 'GET',
    signal: options.signal,
  });
  return parseJsonOrThrow<PaginatedPersistenceResponse<SummaryRecord>>(response);
}

export async function saveCloudSummary(
  summary: SummaryRecord,
  options: { signal?: AbortSignal } = {},
): Promise<{ summary: SummaryRecord }> {
  const { response } = await fetchWithDynamicFirebaseAuth('/api/persistence/summaries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(summary),
    signal: options.signal,
  });
  return parseJsonOrThrow<{ summary: SummaryRecord }>(response);
}

export async function deleteCloudSummary(
  summaryId: string,
  options: { signal?: AbortSignal } = {},
): Promise<{ deleted: boolean }> {
  const { response } = await fetchWithDynamicFirebaseAuth(
    `/api/persistence/summaries/${encodeURIComponent(summaryId)}`,
    {
      method: 'DELETE',
      signal: options.signal,
    },
  );
  return parseJsonOrThrow<{ deleted: boolean }>(response);
}

export async function saveCloudVerificationResult(
  payload: {
    id: string;
    questionSetId: string;
    documentId: string;
    documentTitle: string;
    mode: 'set' | 'single';
    targetQuestionId?: string;
    overallStatus: VerificationResponse['overallStatus'];
    failureReason?: string;
    results: VerificationResponse['results'];
    metadata: VerificationResponse['metadata'];
    updatedQuestionSet?: QuestionSet;
  },
  options: { signal?: AbortSignal } = {},
): Promise<{ record: SavedVerificationRecordSummary; questionSet?: QuestionSet }> {
  const { response } = await fetchWithDynamicFirebaseAuth('/api/persistence/verifications', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: options.signal,
  });
  return parseJsonOrThrow<{
    record: SavedVerificationRecordSummary;
    questionSet?: QuestionSet;
  }>(response);
}

export async function listCloudVerificationResults(options: {
  questionSetId?: string;
  limit?: number;
  cursor?: string | null;
  signal?: AbortSignal;
} = {}): Promise<PaginatedPersistenceResponse<SavedVerificationRecordSummary>> {
  const query = buildQueryString({
    questionSetId: options.questionSetId,
    limit: options.limit,
    cursor: options.cursor ?? undefined,
  });
  const { response } = await fetchWithDynamicFirebaseAuth(
    `/api/persistence/verifications${query}`,
    {
      method: 'GET',
      signal: options.signal,
    },
  );
  return parseJsonOrThrow<PaginatedPersistenceResponse<SavedVerificationRecordSummary>>(response);
}
