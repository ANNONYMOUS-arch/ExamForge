import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildIsolatedWorkspaceState,
  filterDocumentsForProfile,
  filterQuestionSetsForProfile,
  filterSummariesForProfile,
  getAccountScopeKey,
  hasDocumentExtractableText,
  needsDocumentChunkHydration,
} from './authIsolation';
import type { DocumentRecord, QuestionSet, SummaryRecord } from '../types/domain';

test('getAccountScopeKey and buildIsolatedWorkspaceState strictly separate Guest mode and distinct Firebase UIDs', () => {
  assert.equal(getAccountScopeKey('guest', null), 'guest');
  assert.equal(getAccountScopeKey('unauthenticated', null), 'guest');
  assert.equal(
    getAccountScopeKey('authenticated', {
      uid: 'uid-alice',
      email: 'alice@uni.edu',
      displayName: 'Alice',
      emailVerified: true,
    }),
    'auth:uid-alice',
  );

  const guestState = buildIsolatedWorkspaceState('guest', null);
  assert.equal(guestState.profile.isDemoAccount, true);
  assert.ok(guestState.documents.length > 0);
  assert.ok(guestState.questionSets.length > 0);
  assert.ok(guestState.summaries.length > 0);

  const aliceState = buildIsolatedWorkspaceState('authenticated', {
    uid: 'uid-alice',
    email: 'alice@uni.edu',
    displayName: 'Alice',
    emailVerified: true,
  });
  assert.equal(aliceState.profile.id, 'uid-alice');
  assert.equal(aliceState.profile.isDemoAccount, false);
  assert.equal(aliceState.documents.length, 0);
  assert.equal(aliceState.questionSets.length, 0);
  assert.equal(aliceState.summaries.length, 0);
  assert.equal(aliceState.recentActivity.length, 0);

  const bobState = buildIsolatedWorkspaceState('authenticated', {
    uid: 'uid-bob',
    email: 'bob@uni.edu',
    displayName: null,
    emailVerified: true,
  });
  assert.notEqual(bobState.accountScopeKey, aliceState.accountScopeKey);
  assert.equal(bobState.profile.id, 'uid-bob');
  assert.equal(bobState.documents.length, 0);
});

