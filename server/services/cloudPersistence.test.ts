import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { createExamForgeApp } from '../../server';
import type {
  DocumentRecord,
  ExtractedPdfPage,
  QuestionSet,
  SummaryRecord,
  VerificationResponse,
} from '../../src/types/domain';
import {
  CloudPersistenceError,
  FirestoreCloudPersistenceRepository,
  reassemblePagesFromChunks,
  splitPagesIntoPersistenceChunks,
  type CloudBatchWriteOperation,
  type CloudCollectionQueryOptions,
  type CloudPersistenceClientLike,
} from './cloudPersistenceRepository';
import {
  adaptAdminFirestoreToCloudPersistenceClient,
  adaptAdminFirestoreToUsageClient,
} from './firebaseAdmin';
import type {
  FirestoreTransactionLike,
  FirestoreUsageClientLike,
} from './usageRepository';

interface InMemoryCloudClientOptions {
  failOnWriteAttempt?: number;
  throwSecretOnFailure?: string;
  unusable?: boolean;
}

function createInMemoryCloudFirestore(options: InMemoryCloudClientOptions = {}): {
  cloudClient: CloudPersistenceClientLike;
  usageClient: FirestoreUsageClientLike;
  store: Map<string, Record<string, unknown>>;
  setUnusable: (value: boolean) => void;
} {
  const store = new Map<string, Record<string, unknown>>();
  let writeAttempts = 0;
  let unusable = Boolean(options.unusable);

  const maybeFail = (opName: string) => {
    writeAttempts += 1;
    if (unusable) {
      throw new Error(
        options.throwSecretOnFailure ?? `Firestore unavailable during ${opName}.`,
      );
    }
    if (options.failOnWriteAttempt && writeAttempts === options.failOnWriteAttempt) {
      throw new Error(
        options.throwSecretOnFailure ?? `Simulated transient batch failure on ${opName}.`,
      );
    }
  };

  const makeDocRef = (fullPath: string) => ({
    id: fullPath.split('/').pop() ?? fullPath,
    path: fullPath,
    async get() {
      if (unusable) {
        throw new Error(options.throwSecretOnFailure ?? 'Firestore read error');
      }
      const value = store.get(fullPath);
      return {
        exists: value !== undefined,
        id: fullPath.split('/').pop() ?? fullPath,
        data: () => (value ? structuredClone(value) : undefined),
      };
    },
    async set(data: Record<string, unknown>, setOpts?: { merge?: boolean }) {
      maybeFail(`set:${fullPath}`);
      const existing = store.get(fullPath) ?? {};
      store.set(
        fullPath,
        setOpts?.merge ? { ...existing, ...structuredClone(data) } : structuredClone(data),
      );
    },
    async delete() {
      maybeFail(`delete:${fullPath}`);
      store.delete(fullPath);
    },
  });

  const cloudClient: CloudPersistenceClientLike = {
    doc(fullPath: string) {
      return makeDocRef(fullPath);
    },
    async listCollection(collectionPath: string, queryOptions: CloudCollectionQueryOptions) {
      if (unusable) {
        throw new Error(options.throwSecretOnFailure ?? 'Firestore query failure');
      }
      const prefix = `${collectionPath}/`;
      const matches: Array<{ id: string; data: Record<string, unknown> }> = [];
      for (const [docPath, value] of store.entries()) {
        if (!docPath.startsWith(prefix)) continue;
        const remainder = docPath.slice(prefix.length);
        if (remainder.includes('/')) continue; // direct children only
        if (queryOptions.equals && queryOptions.equals.length > 0) {
          const allEq = queryOptions.equals.every((eq) => value[eq.field] === eq.value);
          if (!allEq) continue;
        }
        matches.push({ id: remainder, data: structuredClone(value) });
      }

      const sortField = queryOptions.orderByField;
      matches.sort((a, b) => {
        const av = String(a.data[sortField] ?? '');
        const bv = String(b.data[sortField] ?? '');
        return queryOptions.orderDirection === 'asc'
          ? av.localeCompare(bv)
          : bv.localeCompare(av);
      });

      const filtered = queryOptions.startAfterValue
        ? matches.filter((entry) => {
            const val = String(entry.data[sortField] ?? '');
            return queryOptions.orderDirection === 'asc'
              ? val.localeCompare(queryOptions.startAfterValue!) > 0
              : val.localeCompare(queryOptions.startAfterValue!) < 0;
          })
        : matches;

      return filtered.slice(0, queryOptions.limit);
    },
    async listSubcollection(collectionPath: string, orderByField = 'chunkIndex') {
      if (unusable) {
        throw new Error(options.throwSecretOnFailure ?? 'Firestore subcollection failure');
      }
      const prefix = `${collectionPath}/`;
      const rows: Array<{ id: string; data: Record<string, unknown> }> = [];
      for (const [docPath, value] of store.entries()) {
        if (!docPath.startsWith(prefix)) continue;
        const remainder = docPath.slice(prefix.length);
        if (remainder.includes('/')) continue;
        rows.push({ id: remainder, data: structuredClone(value) });
      }
      rows.sort((a, b) => Number(a.data[orderByField] ?? 0) - Number(b.data[orderByField] ?? 0));
      return rows;
    },
    async batchWrite(operations: CloudBatchWriteOperation[]) {
      maybeFail('batchWrite');
      for (const op of operations) {
        if (op.type === 'delete') {
          store.delete(op.path);
        } else {
          const existing = store.get(op.path) ?? {};
          store.set(
            op.path,
            op.merge ? { ...existing, ...structuredClone(op.data) } : structuredClone(op.data),
          );
        }
      }
    },
    async verifyConnection() {
      return !unusable;
    },
  };

  const usageClient: FirestoreUsageClientLike = {
    doc(collectionPath: string, docId?: string) {
      const fullPath = docId ? `${collectionPath}/${docId}` : collectionPath;
      return makeDocRef(fullPath);
    },
    async runTransaction<T>(fn: (tx: FirestoreTransactionLike) => Promise<T>): Promise<T> {
      const tx: FirestoreTransactionLike = {
        get: (ref) => makeDocRef(ref.path).get() as never,
        set: (ref, data, opts) => {
          const existing = store.get(ref.path) ?? {};
          store.set(
            ref.path,
            opts?.merge
              ? { ...existing, ...(data as Record<string, unknown>) }
              : (data as Record<string, unknown>),
          );
        },
      };
      return fn(tx);
    },
  };

  return {
    cloudClient,
    usageClient,
    store,
    setUnusable(value: boolean) {
      unusable = value;
    },
  };
}

