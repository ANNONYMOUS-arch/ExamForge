import { DEFAULT_MAX_PDF_BYTES } from '../pdf/pdfValidation';
import {
  PersistenceError,
  type PersistedDocumentRecord,
  type PersistedSummaryRecord,
  type PersistedUsageRecord,
} from './persistenceTypes';

export interface FirestoreCollectionQueryFilter {
  field: string;
  op: '==';
  value: string;
}

export interface FirestoreDocHandle<T = Record<string, unknown>> {
  id: string;
  get(): Promise<{ exists: boolean; id: string; data(): T | undefined }>;
  set(data: T): Promise<void>;
  delete(): Promise<void>;
}

export interface FirestoreClientLike {
  doc<T = Record<string, unknown>>(collectionPath: string, docId: string): FirestoreDocHandle<T>;
  queryCollection<T = Record<string, unknown>>(
    collectionPath: string,
    filters: FirestoreCollectionQueryFilter[],
  ): Promise<Array<{ id: string; data: T }>>;
}

export interface FirebaseStorageUploadParams {
  storagePath: string;
  bytes: Uint8Array;
  contentType: string;
  metadata?: Record<string, string>;
}

export interface FirebaseStorageClientLike {
  putBytes(params: FirebaseStorageUploadParams): Promise<{ storagePath: string; sizeBytes: number }>;
  getDownloadUrl(storagePath: string): Promise<string>;
  deleteObject(storagePath: string): Promise<void>;
}

export interface DocumentPersistenceRepository {
  saveUploadedDocumentMetadata(
    currentUserId: string,
    record: PersistedDocumentRecord,
    maxFileSizeBytes?: number,
  ): Promise<PersistedDocumentRecord>;
  listOwnedDocuments(currentUserId: string): Promise<PersistedDocumentRecord[]>;
  deleteOwnedDocument(currentUserId: string, documentId: string): Promise<void>;
}

export interface SummaryPersistenceRepository {
  saveSummaryRecord(
    currentUserId: string,
    record: PersistedSummaryRecord,
  ): Promise<PersistedSummaryRecord>;
  listOwnedSummaries(currentUserId: string): Promise<PersistedSummaryRecord[]>;
  getOwnedSummary(currentUserId: string, summaryId: string): Promise<PersistedSummaryRecord | null>;
  deleteOwnedSummary(currentUserId: string, summaryId: string): Promise<void>;
}

export interface UsageReadRepository {
  getMonthlyUsageRecord(
    currentUserId: string,
    monthKey: string,
  ): Promise<PersistedUsageRecord | null>;
}

export interface PdfBinaryStorageRepository {
  uploadPdfToStorage(params: {
    currentUserId: string;
    ownerUserId: string;
    documentId: string;
    fileName: string;
    contentType: string;
    bytes: Uint8Array;
    maxFileSizeBytes?: number;
  }): Promise<{ storagePath: string; sizeBytes: number }>;
  getOwnedPdfDownloadUrl(currentUserId: string, storagePath: string): Promise<string>;
  deleteOwnedPdf(currentUserId: string, storagePath: string): Promise<void>;
}

const DISALLOWED_BINARY_KEYS = new Set([
  'bytes',
  'pdfBinary',
  'rawBytes',
  'arrayBuffer',
  'base64Data',
  'fileBuffer',
]);

function assertAuthenticatedUser(currentUserId: string): string {
  const trimmed = currentUserId.trim();
  if (!trimmed) {
    throw new PersistenceError(
      'UNAUTHENTICATED',
      'Sign in with a verified student account before persisting cloud data.',
    );
  }
  return trimmed;
}

function assertOwnership(currentUserId: string, ownerUserId: string, resourceName: string): void {
  if (ownerUserId.trim() !== currentUserId) {
    throw new PersistenceError(
      'PERMISSION_DENIED',
      `Permission denied: ${resourceName} belongs to a different user.`,
    );
  }
}

export function sanitizePdfStorageFileName(fileName: string): string {
  const base = fileName.trim().replace(/^.*[\\/]/, '');
  const sanitized = base.replace(/[^A-Za-z0-9._-]/g, '_');
  if (!sanitized || !sanitized.toLowerCase().endsWith('.pdf')) {
    return `${sanitized || 'document'}.pdf`;
  }
  return sanitized;
}

