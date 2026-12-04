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

export type PersistenceScope = 'user' | 'guest';

function getPersistenceBasePath(scope: PersistenceScope = 'user'): string {
  return scope === 'guest' ? '/api/guest/persistence' : '/api/persistence';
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
  scope?: PersistenceScope;
} = {}): Promise<PaginatedPersistenceResponse<DocumentRecord>> {
  const query = buildQueryString({
    limit: options.limit,
    cursor: options.cursor ?? undefined,
  });
  const basePath = getPersistenceBasePath(options.scope);
  const { response } = await fetchWithDynamicFirebaseAuth(`${basePath}/documents${query}`, {
    method: 'GET',
    signal: options.signal,
  });
  return parseJsonOrThrow<PaginatedPersistenceResponse<DocumentRecord>>(response);
}

export async function saveCloudDocument(
  document: DocumentRecord,
  options: { signal?: AbortSignal; scope?: PersistenceScope } = {},
): Promise<{ document: DocumentRecord; chunkCount: number }> {
  const basePath = getPersistenceBasePath(options.scope);
  const { response } = await fetchWithDynamicFirebaseAuth(`${basePath}/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(document),
    signal: options.signal,
  });
  return parseJsonOrThrow<{ document: DocumentRecord; chunkCount: number }>(response);
}

export async function getCloudDocumentChunks(
  documentId: string,
  options: { signal?: AbortSignal; scope?: PersistenceScope } = {},
): Promise<{ document: DocumentRecord; pages: ExtractedPdfPage[]; chunkCount: number }> {
  const basePath = getPersistenceBasePath(options.scope);
  const { response } = await fetchWithDynamicFirebaseAuth(
    `${basePath}/documents/${encodeURIComponent(documentId)}/chunks`,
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
  options: { signal?: AbortSignal; scope?: PersistenceScope } = {},
): Promise<{ deleted: boolean }> {
  const basePath = getPersistenceBasePath(options.scope);
  const { response } = await fetchWithDynamicFirebaseAuth(
    `${basePath}/documents/${encodeURIComponent(documentId)}`,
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
  scope?: PersistenceScope;
} = {}): Promise<PaginatedPersistenceResponse<QuestionSet>> {
  const query = buildQueryString({
    limit: options.limit,
    cursor: options.cursor ?? undefined,
  });
  const basePath = getPersistenceBasePath(options.scope);
  const { response } = await fetchWithDynamicFirebaseAuth(
    `${basePath}/question-sets${query}`,
    {
      method: 'GET',
      signal: options.signal,
    },
  );
  return parseJsonOrThrow<PaginatedPersistenceResponse<QuestionSet>>(response);
}

export async function saveCloudQuestionSet(
  questionSet: QuestionSet,
  options: { signal?: AbortSignal; scope?: PersistenceScope } = {},
): Promise<{ questionSet: QuestionSet }> {
  const basePath = getPersistenceBasePath(options.scope);
  const { response } = await fetchWithDynamicFirebaseAuth(`${basePath}/question-sets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(questionSet),
    signal: options.signal,
  });
  return parseJsonOrThrow<{ questionSet: QuestionSet }>(response);
}

export async function deleteCloudQuestionSet(
  questionSetId: string,
  options: { signal?: AbortSignal; scope?: PersistenceScope } = {},
): Promise<{ deleted: boolean }> {
  const basePath = getPersistenceBasePath(options.scope);
  const { response } = await fetchWithDynamicFirebaseAuth(
    `${basePath}/question-sets/${encodeURIComponent(questionSetId)}`,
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
  scope?: PersistenceScope;
} = {}): Promise<PaginatedPersistenceResponse<SummaryRecord>> {
  const query = buildQueryString({
    limit: options.limit,
    cursor: options.cursor ?? undefined,
  });
  const basePath = getPersistenceBasePath(options.scope);
  const { response } = await fetchWithDynamicFirebaseAuth(`${basePath}/summaries${query}`, {
    method: 'GET',
    signal: options.signal,
  });
  return parseJsonOrThrow<PaginatedPersistenceResponse<SummaryRecord>>(response);
}

export async function saveCloudSummary(
  summary: SummaryRecord,
  options: { signal?: AbortSignal; scope?: PersistenceScope } = {},
): Promise<{ summary: SummaryRecord }> {
  const basePath = getPersistenceBasePath(options.scope);
  const { response } = await fetchWithDynamicFirebaseAuth(`${basePath}/summaries`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(summary),
    signal: options.signal,
  });
  return parseJsonOrThrow<{ summary: SummaryRecord }>(response);
}

export async function deleteCloudSummary(
  summaryId: string,
  options: { signal?: AbortSignal; scope?: PersistenceScope } = {},
): Promise<{ deleted: boolean }> {
  const basePath = getPersistenceBasePath(options.scope);
  const { response } = await fetchWithDynamicFirebaseAuth(
    `${basePath}/summaries/${encodeURIComponent(summaryId)}`,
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
  options: { signal?: AbortSignal; scope?: PersistenceScope } = {},
): Promise<{ record: SavedVerificationRecordSummary; questionSet?: QuestionSet }> {
  const basePath = getPersistenceBasePath(options.scope);
  const { response } = await fetchWithDynamicFirebaseAuth(`${basePath}/verifications`, {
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
  scope?: PersistenceScope;
} = {}): Promise<PaginatedPersistenceResponse<SavedVerificationRecordSummary>> {
  const query = buildQueryString({
    questionSetId: options.questionSetId,
    limit: options.limit,
    cursor: options.cursor ?? undefined,
  });
  const basePath = getPersistenceBasePath(options.scope);
  const { response } = await fetchWithDynamicFirebaseAuth(
    `${basePath}/verifications${query}`,
    {
      method: 'GET',
      signal: options.signal,
    },
  );
  return parseJsonOrThrow<PaginatedPersistenceResponse<SavedVerificationRecordSummary>>(response);
}