function makeSampleDocument(id = 'doc-phy-101'): DocumentRecord {
  const pages: ExtractedPdfPage[] = [
    {
      pageNumber: 1,
      text: 'Page 1: Thermodynamics First Law ΔU = Q − W and state functions.',
      characterCount: 65,
      wordCount: 11,
      hasExtractableText: true,
    },
    {
      pageNumber: 2,
      text: 'Page 2: Ideal Gas Law PV = nRT and dilution C₁V₁/n₁ = C₂V₂/n₂.',
      characterCount: 64,
      wordCount: 12,
      hasExtractableText: true,
    },
  ];
  return {
    id,
    ownerId: 'uid-spoofed',
    name: 'Thermodynamics Lecture 1',
    fileName: 'thermo-lecture-1.pdf',
    courseCode: 'PHY 101',
    courseName: 'General Physics',
    department: 'Physics',
    pageCount: 2,
    fileSizeBytes: 245_000,
    uploadDate: '2026-10-01',
    status: 'ready',
    isDemonstrationData: false,
    pages,
    metadata: {
      originalFileName: 'thermo-lecture-1.pdf',
      documentTitle: 'Thermodynamics Lecture 1',
      fileSizeBytes: 245_000,
      pageCount: 2,
      extractionStatus: 'completed',
      uploadedAt: '2026-10-01T10:00:00.000Z',
      extractedTextLength: 129,
      processingDurationMs: 140,
    },
  };
}

