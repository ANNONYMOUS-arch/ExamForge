import type {
  DocumentRecord,
  ExtractedPdfPage,
  QuestionSet,
  SummaryRecord,
  VerificationQuestionResult,
  VerificationResponse,
} from '../../src/types/domain';

export const MAX_PERSISTENCE_ID_LENGTH = 128;
export const SAFE_PERSISTENCE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
export const MAX_CHUNK_UTF8_BYTES = 120_000;
export const MAX_CHUNKS_PER_DOCUMENT = 100;
export const MAX_TOTAL_EXTRACTED_CHARS = 3_000_000;
export const MAX_SERIALIZED_DOC_BYTES = 850_000;
export const DEFAULT_PAGE_LIMIT = 25;
export const MAX_PAGE_LIMIT = 100;

const FORBIDDEN_BINARY_FIELDS = new Set([
  'bytes',
  'pdfBinary',
  'rawBytes',
  'arrayBuffer',
  'base64Data',
  'fileBuffer',
  'pdfBuffer',
  'blob',
  'rawPdf',
  'pdfBytes',
  'fileData',
]);

export interface CloudDocSnapshotLike {
  exists: boolean;
  id: string;
  data: () => Record<string, unknown> | undefined;
}

export interface CloudDocRefLike {
  id: string;
  path: string;
  get(): Promise<CloudDocSnapshotLike>;
  set(data: Record<string, unknown>, options?: { merge?: boolean }): Promise<unknown>;
  delete(): Promise<unknown>;
}

export interface CloudCollectionQueryOptions {
  orderByField: string;
  orderDirection: 'asc' | 'desc';
  limit: number;
  startAfterValue?: string;
  equals?: Array<{ field: string; value: unknown }>;
}

export type CloudBatchWriteOperation =
  | {
      type: 'set';
      path: string;
      data: Record<string, unknown>;
      merge?: boolean;
    }
  | {
      type: 'delete';
      path: string;
    };

export interface CloudPersistenceClientLike {
  doc(fullPath: string): CloudDocRefLike;
  listCollection(
    collectionPath: string,
    options: CloudCollectionQueryOptions,
  ): Promise<Array<{ id: string; data: Record<string, unknown> }>>;
  listSubcollection(
    collectionPath: string,
    orderByField?: string,
  ): Promise<Array<{ id: string; data: Record<string, unknown> }>>;
  batchWrite(operations: CloudBatchWriteOperation[]): Promise<void>;
  verifyConnection?: () => Promise<boolean>;
}

export type CloudPersistenceErrorCode =
  | 'VALIDATION_ERROR'
  | 'PERSISTENCE_LIMIT_EXCEEDED'
  | 'NOT_FOUND'
  | 'PERSISTENCE_ERROR';

export class CloudPersistenceError extends Error {
  constructor(
    message: string,
    public readonly httpStatus: number = 503,
    public readonly code: CloudPersistenceErrorCode = 'PERSISTENCE_ERROR',
    public readonly retryable: boolean = httpStatus >= 500,
  ) {
    super(message);
    this.name = 'CloudPersistenceError';
  }
}

export interface PaginatedPersistenceResult<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface PersistedChunkPageSegment {
  pageNumber: number;
  text: string;
  characterCount: number;
  wordCount: number;
  hasExtractableText: boolean;
  partIndex?: number;
  partCount?: number;
}

export interface PersistedDocumentTextChunk {
  id: string;
  ownerId: string;
  documentId: string;
  chunkIndex: number;
  startPage: number;
  endPage: number;
  utf8Bytes: number;
  pages: PersistedChunkPageSegment[];
  createdAt: string;
  updatedAt: string;
}

export interface PersistedDocumentRecord extends Omit<DocumentRecord, 'pages'> {
  ownerId: string;
  isDemonstrationData: false;
  persistenceStatus: 'firestore_saved';
  chunkCount: number;
  extractedTextLength: number;
  createdAt: string;
  updatedAt: string;
  _sortKey: string;
}

export interface PersistedQuestionSetRecord extends QuestionSet {
  ownerId: string;
  isDemonstrationData: false;
  persistenceStatus: 'firestore_saved';
  sourceDocumentAvailableInCloud?: boolean;
  createdAt: string;
  updatedAt: string;
  _sortKey: string;
}

export interface PersistedSummaryRecord extends SummaryRecord {
  ownerId: string;
  isDemonstrationData: false;
  persistenceStatus: 'firestore_saved';
  sourceDocumentAvailableInCloud?: boolean;
  createdAt: string;
  updatedAt: string;
  _sortKey: string;
}

export interface SavedVerificationRecord {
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
  _sortKey: string;
}

function sanitizePersistenceErrorMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  if (/AIza[0-9A-Za-z_-]{10,}|BEGIN PRIVATE KEY|ya29\.[0-9A-Za-z_-]+/i.test(raw)) {
    return fallback;
  }
  return fallback;
}

function getUtf8ByteLength(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (val !== undefined) {
        out[key] = stripUndefinedDeep(val);
      }
    }
    return out as T;
  }
  return value;
}

export function assertValidPersistenceId(id: string, label = 'record ID'): string {
  if (typeof id !== 'string') {
    throw new CloudPersistenceError(`Invalid ${label}.`, 400, 'VALIDATION_ERROR', false);
  }
  const trimmed = id.trim();
  if (!SAFE_PERSISTENCE_ID_PATTERN.test(trimmed)) {
    throw new CloudPersistenceError(
      `Invalid ${label}. IDs must be 1–128 alphanumeric, underscore, or hyphen characters.`,
      400,
      'VALIDATION_ERROR',
      false,
    );
  }
  return trimmed;
}

