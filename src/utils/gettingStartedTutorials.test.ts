import test from 'node:test';
import assert from 'node:assert/strict';
import type { DocumentRecord, FreeUsageLimits } from '../types/domain';
import {
  buildGettingStartedTutorials,
  countReadyExtractableDocuments,
  getAdjacentTutorialId,
  getCompletedTutorialsCount,
} from './gettingStartedTutorials';

const TEST_LIMITS: FreeUsageLimits = {
  planId: 'free-beta',
  planName: 'Public Beta Free Plan',
  maxMonthlyPdfUploads: 25,
  maxMonthlyGenerations: 30,
  maxMonthlyVerifications: 20,
  maxMonthlySummaries: 15,
  maxSummarySections: 8,
  maxSummaryOutputTokens: 8192,
  maxUploadFileSizeBytes: 25 * 1024 * 1024,
  maxObjQuestionsPerGeneration: 20,
  maxTheoryQuestionsPerGeneration: 10,
  maxSavedQuestionSets: 50,
  answersAndExplanationsIncluded: true,
  practiceModeIncluded: true,
  pdfExportIncluded: true,
  configurableByAdmin: false,
};

function makeDoc(overrides: Partial<DocumentRecord> = {}): DocumentRecord {
  return {
    id: 'doc-1',
    ownerId: 'user-1',
    name: 'Operating Systems Lecture 1',
    fileName: 'os-lecture-1.pdf',
    courseCode: 'CSC 301',
    courseName: 'Operating Systems',
    department: 'Computer Science',
    pageCount: 12,
    fileSizeBytes: 512000,
    uploadDate: '2026-11-01',
    status: 'ready',
    isDemonstrationData: false,
    pages: [
      {
        pageNumber: 1,
        text: 'Processes and threads overview with scheduling fundamentals.',
        characterCount: 61,
        wordCount: 8,
        hasExtractableText: true,
      },
    ],
    ...overrides,
  };
}

test('countReadyExtractableDocuments counts only non-demo ready documents with text', () => {
  const docs: DocumentRecord[] = [
    makeDoc({ id: 'ready-real' }),
    makeDoc({ id: 'demo-doc', isDemonstrationData: true }),
    makeDoc({ id: 'no-ocr', status: 'no_text_ocr_required', pages: [] }),
    makeDoc({
      id: 'empty-pages',
      pages: [
        {
          pageNumber: 1,
          text: '',
          characterCount: 0,
          wordCount: 0,
          hasExtractableText: false,
        },
      ],
    }),
  ];

  assert.equal(countReadyExtractableDocuments(docs), 1);
});

test('buildGettingStartedTutorials builds four core workflows reflecting configured limits', () => {
  const tutorials = buildGettingStartedTutorials(TEST_LIMITS, 0);

  assert.equal(tutorials.length, 4);
  assert.deepEqual(
    tutorials.map((t) => t.actionId),
    ['upload_pdf', 'generate_obj', 'generate_theory', 'generate_summary'],
  );

  const upload = tutorials[0];
  assert.equal(upload.requiresReadyPdf, false);
  assert.ok(upload.prerequisite.includes('25.0 MB'));
  assert.ok(upload.steps.length >= 4);

  const obj = tutorials[1];
  assert.equal(obj.requiresReadyPdf, true);
  assert.ok(obj.prerequisite.includes('Upload and extract a course PDF first'));
  assert.ok(obj.checklistNotes.some((n) => n.includes(String(TEST_LIMITS.maxObjQuestionsPerGeneration))));

  const theory = tutorials[2];
  assert.ok(
    theory.checklistNotes.some((n) =>
      n.includes(String(TEST_LIMITS.maxTheoryQuestionsPerGeneration)),
    ),
  );
});

test('buildGettingStartedTutorials reflects ready document count in prerequisite cue', () => {
  const oneReady = buildGettingStartedTutorials(TEST_LIMITS, 1);
  assert.equal(oneReady[1].prerequisite, '1 extracted PDF is ready in this session.');

  const multiReady = buildGettingStartedTutorials(TEST_LIMITS, 3);
  assert.equal(multiReady[2].prerequisite, '3 extracted PDFs are ready in this session.');
});

test('getAdjacentTutorialId navigates forward and backward safely within bounds', () => {
  const tutorials = buildGettingStartedTutorials(TEST_LIMITS, 1);

  assert.equal(getAdjacentTutorialId(tutorials, 'upload-course-pdf', 'prev'), null);
  assert.equal(
    getAdjacentTutorialId(tutorials, 'upload-course-pdf', 'next'),
    'generate-obj-questions',
  );
  assert.equal(
    getAdjacentTutorialId(tutorials, 'create-smart-summary', 'prev'),
    'generate-theory-questions',
  );
  assert.equal(getAdjacentTutorialId(tutorials, 'create-smart-summary', 'next'), null);
});

test('getCompletedTutorialsCount counts unique reviewed tutorials', () => {
  const tutorials = buildGettingStartedTutorials(TEST_LIMITS, 1);
  const completed = new Set(['upload-course-pdf', 'create-smart-summary'] as const);
  assert.equal(getCompletedTutorialsCount(tutorials, completed), 2);
});