function makeSampleObjAndTheorySet(
  id = 'set-phy-1',
  documentId = 'doc-phy-101',
): QuestionSet {
  return {
    id,
    ownerId: 'uid-spoofed',
    name: 'PHY 101 OBJ + Theory Practice',
    courseCode: 'PHY 101',
    courseName: 'General Physics',
    documentId,
    sourceDocumentName: 'Thermodynamics Lecture 1',
    dateGenerated: '2026-10-01',
    objCount: 1,
    theoryCount: 1,
    isDemonstrationData: false,
    objectiveQuestions: [
      {
        id: 'obj-q1',
        prompt: 'What does PV = nRT represent?',
        options: [
          { key: 'A', text: 'Ideal Gas Law' },
          { key: 'B', text: 'Boyle Constant' },
          { key: 'C', text: 'Hess Law' },
          { key: 'D', text: 'Fourier Law' },
        ],
        correctAnswer: 'A',
        explanation: 'PV = nRT is the Ideal Gas Law on Page 2.',
        difficulty: 'Easy',
        topic: 'Gases',
        sourceDocumentId: documentId,
        sourceDocumentName: 'Thermodynamics Lecture 1',
        sourcePageNumber: 2,
        sourcePageNumbers: [2],
        sourceExcerpt: 'Ideal Gas Law PV = nRT',
      },
    ],
    theoryQuestions: [
      {
        id: 'theory-q1',
        questionType: 'structured',
        prompt: 'Analyze thermodynamic equilibrium and gas dilution.',
        marks: 15,
        difficulty: 'Medium',
        topic: 'Thermodynamics',
        modelAnswer: 'Apply First Law and dilution C1V1/n1 = C2V2/n2.',
        keyPoints: ['State ΔU = Q − W', 'Use C1V1/n1 = C2V2/n2'],
        markingGuide: [
          { criterion: 'First Law formulation', marks: 7 },
          { criterion: 'Dilution law application', marks: 8 },
        ],
        subsections: [
          {
            label: 'a',
            prompt: 'State the First Law of Thermodynamics.',
            marks: 7,
            modelAnswer: 'ΔU = Q − W',
            keyPoints: ['Define Q and W'],
          },
          {
            label: 'b',
            prompt: 'Write the dilution equation.',
            marks: 8,
            modelAnswer: 'C₁V₁/n₁ = C₂V₂/n₂',
            keyPoints: ['Identify molarity and volume terms'],
          },
        ],
        sourceDocumentId: documentId,
        sourceDocumentName: 'Thermodynamics Lecture 1',
        sourcePageNumbers: [1, 2],
        sourceExcerpt: 'First Law ΔU = Q − W',
        supportStatus: 'fully_supported',
      },
    ],
  };
}

function makeSampleSummary(id = 'sum-phy-1', documentId = 'doc-phy-101'): SummaryRecord {
  return {
    id,
    ownerId: 'uid-spoofed',
    documentId,
    sourceDocumentName: 'Thermodynamics Lecture 1',
    courseCode: 'PHY 101',
    courseName: 'General Physics',
    title: 'Thermodynamics Summary',
    format: 'detailed',
    length: 'medium',
    createdAt: '2026-10-01T11:00:00.000Z',
    isDemonstrationData: false,
    persistenceStatus: 'session_only',
    overallStatus: 'completed',
    sections: [
      {
        sectionId: 'sec-1',
        index: 0,
        originalHeading: 'Laws of Thermodynamics',
        sourceDocumentName: 'Thermodynamics Lecture 1',
        pageNumbers: [1, 2],
        processingStatus: 'completed',
        sectionOverview: 'Covers ΔU = Q − W and PV = nRT.',
        importantExplanations: ['Energy conservation across thermodynamic systems.'],
        explanatoryWordingNotes: [],
        keyPoints: ['First Law relates internal energy, heat, and work.'],
        definitions: [],
        formulas: [
          {
            name: 'First Law',
            expression: 'ΔU = Q − W',
            meaning: 'Change in internal energy equals heat minus work.',
            pageNumbers: [1],
            preservedFromSource: true,
          },
          {
            name: 'Dilution Relation',
            expression: 'C₁V₁/n₁ = C₂V₂/n₂',
            meaning: 'Stoichiometric molarity-volume relation.',
            pageNumbers: [2],
            preservedFromSource: true,
          },
        ],
        processes: [],
        comparisons: [],
        examples: [],
        sourceEvidenceExcerpts: ['First Law ΔU = Q − W'],
        evidenceVerifiedAgainstPages: true,
      },
    ],
    consolidation: {
      mainSubject: 'Thermodynamics & Gas Laws',
      overview: 'Core thermodynamic laws and gas equations.',
      centralIdeas: ['ΔU = Q − W', 'PV = nRT', 'C₁V₁/n₁ = C₂V₂/n₂'],
      conceptRelationships: ['State functions connect heat, work, and molar quantities.'],
      majorConclusions: ['Conservation laws govern energy and molar balance.'],
      revisionPoints: ['Verify sign convention of work and units for R'],
    },
    metadata: {
      model: 'gemini-4-hydrogen',
      format: 'detailed',
      length: 'medium',
      targetSectionId: 'all',
      stagesCompleted: [
        'document_analysis',
        'section_summarisation',
        'consolidation',
        'final_validation',
      ],
      sectionsDetected: 1,
      sectionsProcessed: 1,
      sectionsOmitted: 0,
      omittedSectionTitles: [],
      formulaPreservation: {
        sourceFormulasDetected: 2,
        preservedCount: 2,
        missingExpressions: [],
        warnings: [],
      },
      warnings: [],
      inputTokens: 400,
      outputTokens: 300,
      estimatedCostUsd: 0.002,
      durationMs: 1200,
    },
  };
}