export function assertNoBinaryPayloads(value: unknown, path = 'payload'): void {
  if (!value || typeof value !== 'object') return;
  if (
    value instanceof Uint8Array ||
    Buffer.isBuffer(value) ||
    value instanceof ArrayBuffer ||
    ArrayBuffer.isView(value)
  ) {
    throw new CloudPersistenceError(
      `Binary payloads are not permitted in cloud text persistence (${path}).`,
      400,
      'VALIDATION_ERROR',
      false,
    );
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertNoBinaryPayloads(value[i], `${path}[${i}]`);
    }
    return;
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_BINARY_FIELDS.has(key)) {
      throw new CloudPersistenceError(
        `Raw PDF binary field "${key}" cannot be persisted in Firestore.`,
        400,
        'VALIDATION_ERROR',
        false,
      );
    }
    assertNoBinaryPayloads(nested, `${path}.${key}`);
  }
}

function assertSerializedDocSizeWithinLimit(
  docData: unknown,
  label: string,
  maxBytes = MAX_SERIALIZED_DOC_BYTES,
): void {
  const bytes = getUtf8ByteLength(docData);
  if (bytes > maxBytes) {
    throw new CloudPersistenceError(
      `${label} exceeds the ${Math.round(maxBytes / 1024)} KB Firestore record limit (${Math.round(bytes / 1024)} KB). Split or shorten the item before saving.`,
      413,
      'PERSISTENCE_LIMIT_EXCEEDED',
      false,
    );
  }
}

function normalizePaginationLimit(rawLimit?: number): number {
  if (rawLimit === undefined || !Number.isFinite(rawLimit)) {
    return DEFAULT_PAGE_LIMIT;
  }
  const floored = Math.floor(rawLimit);
  if (floored < 1) {
    throw new CloudPersistenceError(
      'Pagination limit must be a positive integer.',
      400,
      'VALIDATION_ERROR',
      false,
    );
  }
  return Math.min(floored, MAX_PAGE_LIMIT);
}

function splitSingleOversizedPage(
  page: ExtractedPdfPage,
  maxSegmentBytes: number,
): PersistedChunkPageSegment[] {
  const segments: string[] = [];
  let remaining = page.text;

  while (Buffer.byteLength(remaining, 'utf8') > maxSegmentBytes) {
    let sliceEnd = Math.min(remaining.length, Math.max(256, Math.floor(maxSegmentBytes * 0.75)));
    while (sliceEnd > 1 && Buffer.byteLength(remaining.slice(0, sliceEnd), 'utf8') > maxSegmentBytes) {
      sliceEnd = Math.floor(sliceEnd * 0.8);
    }
    while (
      sliceEnd < remaining.length &&
      Buffer.byteLength(remaining.slice(0, sliceEnd + 64), 'utf8') <= maxSegmentBytes
    ) {
      sliceEnd += 64;
    }

    // Prefer clean boundary (newline or space) inside the last 25% of the slice
    const minBoundary = Math.floor(sliceEnd * 0.75);
    const newlineIdx = remaining.lastIndexOf('\n', sliceEnd);
    const spaceIdx = remaining.lastIndexOf(' ', sliceEnd);
    let splitAt = sliceEnd;
    if (newlineIdx >= minBoundary) {
      splitAt = newlineIdx + 1;
    } else if (spaceIdx >= minBoundary) {
      splitAt = spaceIdx + 1;
    }

    segments.push(remaining.slice(0, splitAt));
    remaining = remaining.slice(splitAt);
  }

  if (remaining.length > 0 || segments.length === 0) {
    segments.push(remaining);
  }

  return segments.map((segmentText, index) => ({
    pageNumber: page.pageNumber,
    text: segmentText,
    characterCount: page.characterCount,
    wordCount: page.wordCount,
    hasExtractableText: page.hasExtractableText,
    partIndex: index,
    partCount: segments.length,
  }));
}

