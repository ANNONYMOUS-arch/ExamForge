import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildIsolatedWorkspaceState,
  countNonDemoDocuments,
  countNonDemoQuestionSets,
  filterDocumentsForProfile,
  filterQuestionSetsForProfile,
  filterSummariesForProfile,
  getAccountScopeKey,
  hasDocumentExtractableText,
  needsDocumentChunkHydration,
} from './authIsolation';
import type { DocumentRecord, QuestionSet, SummaryRecord } from '../types/domain';

test('getAccountScopeKey and buildIsolatedWorkspaceState strictly separate Guest sessions and distinct Firebase UIDs', () => {
  assert.equal(getAccountScopeKey('guest', null), 'guest');
  assert.equal(getAccountScopeKey('guest', null, 'guest_alpha123'), 'guest:guest_alpha123');
  assert.equal(getAccountScopeKey('guest', null, 'guest_beta456'), 'guest:guest_beta456');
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

  const guestAlpha = buildIsolatedWorkspaceState('guest', null, 'guest_alpha123');
  const guestBeta = buildIsolatedWorkspaceState('guest', null, 'guest_beta456');
  assert.equal(guestAlpha.profile.isDemoAccount, true);
  assert.equal(guestAlpha.profile.id, 'guest_alpha123');
  assert.equal(guestBeta.profile.id, 'guest_beta456');
  assert.notEqual(guestAlpha.accountScopeKey, guestBeta.accountScopeKey);
  assert.ok(guestAlpha.documents.length > 0);
  assert.ok(guestAlpha.questionSets.length > 0);
  assert.ok(guestAlpha.summaries.length > 0);
  assert.equal(countNonDemoDocuments(guestAlpha.documents), 0);
  assert.equal(countNonDemoQuestionSets(guestAlpha.questionSets), 0);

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

test('filter helpers prevent demo records and cross-user/cross-guest documents, sets, and summaries from leaking', () => {
  const aliceProfile = buildIsolatedWorkspaceState('authenticated', {
    uid: 'uid-alice',
    email: 'alice@uni.edu',
    displayName: 'Alice',
    emailVerified: true,
  }).profile;
  const guestAlphaProfile = buildIsolatedWorkspaceState('guest', null, 'guest_alpha123').profile;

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
    {
      id: 'doc-guest-alpha',
      ownerId: 'guest_alpha123',
      name: 'Guest Alpha Doc',
      fileName: 'alpha.pdf',
      courseCode: 'CSC 201',
      courseName: 'Algorithms',
      department: 'CS',
      pageCount: 3,
      fileSizeBytes: 1200,
      uploadDate: '2026-10-01',
      status: 'ready',
      isDemonstrationData: false,
    },
    {
      id: 'doc-guest-beta',
      ownerId: 'guest_beta456',
      name: 'Guest Beta Doc',
      fileName: 'beta.pdf',
      courseCode: 'CSC 202',
      courseName: 'Systems',
      department: 'CS',
      pageCount: 3,
      fileSizeBytes: 1200,
      uploadDate: '2026-10-01',
      status: 'ready',
      isDemonstrationData: false,
    },
    {
      id: 'doc-demo-sample',
      ownerId: 'guest_beta456',
      name: 'Sample Preview Doc',
      fileName: 'sample.pdf',
      courseCode: 'CSC 100',
      courseName: 'Intro',
      department: 'CS',
      pageCount: 5,
      fileSizeBytes: 1000,
      uploadDate: '2026-10-01',
      status: 'preview_only',
      isDemonstrationData: true,
    },
  ];
  assert.deepEqual(
    filterDocumentsForProfile(docs, aliceProfile).map((d) => d.id),
    ['doc-alice'],
  );
  const alphaFilteredDocs = filterDocumentsForProfile(docs, guestAlphaProfile);
  assert.deepEqual(
    alphaFilteredDocs.map((d) => d.id),
    ['doc-guest-alpha', 'doc-demo-sample'],
  );
  assert.equal(countNonDemoDocuments(alphaFilteredDocs), 1);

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
      id: 'set-guest-alpha',
      ownerId: 'guest_alpha123',
      name: 'Alpha Set',
      courseCode: 'CSC 201',
      courseName: 'CS',
      documentId: 'doc-guest-alpha',
      sourceDocumentName: 'Guest Alpha Doc',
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
  const alphaFilteredSets = filterQuestionSetsForProfile(sets, guestAlphaProfile);
  assert.deepEqual(
    alphaFilteredSets.map((s) => s.id),
    ['set-guest-alpha', 'set-demo'],
  );
  assert.equal(countNonDemoQuestionSets(alphaFilteredSets), 1);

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
  assert.deepEqual(
    filterSummariesForProfile(summaries, guestAlphaProfile).map((s) => s.id),
    [],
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