test('1-3: Splits multi-page & oversized single-page PDFs into chunks and reassembles exact page text with zero silent truncation', () => {
  const longLine = 'Thermodynamic identity ΔU = Q − W holds cleanly. '.repeat(2500);
  const pages: ExtractedPdfPage[] = [
    {
      pageNumber: 1,
      text: longLine,
      characterCount: longLine.length,
      wordCount: 15000,
      hasExtractableText: true,
    },
    {
      pageNumber: 2,
      text: 'Page 2 formula: C₁V₁/n₁ = C₂V₂/n₂',
      characterCount: 33,
      wordCount: 6,
      hasExtractableText: true,
    },
    {
      pageNumber: 3,
      text: 'Page 3 conclusion: PV = nRT',
      characterCount: 27,
      wordCount: 5,
      hasExtractableText: true,
    },
  ];

  const chunks = splitPagesIntoPersistenceChunks(pages, {
    ownerId: 'uid-alpha',
    documentId: 'doc-large-1',
    timestampIso: '2026-10-01T12:00:00.000Z',
    maxChunkUtf8Bytes: 40_000,
  });

  assert.ok(chunks.length >= 3, 'Expected oversized page 1 to split across multiple chunks');
  for (const chunk of chunks) {
    assert.ok(chunk.utf8Bytes <= 40_000);
  }

  // Reassemble even if chunks arrive out of order
  const reassembled = reassemblePagesFromChunks([...chunks].reverse());
  assert.equal(reassembled.length, 3);
  assert.equal(reassembled[0].pageNumber, 1);
  assert.equal(reassembled[0].text, longLine);
  assert.equal(reassembled[1].text, 'Page 2 formula: C₁V₁/n₁ = C₂V₂/n₂');
  assert.equal(reassembled[2].text, 'Page 3 conclusion: PV = nRT');
});

test('4-6: Rejects raw binary PDF fields, invalid IDs, and oversized extracted payloads cleanly without silent truncation', async () => {
  const { cloudClient } = createInMemoryCloudFirestore();
  const repo = new FirestoreCloudPersistenceRepository(cloudClient);

  await assert.rejects(
    () =>
      repo.saveDocumentWithChunks('uid-a', {
        ...makeSampleDocument('doc-bin-1'),
        pdfBinary: 'JVBERi0xLjQ=',
      } as unknown as DocumentRecord),
    (err: unknown) =>
      err instanceof CloudPersistenceError &&
      err.httpStatus === 400 &&
      err.code === 'VALIDATION_ERROR',
  );

  await assert.rejects(
    () =>
      repo.saveDocumentWithChunks('uid-a', {
        ...makeSampleDocument('doc-bin-2'),
        rawBytes: new Uint8Array([1, 2, 3]),
      } as unknown as DocumentRecord),
    (err: unknown) =>
      err instanceof CloudPersistenceError &&
      err.httpStatus === 400 &&
      err.code === 'VALIDATION_ERROR',
  );

  await assert.rejects(
    () => repo.saveDocumentWithChunks('uid-a', makeSampleDocument('bad/id/with/slashes')),
    (err: unknown) =>
      err instanceof CloudPersistenceError &&
      err.httpStatus === 400 &&
      err.code === 'VALIDATION_ERROR',
  );

  const oversizedText = 'X'.repeat(3_000_050);
  await assert.rejects(
    () =>
      repo.saveDocumentWithChunks('uid-a', {
        ...makeSampleDocument('doc-too-big'),
        pages: [
          {
            pageNumber: 1,
            text: oversizedText,
            characterCount: oversizedText.length,
            wordCount: 1,
            hasExtractableText: true,
          },
        ],
      }),
    (err: unknown) =>
      err instanceof CloudPersistenceError &&
      err.httpStatus === 413 &&
      err.code === 'PERSISTENCE_LIMIT_EXCEEDED',
  );
});