export function splitPagesIntoPersistenceChunks(
  pages: ExtractedPdfPage[],
  options: {
    ownerId: string;
    documentId: string;
    timestampIso: string;
    maxChunkUtf8Bytes?: number;
    maxChunksPerDocument?: number;
    maxTotalExtractedChars?: number;
  },
): PersistedDocumentTextChunk[] {
  const maxChunkBytes = options.maxChunkUtf8Bytes ?? MAX_CHUNK_UTF8_BYTES;
  const maxChunks = options.maxChunksPerDocument ?? MAX_CHUNKS_PER_DOCUMENT;
  const maxChars = options.maxTotalExtractedChars ?? MAX_TOTAL_EXTRACTED_CHARS;

  const totalChars = pages.reduce((sum, p) => sum + (typeof p.text === 'string' ? p.text.length : 0), 0);
  if (totalChars > maxChars) {
    throw new CloudPersistenceError(
      `Extracted PDF text (${totalChars.toLocaleString()} characters) exceeds the ${maxChars.toLocaleString()}-character cloud persistence limit.`,
      413,
      'PERSISTENCE_LIMIT_EXCEEDED',
      false,
    );
  }

  const normalizedSegments: PersistedChunkPageSegment[] = [];
  const sortedPages = [...pages].sort((a, b) => a.pageNumber - b.pageNumber);

  for (const page of sortedPages) {
    if (
      !Number.isInteger(page.pageNumber) ||
      page.pageNumber < 1 ||
      typeof page.text !== 'string'
    ) {
      throw new CloudPersistenceError(
        'Each extracted page must have a positive integer pageNumber and string text.',
        400,
        'VALIDATION_ERROR',
        false,
      );
    }

    const baseSegment: PersistedChunkPageSegment = {
      pageNumber: page.pageNumber,
      text: page.text,
      characterCount:
        typeof page.characterCount === 'number' && Number.isFinite(page.characterCount)
          ? page.characterCount
          : page.text.length,
      wordCount:
        typeof page.wordCount === 'number' && Number.isFinite(page.wordCount)
          ? page.wordCount
          : page.text.trim()
            ? page.text.trim().split(/\s+/).length
            : 0,
      hasExtractableText: Boolean(page.hasExtractableText),
    };

    if (getUtf8ByteLength(baseSegment) <= Math.floor(maxChunkBytes * 0.78)) {
      normalizedSegments.push(baseSegment);
    } else {
      const splitSegments = splitSingleOversizedPage(
        page,
        Math.floor(maxChunkBytes * 0.65),
      );
      normalizedSegments.push(...splitSegments);
    }
  }

  const chunks: PersistedDocumentTextChunk[] = [];
  let currentSegments: PersistedChunkPageSegment[] = [];

  const finalizeChunk = (segments: PersistedChunkPageSegment[]) => {
    const chunkIndex = chunks.length;
    if (chunkIndex >= maxChunks) {
      throw new CloudPersistenceError(
        `Document requires more than ${maxChunks} Firestore text chunks and exceeds the supported cloud persistence limit.`,
        413,
        'PERSISTENCE_LIMIT_EXCEEDED',
        false,
      );
    }
    const chunkId = `chunk_${String(chunkIndex).padStart(4, '0')}`;
    const docPayload: PersistedDocumentTextChunk = {
      id: chunkId,
      ownerId: options.ownerId,
      documentId: options.documentId,
      chunkIndex,
      startPage: segments[0].pageNumber,
      endPage: segments[segments.length - 1].pageNumber,
      utf8Bytes: 0,
      pages: segments,
      createdAt: options.timestampIso,
      updatedAt: options.timestampIso,
    };
    docPayload.utf8Bytes = getUtf8ByteLength(docPayload);
    if (docPayload.utf8Bytes > maxChunkBytes) {
      throw new CloudPersistenceError(
        `Text chunk #${chunkIndex + 1} exceeds the ${Math.round(maxChunkBytes / 1024)} KB chunk limit.`,
        413,
        'PERSISTENCE_LIMIT_EXCEEDED',
        false,
      );
    }
    chunks.push(docPayload);
  };

  for (const segment of normalizedSegments) {
    if (currentSegments.length === 0) {
      currentSegments.push(segment);
      continue;
    }

    const candidateSegments = [...currentSegments, segment];
    const candidateBytes = getUtf8ByteLength({
      id: 'chunk_0000',
      ownerId: options.ownerId,
      documentId: options.documentId,
      chunkIndex: chunks.length,
      startPage: candidateSegments[0].pageNumber,
      endPage: candidateSegments[candidateSegments.length - 1].pageNumber,
      utf8Bytes: maxChunkBytes,
      pages: candidateSegments,
      createdAt: options.timestampIso,
      updatedAt: options.timestampIso,
    });

    if (candidateBytes > maxChunkBytes) {
      finalizeChunk(currentSegments);
      currentSegments = [segment];
    } else {
      currentSegments = candidateSegments;
    }
  }

  if (currentSegments.length > 0) {
    finalizeChunk(currentSegments);
  }

  return chunks;
}

export function reassemblePagesFromChunks(
  chunks: PersistedDocumentTextChunk[],
): ExtractedPdfPage[] {
  const orderedChunks = [...chunks].sort((a, b) => a.chunkIndex - b.chunkIndex);
  const byPage = new Map<number, PersistedChunkPageSegment[]>();

  for (const chunk of orderedChunks) {
    for (const seg of chunk.pages) {
      const list = byPage.get(seg.pageNumber) ?? [];
      list.push(seg);
      byPage.set(seg.pageNumber, list);
    }
  }

  const pages: ExtractedPdfPage[] = [];
  for (const pageNumber of Array.from(byPage.keys()).sort((a, b) => a - b)) {
    const segments = byPage
      .get(pageNumber)!
      .sort((a, b) => (a.partIndex ?? 0) - (b.partIndex ?? 0));
    const fullText = segments.map((s) => s.text).join('');
    const first = segments[0];
    pages.push({
      pageNumber,
      text: fullText,
      characterCount: first?.characterCount ?? fullText.length,
      wordCount:
        first?.wordCount ??
        (fullText.trim() ? fullText.trim().split(/\s+/).length : 0),
      hasExtractableText: Boolean(first?.hasExtractableText || fullText.trim().length > 0),
    });
  }

  return pages;
}

export interface SaveDocumentInput {
  id: string;
  name: string;
  fileName: string;
  courseCode: string;
  courseName: string;
  department: string;
  pageCount: number;
  fileSizeBytes: number;
  uploadDate: string;
  status: DocumentRecord['status'];
  metadata?: DocumentRecord['metadata'];
  sectionPlan?: DocumentRecord['sectionPlan'];
  extractionError?: string;
  pages?: ExtractedPdfPage[];
}

export class FirestoreCloudPersistenceRepository {
  private readonly nowProvider: () => Date;
  private readonly rootCollection: 'users' | 'guestWorkspaces';
  private lastVerifiedAt = 0;
  private lastVerifyOk = false;

  constructor(
    private readonly client: CloudPersistenceClientLike,
    options: {
      nowProvider?: () => Date;
      rootCollection?: 'users' | 'guestWorkspaces';
    } = {},
  ) {
    this.nowProvider = options.nowProvider ?? (() => new Date());
    this.rootCollection = options.rootCollection ?? 'users';
  }

  markUnusable(): void {
    this.lastVerifiedAt = 0;
    this.lastVerifyOk = false;
  }

  async verifyUsable(): Promise<boolean> {
    const now = Date.now();
    if (this.lastVerifyOk && now - this.lastVerifiedAt < 30_000) {
      return true;
    }

    if (typeof this.client.verifyConnection === 'function') {
      try {
        const ok = await this.client.verifyConnection();
        this.lastVerifyOk = ok;
        this.lastVerifiedAt = ok ? now : 0;
        return ok;
      } catch {
        this.markUnusable();
        return false;
      }
    }

    try {
      await this.client.doc(`${this.rootCollection}/examforge-healthcheck`).get();
      this.lastVerifyOk = true;
      this.lastVerifiedAt = now;
      return true;
    } catch {
      this.markUnusable();
      return false;
    }
  }