export function buildUserPdfStoragePath(
  ownerUserId: string,
  documentId: string,
  fileName: string,
): string {
  const safeDocId = documentId.trim().replace(/[^A-Za-z0-9_-]/g, '_');
  if (!safeDocId) {
    throw new PersistenceError('VALIDATION_ERROR', 'Document ID is required for Storage path.');
  }
  return `users/${ownerUserId}/pdfs/${safeDocId}/${sanitizePdfStorageFileName(fileName)}`;
}

function validateDocumentMetadataRecord(
  currentUserId: string,
  record: PersistedDocumentRecord,
  maxFileSizeBytes: number,
): void {
  assertOwnership(currentUserId, record.ownerUserId, 'document metadata');

  for (const key of Object.keys(record as unknown as Record<string, unknown>)) {
    if (DISALLOWED_BINARY_KEYS.has(key)) {
      throw new PersistenceError(
        'VALIDATION_ERROR',
        `Firestore document metadata must not store raw binary payload field "${key}". Store PDFs in Firebase Storage instead.`,
      );
    }
  }

  if (!record.id.trim() || !record.documentName.trim() || !record.fileName.trim()) {
    throw new PersistenceError(
      'VALIDATION_ERROR',
      'Document metadata requires id, documentName, and fileName.',
    );
  }
  if (record.fileType !== 'application/pdf') {
    throw new PersistenceError('VALIDATION_ERROR', 'Only application/pdf documents are allowed.');
  }
  if (!Number.isFinite(record.fileSizeBytes) || record.fileSizeBytes <= 0) {
    throw new PersistenceError('VALIDATION_ERROR', 'Document fileSizeBytes must be greater than 0.');
  }
  if (record.fileSizeBytes > maxFileSizeBytes) {
    throw new PersistenceError(
      'VALIDATION_ERROR',
      `Document exceeds max allowed file size (${maxFileSizeBytes} bytes).`,
    );
  }
  if (!record.storagePath.startsWith(`users/${currentUserId}/pdfs/${record.id}/`)) {
    throw new PersistenceError(
      'VALIDATION_ERROR',
      'Document storagePath must be scoped under users/{ownerUserId}/pdfs/{documentId}/.',
    );
  }
}

function validateSummaryPersistenceRecord(
  currentUserId: string,
  record: PersistedSummaryRecord,
): void {
  assertOwnership(currentUserId, record.ownerUserId, 'summary record');

  if (!record.id.trim() || !record.sourceDocumentId.trim() || !record.summaryTitle.trim()) {
    throw new PersistenceError(
      'VALIDATION_ERROR',
      'Summary persistence requires id, sourceDocumentId, and summaryTitle.',
    );
  }
  if (
    !record.summaryContent ||
    !record.summaryContent.consolidation?.overview?.trim() ||
    !Array.isArray(record.summaryContent.sections) ||
    record.summaryContent.sections.length === 0
  ) {
    throw new PersistenceError(
      'VALIDATION_ERROR',
      'Cannot persist an empty summary without overview and section outputs.',
    );
  }
}

/**
 * In-memory session persistence fallback used while Firebase is disconnected.
 */
