import test from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_SUMMARIES } from '../data/demoData';
import {
  buildSummaryPdfBytes,
  buildSummaryPdfFileName,
  formatSummaryForClipboard,
  normalizePdfAscii,
} from './summaryPdfExport';
import type { SummaryRecord } from '../types/domain';

test('buildSummaryPdfBytes exports valid multi-section PDF 1.4 bytes containing title, formulas, processes, comparisons, excerpts, and EOF', () => {
  const sample = DEMO_SUMMARIES[0];
  const bytes = buildSummaryPdfBytes(sample);
  const text = new TextDecoder('latin1').decode(bytes);

  assert.ok(bytes.byteLength > 1000);
  assert.ok(text.startsWith('%PDF-1.4\n'), 'Must start with %PDF-1.4 header');
  assert.ok(text.includes('/Type /Catalog'), 'Must include PDF Catalog');
  assert.ok(text.includes('/Type /Page'), 'Must include Page objects');
  assert.ok(text.includes('xref\n'), 'Must include xref table');
  assert.ok(text.trimEnd().endsWith('%%EOF'), 'Must terminate cleanly with %%EOF');
  assert.ok(text.includes('CSC 301'), 'Must contain course code');
  assert.ok(text.includes('tau_'), 'Must include preserved formula expression');
  assert.ok(text.includes('Round Robin Dispatch Cycle'), 'Must include processes');
  assert.ok(text.includes('SJF vs. Round Robin'), 'Must include comparisons');
  assert.ok(text.includes('Clarified Explanatory Notes'), 'Must include explanatory wording notes');
  assert.ok(text.includes('Verified Source Evidence'), 'Must include source evidence excerpts');
  assert.ok(text.includes('Turnaround Time \\(p. 2\\)'), 'Must include per-item page references');
});

test('normalizePdfAscii and buildSummaryPdfBytes preserve Greek and mathematical symbols without blanking', () => {
  const expr = 'v = α·x² + β·y³ − √(θ ∝ λ/μ) ± Δ ≤ γ ≥ π ≠ ∞';
  const normalized = normalizePdfAscii(expr);

  assert.ok(normalized.includes('alpha'), 'Must preserve alpha');
  assert.ok(normalized.includes('beta'), 'Must preserve beta');
  assert.ok(normalized.includes('theta'), 'Must preserve theta');
  assert.ok(normalized.includes('sqrt'), 'Must preserve square root');
  assert.ok(normalized.includes('propto'), 'Must preserve proportionality');
  assert.ok(normalized.includes('^2'), 'Must preserve squared superscript');
  assert.ok(normalized.includes('^3'), 'Must preserve cubed superscript');
  assert.ok(normalized.includes('Delta'), 'Must preserve Delta');
  assert.ok(!normalized.includes('  '), 'Must not blank out symbols into empty spaces');

  const mathSummary: SummaryRecord = {
    ...DEMO_SUMMARIES[0],
    sections: [
      {
        ...DEMO_SUMMARIES[0].sections[0],
        formulas: [
          {
            name: 'Angular Dispersion Law',
            expression: 'theta_c = alpha^2 + beta^3 + sqrt(theta) propto x; raw: α β θ √ ∝ x² y³',
            meaning: 'Relates α, β, and θ with √ and ∝ scaling in x² and y³.',
            pageNumbers: [3, 4],
            preservedFromSource: true,
          },
        ],
        processes: [
          {
            title: 'Calibration Steps',
            steps: ['Measure θ at baseline', 'Compute α² + β³'],
            pageNumbers: [4],
          },
        ],
        comparisons: [
          {
            topic: 'Quadratic vs Cubic Scaling',
            comparisonSummary: 'x² grows slower than y³ beyond unity.',
            pageNumbers: [4],
          },
        ],
        sourceEvidenceExcerpts: ['For large angles, √θ ∝ α² + β³ holds within 1%.'],
      },
    ],
  };

  const pdfText = new TextDecoder('latin1').decode(buildSummaryPdfBytes(mathSummary));
  assert.ok(pdfText.includes('alpha'), 'PDF must contain alpha');
  assert.ok(pdfText.includes('beta'), 'PDF must contain beta');
  assert.ok(pdfText.includes('theta'), 'PDF must contain theta');
  assert.ok(pdfText.includes('sqrt'), 'PDF must contain sqrt');
  assert.ok(pdfText.includes('propto'), 'PDF must contain propto');
  assert.ok(pdfText.includes('x^2'), 'PDF must contain ^2');
  assert.ok(pdfText.includes('y^3'), 'PDF must contain ^3');
  assert.ok(pdfText.includes('Calibration Steps \\(p. 4\\)'), 'PDF must include process with page');
  assert.ok(pdfText.includes('Quadratic vs Cubic Scaling \\(p. 4\\)'), 'PDF must include comparison with page');
  assert.ok(pdfText.includes('sqrt\\(theta\\) propto'), 'PDF must preserve source excerpt symbols');
});

test('formatSummaryForClipboard and buildSummaryPdfFileName include all sections, processes, comparisons, notes, pages, and excerpts', () => {
  const sample = DEMO_SUMMARIES[0];
  const clipboard = formatSummaryForClipboard(sample);
  const fileName = buildSummaryPdfFileName(sample);

  assert.equal(fileName, 'CSC_301_chapter_by_chapter_Summary.pdf');
  assert.ok(clipboard.includes('=== OVERVIEW ==='));
  assert.ok(clipboard.includes('tau_(n+1) = alpha * t_n + (1 - alpha) * tau_n'));
  assert.ok(clipboard.includes('Key Processes:'));
  assert.ok(clipboard.includes('Round Robin Dispatch Cycle (p. 7):'));
  assert.ok(clipboard.includes('Concept Comparisons:'));
  assert.ok(clipboard.includes('SJF vs. Round Robin (p. 4, 7, 8):'));
  assert.ok(clipboard.includes('Clarified / Explanatory Notes:'));
  assert.ok(clipboard.includes('Turnaround Time (p. 2):'));
  assert.ok(clipboard.includes('Source Evidence Excerpts'));
  assert.ok(clipboard.includes('[Illustrative Example]'));
  assert.ok(clipboard.includes('=== KEY REVISION CHECKLIST ==='));
});