  private userDocPath(uid: string, collection: string, docId: string): string {
    return `${this.rootCollection}/${uid}/${collection}/${docId}`;
  }

  private userCollectionPath(uid: string, collection: string): string {
    return `${this.rootCollection}/${uid}/${collection}`;
  }

  async countCollectionItems(
    uid: string,
    collection: 'documents' | 'questionSets' | 'summaries' | 'verificationResults',
    maxCount = 200,
  ): Promise<number> {
    const verifiedUid = assertValidPersistenceId(uid, 'user ID');
    try {
      const rows = await this.client.listCollection(this.userCollectionPath(verifiedUid, collection), {
        orderByField: '_sortKey',
        orderDirection: 'desc',
        limit: Math.max(1, Math.min(maxCount, 500)),
      });
      return rows.length;
    } catch (error) {
      this.wrapFirestoreError(error, `Failed to inspect ${collection} in cloud storage.`);
    }
  }

  async purgeGuestWorkspace(sessionId: string): Promise<{ deletedCount: number }> {
    if (this.rootCollection !== 'guestWorkspaces') {
      throw new CloudPersistenceError(
        'Workspace purge is strictly restricted to guest workspaces.',
        403,
        'VALIDATION_ERROR',
        false,
      );
    }
    const verifiedSessionId = assertValidPersistenceId(sessionId, 'guest session ID');

    try {
      const ops: CloudBatchWriteOperation[] = [];
      const docRows = await this.client.listCollection(
        this.userCollectionPath(verifiedSessionId, 'documents'),
        { orderByField: '_sortKey', orderDirection: 'asc', limit: 200 },
      );
      for (const docRow of docRows) {
        const docPath = this.userDocPath(verifiedSessionId, 'documents', docRow.id);
        const chunkRows = await this.client.listSubcollection(`${docPath}/textChunks`, 'chunkIndex');
        for (const chunk of chunkRows) {
          ops.push({ type: 'delete', path: `${docPath}/textChunks/${chunk.id}` });
        }
        ops.push({ type: 'delete', path: docPath });
      }

      for (const collection of ['questionSets', 'summaries', 'verificationResults'] as const) {
        const rows = await this.client.listCollection(
          this.userCollectionPath(verifiedSessionId, collection),
          { orderByField: '_sortKey', orderDirection: 'asc', limit: 200 },
        );
        for (const row of rows) {
          ops.push({ type: 'delete', path: this.userDocPath(verifiedSessionId, collection, row.id) });
        }
      }

      if (ops.length > 0) {
        await this.client.batchWrite(ops);
      }
      return { deletedCount: ops.length };
    } catch (error) {
      this.wrapFirestoreError(error, 'Failed to purge expired guest workspace.');
    }
  }

  private wrapFirestoreError(error: unknown, fallbackMessage: string): never {
    if (error instanceof CloudPersistenceError) {
      throw error;
    }
    this.markUnusable();
    throw new CloudPersistenceError(
      sanitizePersistenceErrorMessage(error, fallbackMessage),
      503,
      'PERSISTENCE_ERROR',
      true,
    );
  }

  async saveDocumentWithChunks(
    uid: string,
    input: SaveDocumentInput,
  ): Promise<{ document: PersistedDocumentRecord; chunkCount: number }> {
    const verifiedUid = assertValidPersistenceId(uid, 'user ID');
    const docId = assertValidPersistenceId(input?.id, 'document ID');
    assertNoBinaryPayloads(input, 'document');

    if (
      !input ||
      typeof input.name !== 'string' ||
      !input.name.trim() ||
      typeof input.fileName !== 'string' ||
      !input.fileName.trim() ||
      !Number.isFinite(input.fileSizeBytes) ||
      input.fileSizeBytes <= 0 ||
      !Number.isInteger(input.pageCount) ||
      input.pageCount < 1
    ) {
      throw new CloudPersistenceError(
        'Document metadata requires a valid id, name, fileName, fileSizeBytes, and pageCount.',
        400,
        'VALIDATION_ERROR',
        false,
      );
    }

    const nowIso = this.nowProvider().toISOString();
    const docPath = this.userDocPath(verifiedUid, 'documents', docId);
    const chunksPath = `${docPath}/textChunks`;

    const pagesInput = Array.isArray(input.pages) ? input.pages : undefined;
    const chunks =
      pagesInput && pagesInput.length > 0
        ? splitPagesIntoPersistenceChunks(pagesInput, {
            ownerId: verifiedUid,
            documentId: docId,
            timestampIso: nowIso,
          })
        : [];

    try {
      const existingSnap = await this.client.doc(docPath).get();
      const existingData = existingSnap.exists ? existingSnap.data() : undefined;
      const createdAt =
        existingData && typeof existingData.createdAt === 'string'
          ? existingData.createdAt
          : nowIso;
      const existingChunks = pagesInput
        ? await this.client.listSubcollection(chunksPath, 'chunkIndex')
        : [];

      const computedTextLength = pagesInput
        ? pagesInput.reduce((sum, p) => sum + p.text.length, 0)
        : input.metadata?.extractedTextLength ??
          (typeof existingData?.extractedTextLength === 'number'
            ? existingData.extractedTextLength
            : 0);

      const finalChunkCount = pagesInput
        ? chunks.length
        : typeof existingData?.chunkCount === 'number'
          ? existingData.chunkCount
          : 0;

      const docRecord: PersistedDocumentRecord = stripUndefinedDeep({
        id: docId,
        ownerId: verifiedUid,
        name: input.name.trim().slice(0, 300),
        fileName: input.fileName.trim().slice(0, 300),
        courseCode:
          typeof input.courseCode === 'string' && input.courseCode.trim()
            ? input.courseCode.trim().slice(0, 64)
            : 'COURSE',
        courseName:
          typeof input.courseName === 'string' && input.courseName.trim()
            ? input.courseName.trim().slice(0, 200)
            : 'Course Material',
        department:
          typeof input.department === 'string' && input.department.trim()
            ? input.department.trim().slice(0, 120)
            : 'General Studies',
        pageCount: input.pageCount,
        fileSizeBytes: Math.round(input.fileSizeBytes),
        uploadDate:
          typeof input.uploadDate === 'string' && input.uploadDate.trim()
            ? input.uploadDate.trim().slice(0, 32)
            : nowIso.slice(0, 10),
        status: input.status || 'ready',
        isDemonstrationData: false,
        persistenceStatus: 'firestore_saved',
        metadata: input.metadata,
        sectionPlan: input.sectionPlan,
        extractionError: input.extractionError,
        chunkCount: finalChunkCount,
        extractedTextLength: computedTextLength,
        createdAt,
        updatedAt: nowIso,
        _sortKey: `${createdAt}_${docId}`,
      });

      assertSerializedDocSizeWithinLimit(docRecord, 'Document metadata');

      const ops: CloudBatchWriteOperation[] = [];
      const newChunkIds = new Set(chunks.map((c) => c.id));

      if (pagesInput) {
        for (const existing of existingChunks) {
          if (!newChunkIds.has(existing.id)) {
            ops.push({ type: 'delete', path: `${chunksPath}/${existing.id}` });
          }
        }
        for (const chunk of chunks) {
          ops.push({
            type: 'set',
            path: `${chunksPath}/${chunk.id}`,
            data: stripUndefinedDeep(chunk) as unknown as Record<string, unknown>,
          });
        }
      }

      ops.push({
        type: 'set',
        path: docPath,
        data: docRecord as unknown as Record<string, unknown>,
      });

      try {
        await this.client.batchWrite(ops);
      } catch (writeErr) {
        // Best-effort cleanup of newly created chunks if this was a brand-new document save
        if (!existingSnap.exists && chunks.length > 0) {
          try {
            await this.client.batchWrite(
              chunks.map((chunk) => ({
                type: 'delete',
                path: `${chunksPath}/${chunk.id}`,
              })),
            );
          } catch {
            // Ignore secondary rollback error
          }
        }
        throw writeErr;
      }

      return { document: docRecord, chunkCount: finalChunkCount };
    } catch (error) {
      this.wrapFirestoreError(error, 'Failed to save document metadata and extracted text to cloud storage.');
    }
  }