export class SessionPersistenceAdapter
  implements DocumentPersistenceRepository, SummaryPersistenceRepository, UsageReadRepository
{
  private readonly documents = new Map<string, PersistedDocumentRecord>();
  private readonly summaries = new Map<string, PersistedSummaryRecord>();
  private readonly usage = new Map<string, PersistedUsageRecord>();

  async saveUploadedDocumentMetadata(
    currentUserId: string,
    record: PersistedDocumentRecord,
    maxFileSizeBytes: number = DEFAULT_MAX_PDF_BYTES,
  ): Promise<PersistedDocumentRecord> {
    const uid = assertAuthenticatedUser(currentUserId);
    validateDocumentMetadataRecord(uid, record, maxFileSizeBytes);
    this.documents.set(record.id, { ...record });
    return { ...record };
  }

  async listOwnedDocuments(currentUserId: string): Promise<PersistedDocumentRecord[]> {
    const uid = assertAuthenticatedUser(currentUserId);
    return Array.from(this.documents.values()).filter((doc) => doc.ownerUserId === uid);
  }

  async deleteOwnedDocument(currentUserId: string, documentId: string): Promise<void> {
    const uid = assertAuthenticatedUser(currentUserId);
    const existing = this.documents.get(documentId);
    if (!existing) return;
    assertOwnership(uid, existing.ownerUserId, 'document metadata');
    this.documents.delete(documentId);
  }

  async saveSummaryRecord(
    currentUserId: string,
    record: PersistedSummaryRecord,
  ): Promise<PersistedSummaryRecord> {
    const uid = assertAuthenticatedUser(currentUserId);
    validateSummaryPersistenceRecord(uid, record);
    const saved: PersistedSummaryRecord = { ...record, persistenceStatus: 'session_only' };
    this.summaries.set(record.id, saved);
    return saved;
  }

  async listOwnedSummaries(currentUserId: string): Promise<PersistedSummaryRecord[]> {
    const uid = assertAuthenticatedUser(currentUserId);
    return Array.from(this.summaries.values()).filter((s) => s.ownerUserId === uid);
  }

  async getOwnedSummary(
    currentUserId: string,
    summaryId: string,
  ): Promise<PersistedSummaryRecord | null> {
    const uid = assertAuthenticatedUser(currentUserId);
    const item = this.summaries.get(summaryId);
    if (!item) return null;
    assertOwnership(uid, item.ownerUserId, 'summary record');
    return item;
  }

  async deleteOwnedSummary(currentUserId: string, summaryId: string): Promise<void> {
    const uid = assertAuthenticatedUser(currentUserId);
    const item = this.summaries.get(summaryId);
    if (!item) return;
    assertOwnership(uid, item.ownerUserId, 'summary record');
    this.summaries.delete(summaryId);
  }

  async getMonthlyUsageRecord(
    currentUserId: string,
    monthKey: string,
  ): Promise<PersistedUsageRecord | null> {
    const uid = assertAuthenticatedUser(currentUserId);
    return this.usage.get(`${uid}_${monthKey}`) ?? null;
  }
}

/**
 * Modular Firestore adapter prepared for live Firebase integration.
 * Accepts an injected Firestore client without hardcoding credentials or importing live SDK side effects.
 */
