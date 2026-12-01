import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FirebaseStorageAdapter,
  FirestorePersistenceAdapter,
  SessionPersistenceAdapter,
  type FirebaseStorageClientLike,
  type FirestoreClientLike,
  type FirestoreCollectionQueryFilter,
} from './persistenceAdapter';
import {
  PersistenceError,
  type PersistedDocumentRecord,
  type PersistedSummaryRecord,
} from './persistenceTypes';

function makeDocumentRecord(ownerUserId = 'user-a', id = 'doc-1'): PersistedDocumentRecord {
  return {
    id,
    ownerUserId,
    documentName: 'BIO 201 Lecture Notes',
    fileName: 'BIO201.pdf',
    fileType: 'application/pdf',
    fileSizeBytes: 2048,
    storagePath: `users/${ownerUserId}/pdfs/${id}/BIO201.pdf`,
    uploadTimestamp: '2026-11-29T00:00:00.000Z',
    pageCount: 5,
    extractedTextLength: 4200,
    extractionStatus: 'completed',
    courseCode: 'BIO 201',
    courseName: 'Cell Biology',
    department: 'Biological Sciences',
  };
}

function makeSummaryRecord(ownerUserId = 'user-a', id = 'sum-1'): PersistedSummaryRecord {
  return {
    id,
    ownerUserId,
    sourceDocumentId: 'doc-1',
    sourceDocumentName: 'BIO 201 Lecture Notes',
    courseCode: 'BIO 201',
    courseName: 'Cell Biology',
    summaryTitle: 'BIO 201 Quick Summary',
    summaryFormat: 'quick',
    summaryLength: 'medium',
    summaryContent: {
      consolidation: {
        mainSubject: 'Cell Biology',
        overview: 'Cells rely on organelles and membranes for metabolic compartmentalization.',
        centralIdeas: ['Membranes regulate transport.'],
        conceptRelationships: [],
        majorConclusions: ['Eukaryotic cells compartmentalize reactions.'],
        revisionPoints: ['Contrast prokaryotic and eukaryotic membranes.'],
      },
      sections: [
        {
          sectionId: 'sec-1',
          index: 1,
          originalHeading: 'Chapter 1: Cell Structure',
          sourceDocumentName: 'BIO 201 Lecture Notes',
          pageNumbers: [1, 2],
          processingStatus: 'completed',
          sectionOverview: 'Overview of cell membranes and organelles.',
          importantExplanations: ['Phospholipid bilayers form selective barriers.'],
          explanatoryWordingNotes: [],
          keyPoints: ['Selective permeability'],
          definitions: [],
          formulas: [],
          processes: [],
          comparisons: [],
          examples: [],
          sourceEvidenceExcerpts: ['Phospholipid bilayers regulate transport across the cell membrane.'],
          evidenceVerifiedAgainstPages: true,
        },
      ],
    },
    tableOfContents: [{ sectionId: 'sec-1', title: 'Chapter 1: Cell Structure', pageNumbers: [1, 2] }],
    pageCitations: [1, 2],
    createdAt: '2026-11-29T00:05:00.000Z',
    persistenceStatus: 'session_only',
  };
}

test('SessionPersistenceAdapter saves, lists, and deletes owned records while enforcing ownership and unauthenticated checks', async () => {
  const adapter = new SessionPersistenceAdapter();
  const doc = makeDocumentRecord('user-a', 'doc-1');
  const summary = makeSummaryRecord('user-a', 'sum-1');

  await adapter.saveUploadedDocumentMetadata('user-a', doc);
  await adapter.saveSummaryRecord('user-a', summary);

  assert.equal((await adapter.listOwnedDocuments('user-a')).length, 1);
  assert.equal((await adapter.listOwnedDocuments('user-b')).length, 0);
  assert.equal((await adapter.listOwnedSummaries('user-a')).length, 1);

  await assert.rejects(
    () => adapter.getOwnedSummary('user-b', 'sum-1'),
    (err: unknown) => err instanceof PersistenceError && err.code === 'PERMISSION_DENIED',
  );

  await assert.rejects(
    () => adapter.saveSummaryRecord('', summary),
    (err: unknown) => err instanceof PersistenceError && err.code === 'UNAUTHENTICATED',
  );

  await adapter.deleteOwnedDocument('user-a', 'doc-1');
  await adapter.deleteOwnedSummary('user-a', 'sum-1');
  assert.equal((await adapter.listOwnedDocuments('user-a')).length, 0);
  assert.equal((await adapter.listOwnedSummaries('user-a')).length, 0);
});