  async listDocuments(
    uid: string,
    options: { limit?: number; cursor?: string } = {},
  ): Promise<PaginatedPersistenceResult<PersistedDocumentRecord>> {
    const verifiedUid = assertValidPersistenceId(uid, 'user ID');
    const limit = normalizePaginationLimit(options.limit);

    try {
      const rows = await this.client.listCollection(
        this.userCollectionPath(verifiedUid, 'documents'),
        {
          orderByField: '_sortKey',
          orderDirection: 'desc',
          limit: limit + 1,
          startAfterValue: options.cursor?.trim() || undefined,
        },
      );
      const hasMore = rows.length > limit;
      const sliced = hasMore ? rows.slice(0, limit) : rows;
      const items = sliced.map((r) => r.data as unknown as PersistedDocumentRecord);
      const last = items[items.length - 1];
      return {
        items,
        hasMore,
        nextCursor: hasMore && last ? last._sortKey : null,
      };
    } catch (error) {
      this.wrapFirestoreError(error, 'Failed to load saved documents from cloud storage.');
    }
  }

  async getDocument(uid: string, documentId: string): Promise<PersistedDocumentRecord | null> {
    const verifiedUid = assertValidPersistenceId(uid, 'user ID');
    const docId = assertValidPersistenceId(documentId, 'document ID');

    try {
      const snap = await this.client
        .doc(this.userDocPath(verifiedUid, 'documents', docId))
        .get();
      if (!snap.exists) return null;
      const data = snap.data() as unknown as PersistedDocumentRecord | undefined;
      if (!data || data.ownerId !== verifiedUid) return null;
      return data;
    } catch (error) {
      this.wrapFirestoreError(error, 'Failed to retrieve document record from cloud storage.');
    }
  }

  async getDocumentChunks(
    uid: string,
    documentId: string,
  ): Promise<{ document: PersistedDocumentRecord; pages: ExtractedPdfPage[]; chunkCount: number }> {
    const verifiedUid = assertValidPersistenceId(uid, 'user ID');
    const docId = assertValidPersistenceId(documentId, 'document ID');

    const doc = await this.getDocument(verifiedUid, docId);
    if (!doc) {
      throw new CloudPersistenceError('Document not found.', 404, 'NOT_FOUND', false);
    }

    try {
      const chunkRows = await this.client.listSubcollection(
        `${this.userDocPath(verifiedUid, 'documents', docId)}/textChunks`,
        'chunkIndex',
      );
      const chunks = chunkRows.map((row) => row.data as unknown as PersistedDocumentTextChunk);
      return {
        document: doc,
        pages: reassemblePagesFromChunks(chunks),
        chunkCount: chunks.length,
      };
    } catch (error) {
      this.wrapFirestoreError(error, 'Failed to load extracted text chunks from cloud storage.');
    }
  }

  async deleteDocument(uid: string, documentId: string): Promise<{ deleted: boolean }> {
    const verifiedUid = assertValidPersistenceId(uid, 'user ID');
    const docId = assertValidPersistenceId(documentId, 'document ID');
    const docPath = this.userDocPath(verifiedUid, 'documents', docId);
    const chunksPath = `${docPath}/textChunks`;

    try {
      const existing = await this.client.doc(docPath).get();
      if (!existing.exists) {
        return { deleted: false };
      }
      const chunkRows = await this.client.listSubcollection(chunksPath, 'chunkIndex');
      const ops: CloudBatchWriteOperation[] = [
        ...chunkRows.map((row) => ({
          type: 'delete' as const,
          path: `${chunksPath}/${row.id}`,
        })),
        { type: 'delete', path: docPath },
      ];
      await this.client.batchWrite(ops);
      return { deleted: true };
    } catch (error) {
      this.wrapFirestoreError(error, 'Failed to delete document from cloud storage.');
    }
  }