test('filter helpers prevent demo records and cross-user documents, sets, and summaries from leaking into authenticated profiles', () => {
  const aliceProfile = buildIsolatedWorkspaceState('authenticated', {
    uid: 'uid-alice',
    email: 'alice@uni.edu',
    displayName: 'Alice',
    emailVerified: true,
  }).profile;

  const docs: DocumentRecord[] = [
    {
      id: 'doc-alice',
      ownerId: 'uid-alice',
      name: 'Alice Doc',
      fileName: 'alice.pdf',
      courseCode: 'CSC 101',
      courseName: 'CS',
      department: 'CS',
      pageCount: 2,
      fileSizeBytes: 1000,
      uploadDate: '2026-10-01',
      status: 'ready',
      isDemonstrationData: false,
      persistenceStatus: 'firestore_saved',
      chunkCount: 1,
    },
    {
      id: 'doc-bob',
      ownerId: 'uid-bob',
      name: 'Bob Doc',
      fileName: 'bob.pdf',
      courseCode: 'CSC 102',
      courseName: 'CS',
      department: 'CS',
      pageCount: 2,
      fileSizeBytes: 1000,
      uploadDate: '2026-10-01',
      status: 'ready',
      isDemonstrationData: false,
    },
  ];
  assert.deepEqual(
    filterDocumentsForProfile(docs, aliceProfile).map((d) => d.id),
    ['doc-alice'],
  );

  const sets: QuestionSet[] = [
    {
      id: 'set-alice',
      ownerId: 'uid-alice',
      name: 'Alice Set',
      courseCode: 'CSC 101',
      courseName: 'CS',
      documentId: 'doc-alice',
      sourceDocumentName: 'Alice Doc',
      dateGenerated: '2026-10-01',
      objCount: 0,
      theoryCount: 0,
      objectiveQuestions: [],
      theoryQuestions: [],
      isDemonstrationData: false,
    },
    {
      id: 'set-bob',
      ownerId: 'uid-bob',
      name: 'Bob Set',
      courseCode: 'CSC 102',
      courseName: 'CS',
      documentId: 'doc-bob',
      sourceDocumentName: 'Bob Doc',
      dateGenerated: '2026-10-01',
      objCount: 0,
      theoryCount: 0,
      objectiveQuestions: [],
      theoryQuestions: [],
      isDemonstrationData: false,
    },
    {
      id: 'set-demo',
      ownerId: 'uid-alice',
      name: 'Demo Set',
      courseCode: 'CSC 100',
      courseName: 'CS',
      documentId: 'doc-demo',
      sourceDocumentName: 'Demo',
      dateGenerated: '2026-10-01',
      objCount: 0,
      theoryCount: 0,
      objectiveQuestions: [],
      theoryQuestions: [],
      isDemonstrationData: true,
    },
  ];
  assert.deepEqual(
    filterQuestionSetsForProfile(sets, aliceProfile).map((s) => s.id),
    ['set-alice'],
  );

  const summaries: SummaryRecord[] = [
    {
      id: 'sum-alice',
      ownerId: 'uid-alice',
      documentId: 'doc-alice',
      sourceDocumentName: 'Alice Doc',
      courseCode: 'CSC 101',
      courseName: 'CS',
      title: 'Alice Summary',
      format: 'quick',
      length: 'short',
      createdAt: '2026-10-01T10:00:00.000Z',
      isDemonstrationData: false,
      persistenceStatus: 'firestore_saved',
      overallStatus: 'completed',
      sections: [],
      consolidation: {
        mainSubject: 'CS',
        overview: 'ok',
        centralIdeas: [],
        conceptRelationships: [],
        majorConclusions: [],
        revisionPoints: [],
      },
      metadata: {
        model: 'gemini-4-hydrogen',
        format: 'quick',
        length: 'short',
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
          sourceFormulasDetected: 0,
          preservedCount: 0,
          missingExpressions: [],
          warnings: [],
        },
        warnings: [],
        inputTokens: 100,
        outputTokens: 50,
        estimatedCostUsd: 0.001,
        durationMs: 100,
      },
    },
    {
      id: 'sum-bob',
      ownerId: 'uid-bob',
      documentId: 'doc-bob',
      sourceDocumentName: 'Bob Doc',
      courseCode: 'CSC 102',
      courseName: 'CS',
      title: 'Bob Summary',
      format: 'quick',
      length: 'short',
      createdAt: '2026-10-01T10:00:00.000Z',
      isDemonstrationData: false,
      persistenceStatus: 'firestore_saved',
      overallStatus: 'completed',
      sections: [],
      consolidation: {
        mainSubject: 'CS',
        overview: 'ok',
        centralIdeas: [],
        conceptRelationships: [],
        majorConclusions: [],
        revisionPoints: [],
      },
      metadata: {
        model: 'gemini-4-hydrogen',
        format: 'quick',
        length: 'short',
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
          sourceFormulasDetected: 0,
          preservedCount: 0,
          missingExpressions: [],
          warnings: [],
        },
        warnings: [],
        inputTokens: 100,
        outputTokens: 50,
        estimatedCostUsd: 0.001,
        durationMs: 100,
      },
    },
  ];
  assert.deepEqual(
    filterSummariesForProfile(summaries, aliceProfile).map((s) => s.id),
    ['sum-alice'],
  );
});

test('hasDocumentExtractableText and needsDocumentChunkHydration handle cloud metadata docs vs hydrated docs cleanly', () => {
  const cloudMetaOnly: DocumentRecord = {
    id: 'doc-cloud-meta',
    ownerId: 'uid-alice',
    name: 'Cloud Doc',
    fileName: 'cloud.pdf',
    courseCode: 'PHY 201',
    courseName: 'Optics',
    department: 'Physics',
    pageCount: 5,
    fileSizeBytes: 50000,
    uploadDate: '2026-10-01',
    status: 'ready',
    isDemonstrationData: false,
    persistenceStatus: 'firestore_saved',
    chunkCount: 2,
  };

  assert.equal(hasDocumentExtractableText(cloudMetaOnly), true);
  assert.equal(needsDocumentChunkHydration(cloudMetaOnly), true);

  const hydrated: DocumentRecord = {
    ...cloudMetaOnly,
    pages: [
      {
        pageNumber: 1,
        text: 'Snell law n1 sin(theta1) = n2 sin(theta2)',
        characterCount: 41,
        wordCount: 7,
        hasExtractableText: true,
      },
    ],
  };
  assert.equal(hasDocumentExtractableText(hydrated), true);
  assert.equal(needsDocumentChunkHydration(hydrated), false);

  const demoDoc: DocumentRecord = {
    ...cloudMetaOnly,
    isDemonstrationData: true,
    persistenceStatus: 'demonstration',
  };
  assert.equal(hasDocumentExtractableText(demoDoc), false);
  assert.equal(needsDocumentChunkHydration(demoDoc), false);
});