test('[Mocked Firestore] FirestorePersistenceAdapter saves/reads owned docs & summaries, rejects cross-user access & raw binary fields, and surfaces STORAGE_ERROR', async () => {
  const collections = new Map<string, Map<string, Record<string, unknown>>>();
  let forceError = false;

  const mockedFirestore: FirestoreClientLike = {
    doc<T = Record<string, unknown>>(collectionPath: string, docId: string) {
      return {
        id: docId,
        async get() {
          if (forceError) throw new Error('Simulated Firestore outage');
          const data = collections.get(collectionPath)?.get(docId) as T | undefined;
          return {
            exists: Boolean(data),
            id: docId,
            data: () => data,
          };
        },
        async set(data: T) {
          if (forceError) throw new Error('Simulated Firestore write failure');
          if (!collections.has(collectionPath)) {
            collections.set(collectionPath, new Map());
          }
          collections.get(collectionPath)!.set(docId, data as unknown as Record<string, unknown>);
        },
        async delete() {
          if (forceError) throw new Error('Simulated Firestore delete failure');
          collections.get(collectionPath)?.delete(docId);
        },
      };
    },
    async queryCollection<T = Record<string, unknown>>(
      collectionPath: string,
      filters: FirestoreCollectionQueryFilter[],
    ) {
      if (forceError) throw new Error('Simulated query error');
      const entries = Array.from(collections.get(collectionPath)?.entries() ?? []);
      return entries
        .filter(([, data]) => filters.every((f) => data[f.field] === f.value))
        .map(([id, data]) => ({ id, data: data as T }));
    },
  };

  const adapter = new FirestorePersistenceAdapter(mockedFirestore);
  const doc = makeDocumentRecord('uid-owner', 'doc-f1');
  const summary = makeSummaryRecord('uid-owner', 'sum-f1');

  await adapter.saveUploadedDocumentMetadata('uid-owner', doc);
  const savedSummary = await adapter.saveSummaryRecord('uid-owner', summary);
  assert.equal(savedSummary.persistenceStatus, 'firestore_saved');

  assert.equal((await adapter.listOwnedDocuments('uid-owner')).length, 1);
  assert.equal((await adapter.listOwnedSummaries('uid-owner')).length, 1);

  // Rejects raw binary fields in Firestore document metadata
  await assert.rejects(
    () =>
      adapter.saveUploadedDocumentMetadata('uid-owner', {
        ...doc,
        id: 'doc-binary',
        storagePath: 'users/uid-owner/pdfs/doc-binary/BIO201.pdf',
        rawBytes: new Uint8Array([1, 2, 3]),
      } as PersistedDocumentRecord & { rawBytes: Uint8Array }),
    (err: unknown) => err instanceof PersistenceError && err.code === 'VALIDATION_ERROR',
  );

  // Cross-user read/delete denied
  await assert.rejects(
    () => adapter.getOwnedSummary('uid-other', 'sum-f1'),
    (err: unknown) => err instanceof PersistenceError && err.code === 'PERMISSION_DENIED',
  );
  await assert.rejects(
    () => adapter.deleteOwnedDocument('uid-other', 'doc-f1'),
    (err: unknown) => err instanceof PersistenceError && err.code === 'PERMISSION_DENIED',
  );

  // Storage failure surfaces STORAGE_ERROR
  forceError = true;
  await assert.rejects(
    () => adapter.listOwnedDocuments('uid-owner'),
    (err: unknown) => err instanceof PersistenceError && err.code === 'STORAGE_ERROR',
  );
  forceError = false;

  await adapter.deleteOwnedDocument('uid-owner', 'doc-f1');
  await adapter.deleteOwnedSummary('uid-owner', 'sum-f1');
  assert.equal(await adapter.getOwnedSummary('uid-owner', 'sum-f1'), null);
});