  async saveQuestionSet(
    uid: string,
    questionSet: QuestionSet,
    options: { maxSavedQuestionSets?: number } = {},
  ): Promise<PersistedQuestionSetRecord> {
    const verifiedUid = assertValidPersistenceId(uid, 'user ID');
    const setId = assertValidPersistenceId(questionSet?.id, 'question set ID');
    assertNoBinaryPayloads(questionSet, 'questionSet');

    if (
      !questionSet ||
      typeof questionSet.name !== 'string' ||
      !questionSet.name.trim() ||
      typeof questionSet.documentId !== 'string' ||
      !Array.isArray(questionSet.objectiveQuestions) ||
      !Array.isArray(questionSet.theoryQuestions)
    ) {
      throw new CloudPersistenceError(
        'Question set payload requires valid id, name, documentId, objectiveQuestions, and theoryQuestions.',
        400,
        'VALIDATION_ERROR',
        false,
      );
    }

    const nowIso = this.nowProvider().toISOString();
    const setPath = this.userDocPath(verifiedUid, 'questionSets', setId);

    try {
      const [existingSnap, sourceDocSnap] = await Promise.all([
        this.client.doc(setPath).get(),
        SAFE_PERSISTENCE_ID_PATTERN.test(questionSet.documentId)
          ? this.client.doc(this.userDocPath(verifiedUid, 'documents', questionSet.documentId)).get()
          : Promise.resolve(null),
      ]);
      if (!existingSnap.exists && options.maxSavedQuestionSets && options.maxSavedQuestionSets > 0) {
        const existingSets = await this.client.listCollection(
          this.userCollectionPath(verifiedUid, 'questionSets'),
          {
            orderByField: '_sortKey',
            orderDirection: 'desc',
            limit: options.maxSavedQuestionSets,
          },
        );
        if (existingSets.length >= options.maxSavedQuestionSets) {
          throw new CloudPersistenceError(
            `Saved question set limit reached (${options.maxSavedQuestionSets} saved sets). Delete an older set before saving another.`,
            429,
            'PERSISTENCE_LIMIT_EXCEEDED',
            false,
          );
        }
      }
      const existingData = existingSnap.exists ? existingSnap.data() : undefined;
      const createdAt =
        existingData && typeof existingData.createdAt === 'string'
          ? existingData.createdAt
          : nowIso;

      const record: PersistedQuestionSetRecord = stripUndefinedDeep({
        ...questionSet,
        id: setId,
        ownerId: verifiedUid,
        name: questionSet.name.trim().slice(0, 300),
        objCount: questionSet.objectiveQuestions.length,
        theoryCount: questionSet.theoryQuestions.length,
        isDemonstrationData: false,
        persistenceStatus: 'firestore_saved',
        sourceDocumentAvailableInCloud: Boolean(sourceDocSnap?.exists),
        createdAt,
        updatedAt: nowIso,
        _sortKey: `${createdAt}_${setId}`,
      });

      assertSerializedDocSizeWithinLimit(record, 'Question set');
      await this.client.doc(setPath).set(record as unknown as Record<string, unknown>);
      return record;
    } catch (error) {
      this.wrapFirestoreError(error, 'Failed to save question set to cloud storage.');
    }
  }

  async listQuestionSets(
    uid: string,
    options: { limit?: number; cursor?: string } = {},
  ): Promise<PaginatedPersistenceResult<PersistedQuestionSetRecord>> {
    const verifiedUid = assertValidPersistenceId(uid, 'user ID');
    const limit = normalizePaginationLimit(options.limit);

    try {
      const rows = await this.client.listCollection(
        this.userCollectionPath(verifiedUid, 'questionSets'),
        {
          orderByField: '_sortKey',
          orderDirection: 'desc',
          limit: limit + 1,
          startAfterValue: options.cursor?.trim() || undefined,
        },
      );
      const hasMore = rows.length > limit;
      const sliced = hasMore ? rows.slice(0, limit) : rows;
      const items = sliced.map((r) => r.data as unknown as PersistedQuestionSetRecord);
      const last = items[items.length - 1];
      return {
        items,
        hasMore,
        nextCursor: hasMore && last ? last._sortKey : null,
      };
    } catch (error) {
      this.wrapFirestoreError(error, 'Failed to load saved question sets from cloud storage.');
    }
  }

  async getQuestionSet(
    uid: string,
    questionSetId: string,
  ): Promise<PersistedQuestionSetRecord | null> {
    const verifiedUid = assertValidPersistenceId(uid, 'user ID');
    const setId = assertValidPersistenceId(questionSetId, 'question set ID');

    try {
      const snap = await this.client
        .doc(this.userDocPath(verifiedUid, 'questionSets', setId))
        .get();
      if (!snap.exists) return null;
      const data = snap.data() as unknown as PersistedQuestionSetRecord | undefined;
      if (!data || data.ownerId !== verifiedUid) return null;
      return data;
    } catch (error) {
      this.wrapFirestoreError(error, 'Failed to retrieve question set from cloud storage.');
    }
  }

  async deleteQuestionSet(uid: string, questionSetId: string): Promise<{ deleted: boolean }> {
    const verifiedUid = assertValidPersistenceId(uid, 'user ID');
    const setId = assertValidPersistenceId(questionSetId, 'question set ID');
    const setPath = this.userDocPath(verifiedUid, 'questionSets', setId);

    try {
      const existing = await this.client.doc(setPath).get();
      if (!existing.exists) {
        return { deleted: false };
      }
      await this.client.doc(setPath).delete();
      return { deleted: true };
    } catch (error) {
      this.wrapFirestoreError(error, 'Failed to delete question set from cloud storage.');
    }
  }

