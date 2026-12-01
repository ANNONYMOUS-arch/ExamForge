import type { DocumentRecord, FreeUsageLimits } from '../types/domain';
import { formatFileSize } from './formatters';

export type TutorialActionId =
  | 'upload_pdf'
  | 'generate_obj'
  | 'generate_theory'
  | 'generate_summary';

export type TutorialId =
  | 'upload-course-pdf'
  | 'generate-obj-questions'
  | 'generate-theory-questions'
  | 'create-smart-summary';

export interface TutorialStep {
  stepNumber: number;
  title: string;
  description: string;
  tip?: string;
}

export interface GettingStartedTutorial {
  id: TutorialId;
  indexLabel: string;
  title: string;
  shortDescription: string;
  estimatedTime: string;
  prerequisite: string;
  requiresReadyPdf: boolean;
  actionId: TutorialActionId;
  actionLabel: string;
  secondaryActionLabel?: string;
  secondaryRoute?: '/documents' | '/library' | '/summaries';
  overview: string;
  steps: TutorialStep[];
  checklistNotes: string[];
}

export function countReadyExtractableDocuments(documents: DocumentRecord[]): number {
  return documents.filter(
    (doc) =>
      doc.status === 'ready' &&
      !doc.isDemonstrationData &&
      Array.isArray(doc.pages) &&
      doc.pages.some((page) => page.hasExtractableText),
  ).length;
}