test('7-12: Repository handles idempotent overwrites, stale chunk cleanup, rollback on partial batch failure, cascade delete, and verification updates', async () => {
  let currentMs = Date.parse('2026-10-01T10:00:00.000Z');
  const { cloudClient, store } = createInMemoryCloudFirestore();
  const repo = new FirestoreCloudPersistenceRepository(cloudClient, {
    nowProvider: () => new Date((currentMs += 1000)),
  });

  // 1. Save a large multi-chunk doc, then overwrite with smaller 1-page doc -> stale chunks deleted, createdAt preserved
  const bigText = 'Section text. '.repeat(9000);
  const firstSave = await repo.saveDocumentWithChunks('uid-a', {
    ...makeSampleDocument('doc-idem'),
    pages: [
      {
        pageNumber: 1,
        text: bigText,
        characterCount: bigText.length,
        wordCount: 18000,
        hasExtractableText: true,
      },
    ],
  });
  assert.ok(firstSave.chunkCount >= 2);
  const originalCreatedAt = firstSave.document.createdAt;

  const secondSave = await repo.saveDocumentWithChunks('uid-a', {
    ...makeSampleDocument('doc-idem'),
    name: 'Thermodynamics Lecture 1 (Updated)',
    pages: [
      {
        pageNumber: 1,
        text: 'Short updated page text.',
        characterCount: 24,
        wordCount: 4,
        hasExtractableText: true,
      },
    ],
  });
  assert.equal(secondSave.chunkCount, 1);
  assert.equal(secondSave.document.createdAt, originalCreatedAt);
  assert.equal(secondSave.document.ownerId, 'uid-a');
  const remainingChunks = Array.from(store.keys()).filter((k) =>
    k.startsWith('users/uid-a/documents/doc-idem/textChunks/'),
  );
  assert.equal(remainingChunks.length, 1);

  // 2. Cascade delete removes metadata + textChunks
  const deleted = await repo.deleteDocument('uid-a', 'doc-idem');
  assert.equal(deleted.deleted, true);
  assert.equal(
    Array.from(store.keys()).filter((k) => k.includes('doc-idem')).length,
    0,
  );
  assert.equal((await repo.deleteDocument('uid-a', 'doc-idem')).deleted, false);

  // 3. Partial batchWrite failure on new document leaves zero leftover documents or chunks
  const failing = createInMemoryCloudFirestore({ failOnWriteAttempt: 1 });
  const failingRepo = new FirestoreCloudPersistenceRepository(failing.cloudClient);
  await assert.rejects(
    () => failingRepo.saveDocumentWithChunks('uid-a', makeSampleDocument('doc-fail')),
    (err: unknown) => err instanceof CloudPersistenceError && err.httpStatus === 503,
  );
  assert.equal(failing.store.size, 0);

  // 4. QuestionSet + Verification result batch update + missing parent safe save
  const set = makeSampleObjAndTheorySet('set-1', 'doc-missing');
  const savedSet = await repo.saveQuestionSet('uid-a', set);
  assert.equal(savedSet.sourceDocumentAvailableInCloud, false);
  assert.equal(savedSet.theoryQuestions[0].subsections?.length, 2);

  const verSave = await repo.saveVerificationResult('uid-a', {
    id: 'ver-1',
    questionSetId: 'set-1',
    documentId: 'doc-missing',
    documentTitle: 'Thermodynamics Lecture 1',
    mode: 'set',
    overallStatus: 'completed',
    results: [
      {
        questionId: 'obj-q1',
        kind: 'obj',
        verification: {
          status: 'VERIFIED',
          verifiedAt: '2026-10-01T10:05:00.000Z',
          model: 'gemini-4-hydrogen',
          summary: 'Confirmed on Page 2.',
          warnings: [],
          evidence: {
            documentName: 'Thermodynamics Lecture 1',
            pageNumbers: [2],
            excerpt: 'Ideal Gas Law PV = nRT',
            verifiedAgainstPages: true,
          },
        },
      },
    ],
    metadata: {
      model: 'gemini-4-hydrogen',
      totalVerifiedAttempted: 1,
      verifiedCount: 1,
      needsReviewCount: 0,
      unsupportedCount: 0,
      failedCount: 0,
      inputTokens: 120,
      outputTokens: 90,
      estimatedCostUsd: 0.0005,
      durationMs: 500,
    },
    updatedQuestionSet: {
      ...savedSet,
      verificationSummary: {
        lastVerifiedAt: '2026-10-01T10:05:00.000Z',
        verifiedCount: 1,
        needsReviewCount: 0,
        unsupportedCount: 0,
        failedCount: 0,
        unverifiedCount: 0,
        totalQuestions: 1,
        model: 'gemini-4-hydrogen',
      },
    },
  });
  assert.equal(verSave.record.ownerId, 'uid-a');
  assert.equal(verSave.questionSet?.verificationSummary?.verifiedCount, 1);

  const listedVerifications = await repo.listVerificationResults('uid-a', {
    questionSetId: 'set-1',
  });
  assert.equal(listedVerifications.items.length, 1);
  assert.equal(listedVerifications.items[0].id, 'ver-1');
});