  async saveSummary(uid: string, summary: SummaryRecord): Promise<PersistedSummaryRecord> {
    const verifiedUid = assertValidPersistenceId(uid, 'user ID');
    const summaryId = assertValidPersistenceId(summary?.id, 'summary ID');
    assertNoBinaryPayloads(summary, 'summary');

    if (
      !summary ||
      typeof summary.title !== 'string' ||
      !summary.title.trim() ||
      typeof summary.documentId !== 'string' ||
      !Array.isArray(summary.sections) ||
      !summary.consolidation
    ) {
      throw new CloudPersistenceError(
        'Summary payload requires valid id, title, documentId, consolidation, and sections.',
        400,
        'VALIDATION_ERROR',
        false,
      );
    }

    const nowIso = this.nowProvider().toISOString();
    const summaryPath = this.userDocPath(verifiedUid, 'summaries', summaryId);

    try {
      const [existingSnap, sourceDocSnap] = await Promise.all([
        this.client.doc(summaryPath).get(),
        SAFE_PERSISTENCE_ID_PATTERN.test(summary.documentId)
          ? this.client.doc(this.userDocPath(verifiedUid, 'documents', summary.documentId)).get()
          : Promise.resolve(null),
      ]);
      const existingData = existingSnap.exists ? existingSnap.data() : undefined;
      const createdAt =
        existingData && typeof existingData.createdAt === 'string'
          ? existingData.createdAt
          : typeof summary.createdAt === 'string' && summary.createdAt.trim()
            ? summary.createdAt
            : nowIso;

      const record: PersistedSummaryRecord = stripUndefinedDeep({
        ...summary,
        id: summaryId,
        ownerId: verifiedUid,
        title: summary.title.trim().slice(0, 300),
        isDemonstrationData: false,
        persistenceStatus: 'firestore_saved',
        sourceDocumentAvailableInCloud: Boolean(sourceDocSnap?.exists),
        createdAt,
        updatedAt: nowIso,
        _sortKey: `${createdAt}_${summaryId}`,
      });

      assertSerializedDocSizeWithinLimit(record, 'Smart summary');
      await this.client.doc(summaryPath).set(record as unknown as Record<string, unknown>);
      return record;
    } catch (error) {
      this.wrapFirestoreError(error, 'Failed to save smart summary to cloud storage.');
    }
  }

  async listSummaries(
    uid: string,
    options: { limit?: number; cursor?: string } = {},
  ): Promise<PaginatedPersistenceResult<PersistedSummaryRecord>> {
    const verifiedUid = assertValidPersistenceId(uid, 'user ID');
    const limit = normalizePaginationLimit(options.limit);

    try {
      const rows = await this.client.listCollection(
        this.userCollectionPath(verifiedUid, 'summaries'),
        {
          orderByField: '_sortKey',
          orderDirection: 'desc',
          limit: limit + 1,
          startAfterValue: options.cursor?.trim() || undefined,
        },
      );
      const hasMore = rows.length > limit;
      const sliced = hasMore ? rows.slice(0, limit) : rows;
      const items = sliced.map((r) => r.data as unknown as PersistedSummaryRecord);
      const last = items[items.length - 1];
      return {
        items,
        hasMore,
        nextCursor: hasMore && last ? last._sortKey : null,
      };
    } catch (error) {
      this.wrapFirestoreError(error, 'Failed to load saved summaries from cloud storage.');
    }
  }

  async getSummary(uid: string, summaryId: string): Promise<PersistedSummaryRecord | null> {
    const verifiedUid = assertValidPersistenceId(uid, 'user ID');
    const id = assertValidPersistenceId(summaryId, 'summary ID');

    try {
      const snap = await this.client.doc(this.userDocPath(verifiedUid, 'summaries', id)).get();
      if (!snap.exists) return null;
      const data = snap.data() as unknown as PersistedSummaryRecord | undefined;
      if (!data || data.ownerId !== verifiedUid) return null;
      return data;
    } catch (error) {
      this.wrapFirestoreError(error, 'Failed to retrieve summary from cloud storage.');
    }
  }

  async deleteSummary(uid: string, summaryId: string): Promise<{ deleted: boolean }> {
    const verifiedUid = assertValidPersistenceId(uid, 'user ID');
    const id = assertValidPersistenceId(summaryId, 'summary ID');
    const summaryPath = this.userDocPath(verifiedUid, 'summaries', id);

    try {
      const existing = await this.client.doc(summaryPath).get();
      if (!existing.exists) {
        return { deleted: false };
      }
      await this.client.doc(summaryPath).delete();
      return { deleted: true };
    } catch (error) {
      this.wrapFirestoreError(error, 'Failed to delete summary from cloud storage.');
    }
  }