export class FirestorePersistenceAdapter
  implements DocumentPersistenceRepository, SummaryPersistenceRepository, UsageReadRepository
{
  constructor(private readonly client: FirestoreClientLike) {}

  async saveUploadedDocumentMetadata(
    currentUserId: string,
    record: PersistedDocumentRecord,
    maxFileSizeBytes: number = DEFAULT_MAX_PDF_BYTES,
  ): Promise<PersistedDocumentRecord> {
    const uid = assertAuthenticatedUser(currentUserId);
    validateDocumentMetadataRecord(uid, record, maxFileSizeBytes);

    try {
      const ref = this.client.doc<PersistedDocumentRecord>('documents', record.id);
      await ref.set({ ...record });
      return { ...record };
    } catch (error) {
      if (error instanceof PersistenceError) throw error;
      throw new PersistenceError(
        'STORAGE_ERROR',
        error instanceof Error
          ? `Failed to save document metadata to Firestore: ${error.message}`
          : 'Failed to save document metadata to Firestore.',
      );
    }
  }

  async listOwnedDocuments(currentUserId: string): Promise<PersistedDocumentRecord[]> {
    const uid = assertAuthenticatedUser(currentUserId);
    try {
      const rows = await this.client.queryCollection<PersistedDocumentRecord>('documents', [
        { field: 'ownerUserId', op: '==', value: uid },
      ]);
      return rows
        .map((r) => r.data)
        .filter((doc) => doc.ownerUserId === uid);
    } catch (error) {
      if (error instanceof PersistenceError) throw error;
      throw new PersistenceError(
        'STORAGE_ERROR',
        error instanceof Error
          ? `Failed to list documents from Firestore: ${error.message}`
          : 'Failed to list documents from Firestore.',
      );
    }
  }

  async deleteOwnedDocument(currentUserId: string, documentId: string): Promise<void> {
    const uid = assertAuthenticatedUser(currentUserId);
    try {
      const ref = this.client.doc<PersistedDocumentRecord>('documents', documentId);
      const snap = await ref.get();
      if (!snap.exists || !snap.data()) return;
      assertOwnership(uid, snap.data()!.ownerUserId, 'document metadata');
      await ref.delete();
    } catch (error) {
      if (error instanceof PersistenceError) throw error;
      throw new PersistenceError(
        'STORAGE_ERROR',
        error instanceof Error
          ? `Failed to delete document metadata from Firestore: ${error.message}`
          : 'Failed to delete document metadata from Firestore.',
      );
    }
  }

  async saveSummaryRecord(
    currentUserId: string,
    record: PersistedSummaryRecord,
  ): Promise<PersistedSummaryRecord> {
    const uid = assertAuthenticatedUser(currentUserId);
    validateSummaryPersistenceRecord(uid, record);
    const persisted: PersistedSummaryRecord = {
      ...record,
      persistenceStatus: 'firestore_saved',
    };

    try {
      const ref = this.client.doc<PersistedSummaryRecord>('summaries', record.id);
      await ref.set(persisted);
      return persisted;
    } catch (error) {
      if (error instanceof PersistenceError) throw error;
      throw new PersistenceError(
        'STORAGE_ERROR',
        error instanceof Error
          ? `Failed to persist summary to Firestore: ${error.message}`
          : 'Failed to persist summary to Firestore.',
      );
    }
  }

  async listOwnedSummaries(currentUserId: string): Promise<PersistedSummaryRecord[]> {
    const uid = assertAuthenticatedUser(currentUserId);
    try {
      const rows = await this.client.queryCollection<PersistedSummaryRecord>('summaries', [
        { field: 'ownerUserId', op: '==', value: uid },
      ]);
      return rows
        .map((r) => r.data)
        .filter((summary) => summary.ownerUserId === uid);
    } catch (error) {
      if (error instanceof PersistenceError) throw error;
      throw new PersistenceError(
        'STORAGE_ERROR',
        error instanceof Error
          ? `Failed to load summaries from Firestore: ${error.message}`
          : 'Failed to load summaries from Firestore.',
      );
    }
  }

  async getOwnedSummary(
    currentUserId: string,
    summaryId: string,
  ): Promise<PersistedSummaryRecord | null> {
    const uid = assertAuthenticatedUser(currentUserId);
    try {
      const ref = this.client.doc<PersistedSummaryRecord>('summaries', summaryId);
      const snap = await ref.get();
      if (!snap.exists || !snap.data()) return null;
      const data = snap.data()!;
      assertOwnership(uid, data.ownerUserId, 'summary record');
      return data;
    } catch (error) {
      if (error instanceof PersistenceError) throw error;
      throw new PersistenceError(
        'STORAGE_ERROR',
        error instanceof Error
          ? `Failed to fetch summary from Firestore: ${error.message}`
          : 'Failed to fetch summary from Firestore.',
      );
    }
  }

  async deleteOwnedSummary(currentUserId: string, summaryId: string): Promise<void> {
    const uid = assertAuthenticatedUser(currentUserId);
    try {
      const ref = this.client.doc<PersistedSummaryRecord>('summaries', summaryId);
      const snap = await ref.get();
      if (!snap.exists || !snap.data()) return;
      assertOwnership(uid, snap.data()!.ownerUserId, 'summary record');
      await ref.delete();
    } catch (error) {
      if (error instanceof PersistenceError) throw error;
      throw new PersistenceError(
        'STORAGE_ERROR',
        error instanceof Error
          ? `Failed to delete summary from Firestore: ${error.message}`
          : 'Failed to delete summary from Firestore.',
      );
    }
  }

  async getMonthlyUsageRecord(
    currentUserId: string,
    monthKey: string,
  ): Promise<PersistedUsageRecord | null> {
    const uid = assertAuthenticatedUser(currentUserId);
    const safeUser = uid.replace(/[^A-Za-z0-9:_-]/g, '_');
    const docId = `${safeUser}_${monthKey}`;

    try {
      const ref = this.client.doc<PersistedUsageRecord>('usageRecords', docId);
      const snap = await ref.get();
      if (!snap.exists || !snap.data()) return null;
      const data = snap.data()!;
      assertOwnership(uid, data.ownerUserId, 'usage record');
      return data;
    } catch (error) {
      if (error instanceof PersistenceError) throw error;
      throw new PersistenceError(
        'STORAGE_ERROR',
        error instanceof Error
          ? `Failed to fetch usage record from Firestore: ${error.message}`
          : 'Failed to fetch usage record from Firestore.',
      );
    }
  }
}