test('13-19: Express /api/persistence/* endpoints enforce auth, cross-user isolation, pagination, CORS DELETE, health flags, and sanitized 503 outage errors', async () => {
  let clock = Date.parse('2026-10-01T10:00:00.000Z');
  const { cloudClient, usageClient, setUnusable } = createInMemoryCloudFirestore({
    throwSecretOnFailure: 'INTERNAL BEGIN PRIVATE KEY AIzaSecretLeak12345',
  });
  const repo = new FirestoreCloudPersistenceRepository(cloudClient, {
    nowProvider: () => new Date((clock += 1000)),
  });

  const app = await createExamForgeApp({
    enableVite: false,
    firestoreClient: usageClient,
    cloudPersistenceClient: cloudClient,
    cloudPersistenceRepository: repo,
    env: {
      ALLOWED_ORIGIN: 'https://examforge.example.edu',
      FIREBASE_PROJECT_ID: 'examforge-phase4-test',
      FIREBASE_CLIENT_EMAIL: 'admin@examforge-phase4-test.iam.gserviceaccount.com',
      FIREBASE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nMOCKKEY\\n-----END PRIVATE KEY-----',
    },
    verifyFirebaseToken: async (token) => {
      if (token === 'token-user-a') return { uid: 'uid-alice' };
      if (token === 'token-user-b') return { uid: 'uid-bob' };
      throw Object.assign(new Error('Invalid JWT'), { code: 'auth/invalid-id-token' });
    },
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Health & Usage mode reporting
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as {
      persistenceMode: string;
      cloudPersistenceConnected: boolean;
      usageTrackingConnected: boolean;
    };
    assert.equal(health.persistenceMode, 'firebase_ready');
    assert.equal(health.cloudPersistenceConnected, true);
    assert.equal(health.usageTrackingConnected, true);

    const corsOpt = await fetch(`${baseUrl}/api/persistence/documents`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://examforge.example.edu' },
    });
    assert.equal(corsOpt.status, 204);
    assert.match(corsOpt.headers.get('access-control-allow-methods') ?? '', /DELETE/);
    assert.match(corsOpt.headers.get('access-control-allow-headers') ?? '', /Authorization/);
    assert.match(corsOpt.headers.get('access-control-allow-headers') ?? '', /Idempotency-Key/);

    // Guest/anon caller blocked from /api/persistence/* while /api/usage reflects active guest persistence
    const guestUsage = await fetch(`${baseUrl}/api/usage`);
    assert.equal(guestUsage.status, 200);
    const guestCookie = (guestUsage.headers.get('set-cookie') ?? '').split(';')[0];
    const guestUsageJson = (await guestUsage.json()) as { persistenceMode: string };
    assert.equal(guestUsageJson.persistenceMode, 'firebase_ready');

    const guestDocs = await fetch(`${baseUrl}/api/persistence/documents`, {
      headers: { Cookie: guestCookie },
    });
    assert.equal(guestDocs.status, 401);
    const guestDocsJson = (await guestDocs.json()) as { code: string };
    assert.equal(guestDocsJson.code, 'AUTHENTICATION_REQUIRED');

    // Invalid Bearer rejected with 401
    const badBearer = await fetch(`${baseUrl}/api/persistence/documents`, {
      headers: { Authorization: 'Bearer bad-token' },
    });
    assert.equal(badBearer.status, 401);

    // Authenticated User A usage reports firebase_ready
    const aliceUsageRes = await fetch(`${baseUrl}/api/usage`, {
      headers: { Authorization: 'Bearer token-user-a' },
    });
    assert.equal(aliceUsageRes.status, 200);
    const aliceUsage = (await aliceUsageRes.json()) as {
      isAuthenticated: boolean;
      persistenceMode: string;
    };
    assert.equal(aliceUsage.isAuthenticated, true);
    assert.equal(aliceUsage.persistenceMode, 'firebase_ready');

    // Save 3 docs for Alice with spoofed ownerId; verify server pins to uid-alice & paginates cleanly
    for (const id of ['doc-1', 'doc-2', 'doc-3']) {
      const saveRes = await fetch(`${baseUrl}/api/persistence/documents`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-user-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...makeSampleDocument(id),
          name: `Lecture ${id}`,
        }),
      });
      assert.equal(saveRes.status, 200);
      const savedBody = (await saveRes.json()) as { document: { ownerId: string } };
      assert.equal(savedBody.document.ownerId, 'uid-alice');
    }

    // List page 1 (limit=2) and page 2 using cursor
    const page1Res = await fetch(`${baseUrl}/api/persistence/documents?limit=2`, {
      headers: { Authorization: 'Bearer token-user-a' },
    });
    assert.equal(page1Res.status, 200);
    const page1 = (await page1Res.json()) as {
      items: Array<{ id: string; pages?: unknown }>;
      hasMore: boolean;
      nextCursor: string | null;
    };
    assert.equal(page1.items.length, 2);
    assert.equal(page1.hasMore, true);
    assert.ok(page1.nextCursor);
    assert.equal(page1.items[0].id, 'doc-3');
    assert.equal(page1.items[0].pages, undefined, 'Document list payload should remain lightweight without chunk pages');

    const page2Res = await fetch(
      `${baseUrl}/api/persistence/documents?limit=2&cursor=${encodeURIComponent(page1.nextCursor!)}`,
      { headers: { Authorization: 'Bearer token-user-a' } },
    );
    const page2 = (await page2Res.json()) as {
      items: Array<{ id: string }>;
      hasMore: boolean;
      nextCursor: string | null;
    };
    assert.equal(page2.items.length, 1);
    assert.equal(page2.items[0].id, 'doc-1');
    assert.equal(page2.hasMore, false);
    assert.equal(page2.nextCursor, null);

    // Hydrate chunks for Alice's document (cross-device reload flow)
    const chunksRes = await fetch(`${baseUrl}/api/persistence/documents/doc-1/chunks`, {
      headers: { Authorization: 'Bearer token-user-a' },
    });
    assert.equal(chunksRes.status, 200);
    const chunksJson = (await chunksRes.json()) as {
      pages: ExtractedPdfPage[];
      chunkCount: number;
    };
    assert.equal(chunksJson.pages.length, 2);
    assert.match(chunksJson.pages[1].text, /C₁V₁\/n₁ = C₂V₂\/n₂/);

    // Save QuestionSet and Summary for Alice
    const saveSetRes = await fetch(`${baseUrl}/api/persistence/question-sets`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-user-a',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(makeSampleObjAndTheorySet('set-alice-1', 'doc-1')),
    });
    assert.equal(saveSetRes.status, 200);

    const saveSumRes = await fetch(`${baseUrl}/api/persistence/summaries`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-user-a',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(makeSampleSummary('sum-alice-1', 'doc-1')),
    });
    assert.equal(saveSumRes.status, 200);

    // User B (Bob) sees NONE of Alice's docs, chunks, sets, or summaries and cannot delete them
    const bobDocs = (await (
      await fetch(`${baseUrl}/api/persistence/documents`, {
        headers: { Authorization: 'Bearer token-user-b' },
      })
    ).json()) as { items: unknown[] };
    assert.equal(bobDocs.items.length, 0);

    const bobGetAliceDoc = await fetch(`${baseUrl}/api/persistence/documents/doc-1/chunks`, {
      headers: { Authorization: 'Bearer token-user-b' },
    });
    assert.equal(bobGetAliceDoc.status, 404);

    const bobDeleteAliceDoc = await fetch(`${baseUrl}/api/persistence/documents/doc-1`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer token-user-b' },
    });
    assert.equal(bobDeleteAliceDoc.status, 200);
    const bobDelBody = (await bobDeleteAliceDoc.json()) as { deleted: boolean };
    assert.equal(bobDelBody.deleted, false);

    // Alice can still retrieve & delete her own records
    const aliceListSums = (await (
      await fetch(`${baseUrl}/api/persistence/summaries`, {
        headers: { Authorization: 'Bearer token-user-a' },
      })
    ).json()) as { items: Array<{ id: string }> };
    assert.equal(aliceListSums.items.length, 1);

    const aliceDelSet = await fetch(`${baseUrl}/api/persistence/question-sets/set-alice-1`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer token-user-a' },
    });
    assert.equal(((await aliceDelSet.json()) as { deleted: boolean }).deleted, true);

    const aliceDelSum = await fetch(`${baseUrl}/api/persistence/summaries/sum-alice-1`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer token-user-a' },
    });
    assert.equal(((await aliceDelSum.json()) as { deleted: boolean }).deleted, true);

    // Simulate Firestore outage -> returns sanitized 503 without leaking secrets
    setUnusable(true);
    const outageRes = await fetch(`${baseUrl}/api/persistence/documents`, {
      headers: { Authorization: 'Bearer token-user-a' },
    });
    assert.equal(outageRes.status, 503);
    const outageText = await outageRes.text();
    assert.ok(!outageText.includes('BEGIN PRIVATE KEY'));
    assert.ok(!outageText.includes('AIzaSecretLeak12345'));
    const outageJson = JSON.parse(outageText) as { code: string; retryable: boolean };
    assert.equal(outageJson.code, 'PERSISTENCE_ERROR');
    assert.equal(outageJson.retryable, true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('20: firestore.rules enforces strict UID isolation, immutable ownership, binary payload prohibition, and zero direct client access to usage collections', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rules = fs.readFileSync(rulesPath, 'utf8');

  assert.match(rules, /function isSignedIn\(\)[\s\S]*request\.auth != null && request\.auth\.uid != null/);
  assert.match(rules, /function isUserOwner\(userId\)[\s\S]*isSignedIn\(\) && request\.auth\.uid == userId/);
  assert.match(rules, /match \/users\/\{userId\}[\s\S]*allow read, write: if false;/);

  for (const collectionName of [
    'documents',
    'textChunks',
    'questionSets',
    'summaries',
    'verificationResults',
  ]) {
    assert.ok(
      rules.includes(`match /${collectionName}/`),
      `Expected firestore.rules to explicitly guard ${collectionName}`,
    );
  }

  assert.match(rules, /!\('pages' in request\.resource\.data\)/);
  assert.match(rules, /!\('pdfBinary' in request\.resource\.data\)/);
  assert.match(rules, /request\.resource\.data\.ownerId == resource\.data\.ownerId/);
  assert.match(rules, /match \/usageRecords\/\{recordId\}\s*\{\s*allow read, write: if false;\s*\}/);
  assert.match(rules, /match \/usageRequests\/\{requestId\}\s*\{\s*allow read, write: if false;\s*\}/);
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('21: Firestore health-check probes use non-reserved examforge-healthcheck ID across Admin adapters, repository fallbacks, and source files', async () => {
  const probedPaths: string[] = [];
  const fakeAdminDb = {
    doc(fullPath: string) {
      probedPaths.push(fullPath);
      const docId = fullPath.split('/').pop() ?? '';
      return {
        id: docId,
        path: fullPath,
        async get() {
          if (/^__.*__$/.test(docId)) {
            throw Object.assign(
              new Error(`Invalid document ID "${docId}": reserved __*__ pattern`),
              { name: 'FirebaseFirestoreError', code: 3 },
            );
          }
          return { exists: false, id: docId, data: () => undefined };
        },
      };
    },
    collection(colPath: string) {
      return { path: colPath };
    },
    batch() {
      return { set() {}, delete() {}, async commit() {} };
    },
    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      return fn({
        async get() {
          return { exists: false, data: () => undefined };
        },
        set() {},
      });
    },
  };

  const adaptedUsage = adaptAdminFirestoreToUsageClient(fakeAdminDb as never);
  const adaptedCloud = adaptAdminFirestoreToCloudPersistenceClient(fakeAdminDb as never);

  assert.equal(await adaptedUsage.verifyConnection!(), true);
  assert.equal(await adaptedCloud.verifyConnection!(), true);
  assert.deepEqual(probedPaths, [
    'usageRecords/examforge-healthcheck',
    'users/examforge-healthcheck',
  ]);

  // Fallback path on CloudPersistenceRepository (when verifyConnection is not defined on client)
  const fallbackProbedPaths: string[] = [];
  const fallbackCloudRepo = new FirestoreCloudPersistenceRepository({
    doc(fullPath: string) {
      fallbackProbedPaths.push(fullPath);
      const docId = fullPath.split('/').pop() ?? '';
      return {
        id: docId,
        path: fullPath,
        async get() {
          if (/^__.*__$/.test(docId)) {
            throw new Error(`Invalid reserved doc ID: ${docId}`);
          }
          return { exists: false, id: docId, data: () => undefined };
        },
        async set() {},
        async delete() {},
      };
    },
    async listCollection() {
      return [];
    },
    async listSubcollection() {
      return [];
    },
    async batchWrite() {},
  });

  assert.equal(await fallbackCloudRepo.verifyUsable(), true);
  assert.deepEqual(fallbackProbedPaths, ['users/examforge-healthcheck']);

  // Confirm no source file in server/ or src/ retains the reserved health-check ID
  const reservedId = `__${'healthcheck'}__`;
  const walkTsFiles = (dir: string): string[] => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const files: string[] = [];
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...walkTsFiles(full));
      } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
        files.push(full);
      }
    }
    return files;
  };

  for (const filePath of [
    ...walkTsFiles(path.resolve(process.cwd(), 'server')),
    ...walkTsFiles(path.resolve(process.cwd(), 'src')),
  ]) {
    const content = fs.readFileSync(filePath, 'utf8');
    assert.ok(
      !content.includes(reservedId),
      `Unexpected reserved health-check ID found in ${filePath}`,
    );
  }
});