  async saveVerificationResult(
    uid: string,
    input: {
      id: string;
      questionSetId: string;
      documentId: string;
      documentTitle: string;
      mode: 'set' | 'single';
      targetQuestionId?: string;
      overallStatus: VerificationResponse['overallStatus'];
      failureReason?: string;
      results: VerificationQuestionResult[];
      metadata: VerificationResponse['metadata'];
      updatedQuestionSet?: QuestionSet;
    },
  ): Promise<{
    record: SavedVerificationRecord;
    questionSet?: PersistedQuestionSetRecord;
  }> {
    const verifiedUid = assertValidPersistenceId(uid, 'user ID');
    const verificationId = assertValidPersistenceId(input?.id, 'verification ID');
    const questionSetId = assertValidPersistenceId(input?.questionSetId, 'question set ID');
    assertNoBinaryPayloads(input, 'verificationResult');

    if (
      !input ||
      typeof input.documentId !== 'string' ||
      !Array.isArray(input.results) ||
      !input.metadata ||
      !['completed', 'partial_failure', 'failed'].includes(input.overallStatus)
    ) {
      throw new CloudPersistenceError(
        'Verification result payload requires valid id, questionSetId, documentId, overallStatus, results, and metadata.',
        400,
        'VALIDATION_ERROR',
        false,
      );
    }

    const nowIso = this.nowProvider().toISOString();
    const verificationPath = this.userDocPath(verifiedUid, 'verificationResults', verificationId);

    try {
      const existingSnap = await this.client.doc(verificationPath).get();
      const existingData = existingSnap.exists ? existingSnap.data() : undefined;
      const createdAt =
        existingData && typeof existingData.createdAt === 'string'
          ? existingData.createdAt
          : nowIso;

      const record: SavedVerificationRecord = stripUndefinedDeep({
        id: verificationId,
        ownerId: verifiedUid,
        questionSetId,
        documentId: input.documentId,
        documentTitle:
          typeof input.documentTitle === 'string' && input.documentTitle.trim()
            ? input.documentTitle.trim().slice(0, 300)
            : 'Course Document',
        mode: input.mode === 'single' ? 'single' : 'set',
        targetQuestionId: input.targetQuestionId,
        overallStatus: input.overallStatus,
        failureReason: input.failureReason,
        results: input.results,
        metadata: input.metadata,
        createdAt,
        updatedAt: nowIso,
        _sortKey: `${createdAt}_${verificationId}`,
      });

      assertSerializedDocSizeWithinLimit(record, 'Verification result');

      let savedSet: PersistedQuestionSetRecord | undefined;
      const ops: CloudBatchWriteOperation[] = [
        {
          type: 'set',
          path: verificationPath,
          data: record as unknown as Record<string, unknown>,
        },
      ];

      if (input.updatedQuestionSet) {
        const setPath = this.userDocPath(verifiedUid, 'questionSets', questionSetId);
        const existingSetSnap = await this.client.doc(setPath).get();
        const existingSetData = existingSetSnap.exists ? existingSetSnap.data() : undefined;
        const setCreatedAt =
          existingSetData && typeof existingSetData.createdAt === 'string'
            ? existingSetData.createdAt
            : nowIso;
        savedSet = stripUndefinedDeep({
          ...input.updatedQuestionSet,
          id: questionSetId,
          ownerId: verifiedUid,
          objCount: input.updatedQuestionSet.objectiveQuestions.length,
          theoryCount: input.updatedQuestionSet.theoryQuestions.length,
          isDemonstrationData: false,
          persistenceStatus: 'firestore_saved',
          createdAt: setCreatedAt,
          updatedAt: nowIso,
          _sortKey: `${setCreatedAt}_${questionSetId}`,
        });
        assertSerializedDocSizeWithinLimit(savedSet, 'Verified question set');
        ops.push({
          type: 'set',
          path: setPath,
          data: savedSet as unknown as Record<string, unknown>,
        });
      }

      await this.client.batchWrite(ops);
      return { record, questionSet: savedSet };
    } catch (error) {
      this.wrapFirestoreError(error, 'Failed to save verification results to cloud storage.');
    }
  }

  async listVerificationResults(
    uid: string,
    options: { questionSetId?: string; limit?: number; cursor?: string } = {},
  ): Promise<PaginatedPersistenceResult<SavedVerificationRecord>> {
    const verifiedUid = assertValidPersistenceId(uid, 'user ID');
    const limit = normalizePaginationLimit(options.limit);
    const equals: Array<{ field: string; value: unknown }> = [];
    if (options.questionSetId) {
      equals.push({
        field: 'questionSetId',
        value: assertValidPersistenceId(options.questionSetId, 'question set ID'),
      });
    }

    try {
      const rows = await this.client.listCollection(
        this.userCollectionPath(verifiedUid, 'verificationResults'),
        {
          orderByField: '_sortKey',
          orderDirection: 'desc',
          limit: limit + 1,
          startAfterValue: options.cursor?.trim() || undefined,
          equals: equals.length > 0 ? equals : undefined,
        },
      );
      const hasMore = rows.length > limit;
      const sliced = hasMore ? rows.slice(0, limit) : rows;
      const items = sliced.map((r) => r.data as unknown as SavedVerificationRecord);
      const last = items[items.length - 1];
      return {
        items,
        hasMore,
        nextCursor: hasMore && last ? last._sortKey : null,
      };
    } catch (error) {
      this.wrapFirestoreError(error, 'Failed to load verification results from cloud storage.');
    }
  }

  async getVerificationResult(
    uid: string,
    verificationId: string,
  ): Promise<SavedVerificationRecord | null> {
    const verifiedUid = assertValidPersistenceId(uid, 'user ID');
    const id = assertValidPersistenceId(verificationId, 'verification ID');

    try {
      const snap = await this.client
        .doc(this.userDocPath(verifiedUid, 'verificationResults', id))
        .get();
      if (!snap.exists) return null;
      const data = snap.data() as unknown as SavedVerificationRecord | undefined;
      if (!data || data.ownerId !== verifiedUid) return null;
      return data;
    } catch (error) {
      this.wrapFirestoreError(error, 'Failed to retrieve verification result from cloud storage.');
    }
  }

  async deleteVerificationResult(
    uid: string,
    verificationId: string,
  ): Promise<{ deleted: boolean }> {
    const verifiedUid = assertValidPersistenceId(uid, 'user ID');
    const id = assertValidPersistenceId(verificationId, 'verification ID');
    const path = this.userDocPath(verifiedUid, 'verificationResults', id);

    try {
      const existing = await this.client.doc(path).get();
      if (!existing.exists) {
        return { deleted: false };
      }
      await this.client.doc(path).delete();
      return { deleted: true };
    } catch (error) {
      this.wrapFirestoreError(error, 'Failed to delete verification result from cloud storage.');
    }
  }
}