/**
 * Modular Firebase Storage adapter for user-scoped PDF binaries.
 */
export class FirebaseStorageAdapter implements PdfBinaryStorageRepository {
  constructor(private readonly storage: FirebaseStorageClientLike) {}

  async uploadPdfToStorage(params: {
    currentUserId: string;
    ownerUserId: string;
    documentId: string;
    fileName: string;
    contentType: string;
    bytes: Uint8Array;
    maxFileSizeBytes?: number;
  }): Promise<{ storagePath: string; sizeBytes: number }> {
    const uid = assertAuthenticatedUser(params.currentUserId);
    assertOwnership(uid, params.ownerUserId, 'PDF storage folder');

    const maxBytes = params.maxFileSizeBytes ?? DEFAULT_MAX_PDF_BYTES;
    if (params.contentType !== 'application/pdf') {
      throw new PersistenceError('VALIDATION_ERROR', 'Only application/pdf uploads are permitted.');
    }
    if (!params.bytes || params.bytes.byteLength <= 0) {
      throw new PersistenceError('VALIDATION_ERROR', 'Uploaded PDF binary cannot be empty.');
    }
    if (params.bytes.byteLength > maxBytes) {
      throw new PersistenceError(
        'VALIDATION_ERROR',
        `Uploaded PDF exceeds max limit of ${maxBytes} bytes.`,
      );
    }

    const storagePath = buildUserPdfStoragePath(uid, params.documentId, params.fileName);

    try {
      return await this.storage.putBytes({
        storagePath,
        bytes: params.bytes,
        contentType: 'application/pdf',
        metadata: {
          ownerUserId: uid,
          documentId: params.documentId,
        },
      });
    } catch (error) {
      if (error instanceof PersistenceError) throw error;
      throw new PersistenceError(
        'STORAGE_ERROR',
        error instanceof Error
          ? `Failed to upload PDF to Firebase Storage: ${error.message}`
          : 'Failed to upload PDF to Firebase Storage.',
      );
    }
  }

  async getOwnedPdfDownloadUrl(currentUserId: string, storagePath: string): Promise<string> {
    const uid = assertAuthenticatedUser(currentUserId);
    if (!storagePath.startsWith(`users/${uid}/pdfs/`)) {
      throw new PersistenceError(
        'PERMISSION_DENIED',
        'Permission denied: cannot access PDF binary outside your user scope.',
      );
    }
    try {
      return await this.storage.getDownloadUrl(storagePath);
    } catch (error) {
      if (error instanceof PersistenceError) throw error;
      throw new PersistenceError(
        'STORAGE_ERROR',
        error instanceof Error
          ? `Failed to get PDF download URL: ${error.message}`
          : 'Failed to get PDF download URL.',
      );
    }
  }

  async deleteOwnedPdf(currentUserId: string, storagePath: string): Promise<void> {
    const uid = assertAuthenticatedUser(currentUserId);
    if (!storagePath.startsWith(`users/${uid}/pdfs/`)) {
      throw new PersistenceError(
        'PERMISSION_DENIED',
        'Permission denied: cannot delete PDF binary outside your user scope.',
      );
    }
    try {
      await this.storage.deleteObject(storagePath);
    } catch (error) {
      if (error instanceof PersistenceError) throw error;
      throw new PersistenceError(
        'STORAGE_ERROR',
        error instanceof Error
          ? `Failed to delete PDF from Storage: ${error.message}`
          : 'Failed to delete PDF from Storage.',
      );
    }
  }
}