test('[Mocked Storage] FirebaseStorageAdapter validates PDF MIME type, 15 MB size limit, user path scoping, and surfaces STORAGE_ERROR', async () => {
  const objects = new Map<string, Uint8Array>();
  let failStorage = false;

  const mockedStorage: FirebaseStorageClientLike = {
    async putBytes(params) {
      if (failStorage) throw new Error('Storage upload interrupted');
      objects.set(params.storagePath, params.bytes);
      return { storagePath: params.storagePath, sizeBytes: params.bytes.byteLength };
    },
    async getDownloadUrl(storagePath) {
      if (failStorage) throw new Error('Storage URL failed');
      return `https://mock-storage.local/${storagePath}`;
    },
    async deleteObject(storagePath) {
      if (failStorage) throw new Error('Storage delete failed');
      objects.delete(storagePath);
    },
  };

  const storageAdapter = new FirebaseStorageAdapter(mockedStorage);
  const sampleBytes = new TextEncoder().encode('%PDF-1.4 sample');

  const uploaded = await storageAdapter.uploadPdfToStorage({
    currentUserId: 'uid-123',
    ownerUserId: 'uid-123',
    documentId: 'doc-99',
    fileName: '../Notes Final.pdf',
    contentType: 'application/pdf',
    bytes: sampleBytes,
  });

  assert.equal(uploaded.storagePath, 'users/uid-123/pdfs/doc-99/Notes_Final.pdf');
  const url = await storageAdapter.getOwnedPdfDownloadUrl('uid-123', uploaded.storagePath);
  assert.match(url, /users\/uid-123\/pdfs\/doc-99\/Notes_Final\.pdf/);

  // Reject non-PDF MIME type
  await assert.rejects(
    () =>
      storageAdapter.uploadPdfToStorage({
        currentUserId: 'uid-123',
        ownerUserId: 'uid-123',
        documentId: 'doc-100',
        fileName: 'notes.txt',
        contentType: 'text/plain',
        bytes: sampleBytes,
      }),
    (err: unknown) => err instanceof PersistenceError && err.code === 'VALIDATION_ERROR',
  );

  // Reject oversized PDF (> 15 MB)
  await assert.rejects(
    () =>
      storageAdapter.uploadPdfToStorage({
        currentUserId: 'uid-123',
        ownerUserId: 'uid-123',
        documentId: 'doc-101',
        fileName: 'huge.pdf',
        contentType: 'application/pdf',
        bytes: new Uint8Array(15 * 1024 * 1024 + 1),
      }),
    (err: unknown) => err instanceof PersistenceError && err.code === 'VALIDATION_ERROR',
  );

  // Reject cross-user path access
  await assert.rejects(
    () => storageAdapter.getOwnedPdfDownloadUrl('uid-other', uploaded.storagePath),
    (err: unknown) => err instanceof PersistenceError && err.code === 'PERMISSION_DENIED',
  );

  // Surface STORAGE_ERROR on upstream failure
  failStorage = true;
  await assert.rejects(
    () => storageAdapter.deleteOwnedPdf('uid-123', uploaded.storagePath),
    (err: unknown) => err instanceof PersistenceError && err.code === 'STORAGE_ERROR',
  );
  failStorage = false;

  await storageAdapter.deleteOwnedPdf('uid-123', uploaded.storagePath);
  assert.equal(objects.size, 0);
});