export function buildGettingStartedTutorials(
  limits: FreeUsageLimits,
  readyDocumentCount: number,
): GettingStartedTutorial[] {
  const maxFileSizeLabel = formatFileSize(limits.maxUploadFileSizeBytes);
  const readyDocsNote =
    readyDocumentCount > 0
      ? `${readyDocumentCount} extracted ${readyDocumentCount === 1 ? 'PDF is' : 'PDFs are'} ready in this session.`
      : 'Upload and extract a course PDF first to unlock generation.';

  return [
    {
      id: 'upload-course-pdf',
      indexLabel: '01',
      title: 'Upload & Extract a Course PDF',
      shortDescription:
        'Import lecture slides or handouts and extract page-numbered study text locally in your browser.',
      estimatedTime: '1 min read',
      prerequisite: `Text-based PDF up to ${maxFileSizeLabel}`,
      requiresReadyPdf: false,
      actionId: 'upload_pdf',
      actionLabel: 'Open PDF Uploader',
      secondaryActionLabel: 'View PDF Documents',
      secondaryRoute: '/documents',
      overview:
        'ExamForge extracts multi-page text locally using PDF.js so every generated question and summary cites exact physical page numbers from your course material.',
      steps: [
        {
          stepNumber: 1,
          title: 'Open the Upload & Extract dialog',
          description:
            'Click Upload PDF from the Dashboard header or open PDF Documents from the navigation menu.',
        },
        {
          stepNumber: 2,
          title: 'Choose a selectable-text PDF file',
          description: `Select a .pdf document up to ${maxFileSizeLabel}. Course code, course name, and document title can be filled in automatically or customized before extraction.`,
          tip: 'PDFs created from scanned images without an embedded text layer cannot be extracted locally and will be flagged for external OCR.',
        },
        {
          stepNumber: 3,
          title: 'Wait for page-by-page extraction',
          description:
            'PDF.js reads each page, normalizes paragraph spacing, and records page counts and character totals so generation prompts stay grounded.',
        },
        {
          stepNumber: 4,
          title: 'Inspect extracted pages',
          description:
            'Once marked Ready, review extracted page text inside PDF Documents or launch OBJ, Theory, or Smart Summary generation right away.',
        },
      ],
      checklistNotes: [
        `Monthly public beta upload allowance: ${limits.maxMonthlyPdfUploads} PDFs.`,
        'Uploaded files and extracted pages stay in the active browser session only.',
      ],
    },
    {
      id: 'generate-obj-questions',
      indexLabel: '02',
      title: 'Generate Objective (OBJ) Questions',
      shortDescription:
        'Create four-option (A–D) multiple-choice practice sets with explanations and page citations.',
      estimatedTime: '2 min read',
      prerequisite: readyDocsNote,
      requiresReadyPdf: true,
      actionId: 'generate_obj',
      actionLabel: 'Open OBJ Generator',
      secondaryActionLabel: 'Open Question Library',
      secondaryRoute: '/library',
      overview:
        'Turn extracted lecture pages into structured four-option multiple-choice sets tailored by question count, difficulty, and cognitive style.',
      steps: [
        {
          stepNumber: 1,
          title: 'Select an extracted course PDF',
          description:
            'Open Generate OBJ and choose one of your Ready uploaded documents from the source selector.',
        },
        {
          stepNumber: 2,
          title: 'Configure count, difficulty, and style',
          description: `Pick up to ${limits.maxObjQuestionsPerGeneration} questions per request (5, 10, 15, or 20), choose Easy, Medium, Hard, or Mixed difficulty, and set style to Recall, Understanding, Application, or Mixed.`,
        },
        {
          stepNumber: 3,
          title: 'Run grounded generation',
          description:
            'ExamForge verifies each generated item against extracted PDF pages so explanations, distractors, and [PAGE N] references stay anchored to your material.',
          tip: 'Failed or upstream-interrupted attempts automatically release your monthly generation allowance.',
        },
        {
          stepNumber: 4,
          title: 'Practice & verify answers in the Library',
          description:
            'Launch Exam Practice Mode immediately or open the set in Question Library to run source-page Answer Verification on individual items.',
        },
      ],
      checklistNotes: [
        `Up to ${limits.maxObjQuestionsPerGeneration} OBJ questions per generation request.`,
        'Includes options A–D, answer keys, explanations, and source page citations.',
      ],
    },
    {
      id: 'generate-theory-questions',
      indexLabel: '03',
      title: 'Generate Theory & Essay Questions',
      shortDescription:
        'Build short-answer, multi-part (a/b/c), and essay exam prompts with marking guides.',
      estimatedTime: '2 min read',
      prerequisite: readyDocsNote,
      requiresReadyPdf: true,
      actionId: 'generate_theory',
      actionLabel: 'Open Theory Generator',
      secondaryActionLabel: 'Open Question Library',
      secondaryRoute: '/library',
      overview:
        'Produce university-style theory questions complete with model answers, key marking points, mark breakdowns, and page citations.',
      steps: [
        {
          stepNumber: 1,
          title: 'Pick a source PDF and theory format',
          description:
            'Choose Short Answer, Structured Theory with (a)/(b)/(c) subsections, Essay, or Mixed across all three formats.',
        },
        {
          stepNumber: 2,
          title: 'Set count, difficulty, and optional Topic Focus',
          description: `Select up to ${limits.maxTheoryQuestionsPerGeneration} questions (1, 3, 5, or 10), choose automatic or fixed marks per question, and optionally pick a detected section heading or type a specific Topic Focus.`,
          tip: 'Use Topic Focus when revising a single chapter or concept from a larger handout.',
        },
        {
          stepNumber: 3,
          title: 'Review model answers & marking guides',
          description:
            'Each verified question lists expected marking criteria, point allocations, and the exact PDF pages supporting the model answer.',
        },
        {
          stepNumber: 4,
          title: 'Verify any flagged items',
          description:
            'Open your saved set in Question Library to inspect grounding status or trigger Answer Verification against extracted source pages.',
        },
      ],
      checklistNotes: [
        `Up to ${limits.maxTheoryQuestionsPerGeneration} theory questions per generation request.`,
        'PDFs with dense explanatory prose work best for structured and essay prompts.',
      ],
    },
    {
      id: 'create-smart-summary',
      indexLabel: '04',
      title: 'Create Smart PDF Summaries & Export',
      shortDescription:
        'Condense long PDFs into structured study guides, revision notes, formulas, and printable PDFs.',
      estimatedTime: '2 min read',
      prerequisite: readyDocsNote,
      requiresReadyPdf: true,
      actionId: 'generate_summary',
      actionLabel: 'Open Smart Summary',
      secondaryActionLabel: 'Open Summary Library',
      secondaryRoute: '/summaries',
      overview:
        'Synthesize lengthy lecture handouts into organized study notes with preserved formulas, definitions, worked examples, and clean print-ready PDF export.',
      steps: [
        {
          stepNumber: 1,
          title: 'Select your PDF and summary format',
          description:
            'Open Smart Summary and pick Quick Summary, Detailed Summary, Chapter-by-Chapter Summary, Revision Notes, or Simplified Explanation.',
        },
        {
          stepNumber: 2,
          title: 'Target the full PDF or one section',
          description:
            'Choose Short, Medium, or Detailed length, target all detected sections or a single chapter, and toggle Definitions, Formulas, Examples, and Revision Points.',
        },
        {
          stepNumber: 3,
          title: 'Track multi-stage pipeline progress',
          description:
            'Watch live progress through Document Analysis, Section Summarisation, Consolidation, and Final Validation while formulas and page links are checked.',
        },
        {
          stepNumber: 4,
          title: 'Read, navigate chapters, and export PDF',
          description:
            'Open the summary in Smart PDF Summaries to jump between detected headings or print/save a clean formatted PDF copy.',
        },
      ],
      checklistNotes: [
        `Processes up to ${limits.maxSummarySections} detected sections per summary.`,
        'Includes clean print stylesheet formatting for saving as PDF.',
      ],
    },
  ];
}

export function getAdjacentTutorialId(
  tutorials: GettingStartedTutorial[],
  currentId: TutorialId,
  direction: 'next' | 'prev',
): TutorialId | null {
  const index = tutorials.findIndex((item) => item.id === currentId);
  if (index === -1) return null;
  const targetIndex = direction === 'next' ? index + 1 : index - 1;
  return tutorials[targetIndex]?.id ?? null;
}

export function getCompletedTutorialsCount(
  tutorials: GettingStartedTutorial[],
  completedIds: ReadonlySet<TutorialId>,
): number {
  return tutorials.filter((tutorial) => completedIds.has(tutorial.id)).length;
}
