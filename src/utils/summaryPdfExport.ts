import type { SummaryRecord } from '../types/domain';
import {
  formatSummaryFormatLabel,
  formatSummaryLengthLabel,
} from './summaryStructure';

const PDF_SYMBOL_REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\u00A0/g, ' '],
  [/\u2026/g, '...'],
  [/\u2014|\u2013|\u2212/g, '-'],
  [/\u2018|\u2019|\u2032/g, "'"],
  [/\u201C|\u201D|\u2033/g, '"'],
  [/\u2022/g, '-'],
  [/\u00B7|\u22C5/g, '*'],
  [/\u2192|\u27F6/g, '->'],
  [/\u2190|\u27F5/g, '<-'],
  [/\u2194/g, '<->'],
  [/\u21D2/g, '=>'],
  [/\u21D4/g, '<=>'],
  [/\u2264/g, '<='],
  [/\u2265/g, '>='],
  [/\u2260/g, '!='],
  [/\u2248/g, '~='],
  [/\u2261/g, '==='],
  [/\u221D/g, 'propto'],
  [/\u221E/g, 'infinity'],
  [/\u00B1/g, '+/-'],
  [/\u00D7/g, 'x'],
  [/\u00F7/g, '/'],
  [/\u00B0/g, ' deg'],
  [/\u2202/g, 'd'],
  [/\u2207/g, 'nabla'],
  [/\u2211/g, 'SUM'],
  [/\u220F/g, 'PROD'],
  [/\u222B/g, 'INT'],
  [/\u2208/g, ' in '],
  [/\u2209/g, ' not in '],
  [/\u2282/g, ' subset '],
  [/\u2286/g, ' subseteq '],
  [/\u222A/g, ' U '],
  [/\u2229/g, ' intersect '],
  [/\u2200/g, 'forall '],
  [/\u2203/g, 'exists '],
  // Superscripts & Subscripts
  [/\u2070/g, '^0'],
  [/\u00B9/g, '^1'],
  [/\u00B2/g, '^2'],
  [/\u00B3/g, '^3'],
  [/\u2074/g, '^4'],
  [/\u2075/g, '^5'],
  [/\u2076/g, '^6'],
  [/\u2077/g, '^7'],
  [/\u2078/g, '^8'],
  [/\u2079/g, '^9'],
  [/\u207A/g, '^+'],
  [/\u207B/g, '^-'],
  [/\u207F/g, '^n'],
  [/\u2080/g, '_0'],
  [/\u2081/g, '_1'],
  [/\u2082/g, '_2'],
  [/\u2083/g, '_3'],
  [/\u2084/g, '_4'],
  [/\u2085/g, '_5'],
  [/\u2086/g, '_6'],
  [/\u2087/g, '_7'],
  [/\u2088/g, '_8'],
  [/\u2089/g, '_9'],
  // Greek Lowercase
  [/\u03B1/g, 'alpha'],
  [/\u03B2/g, 'beta'],
  [/\u03B3/g, 'gamma'],
  [/\u03B4/g, 'delta'],
  [/\u03B5|\u03F5/g, 'epsilon'],
  [/\u03B6/g, 'zeta'],
  [/\u03B7/g, 'eta'],
  [/\u03B8|\u03D1/g, 'theta'],
  [/\u03B9/g, 'iota'],
  [/\u03BA/g, 'kappa'],
  [/\u03BB/g, 'lambda'],
  [/\u03BC/g, 'mu'],
  [/\u03BD/g, 'nu'],
  [/\u03BE/g, 'xi'],
  [/\u03C0/g, 'pi'],
  [/\u03C1/g, 'rho'],
  [/\u03C3|\u03C2/g, 'sigma'],
  [/\u03C4/g, 'tau'],
  [/\u03C5/g, 'upsilon'],
  [/\u03C6|\u03D5/g, 'phi'],
  [/\u03C7/g, 'chi'],
  [/\u03C8/g, 'psi'],
  [/\u03C9/g, 'omega'],
  // Greek Uppercase
  [/\u0393/g, 'Gamma'],
  [/\u0394/g, 'Delta'],
  [/\u0398/g, 'Theta'],
  [/\u039B/g, 'Lambda'],
  [/\u039E/g, 'Xi'],
  [/\u03A0/g, 'Pi'],
  [/\u03A3/g, 'Sigma'],
  [/\u03A6/g, 'Phi'],
  [/\u03A8/g, 'Psi'],
  [/\u03A9/g, 'Omega'],
  // Square root after Greek/superscript replacement so √θ -> sqrt(theta) cleanly
  [/\u221A\s*\(/g, 'sqrt('],
  [/\u221A([A-Za-z0-9_^]+)/g, 'sqrt($1)'],
  [/\u221A/g, 'sqrt'],
];

export function normalizePdfAscii(input: string): string {
  let out = input;
  for (const [pattern, replacement] of PDF_SYMBOL_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  out = out.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  // Preserve visibility of any remaining unmapped symbol rather than erasing it to whitespace
  return out.replace(/[^\x20-\x7E\n]/g, '[?]');
}

function escapePdfLiteral(text: string): string {
  return normalizePdfAscii(text)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

interface PdfLine {
  text: string;
  font: 'F1' | 'F2' | 'F3';
  size: number;
  spaceBefore?: number;
  keepWithNext?: boolean;
}

function wrapText(text: string, maxChars: number): string[] {
  const clean = normalizePdfAscii(text).replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const safeMax = Math.max(20, maxChars);
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= safeMax) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function formatPageCiteSuffix(pageNumbers: number[]): string {
  return pageNumbers.length > 0 ? ` (p. ${pageNumbers.join(', ')})` : '';
}

export function formatSummaryForClipboard(summary: SummaryRecord): string {
  const lines: string[] = [
    `${summary.title}`,
    `Course: ${summary.courseCode} — ${summary.courseName}`,
    `Source PDF: ${summary.sourceDocumentName}`,
    `Format: ${formatSummaryFormatLabel(summary.format)} (${formatSummaryLengthLabel(summary.length)})`,
    `Storage: ${summary.isDemonstrationData ? 'Demo Summary' : 'Session Only (Not Saved Permanently)'}`,
    `Generated: ${summary.createdAt}`,
    '',
    '=== OVERVIEW ===',
    `Main Subject: ${summary.consolidation.mainSubject}`,
    summary.consolidation.overview,
  ];

  if (summary.metadata.warnings.length > 0) {
    lines.push('', 'Coverage & Formula Audit Notes:');
    for (const warning of summary.metadata.warnings) {
      lines.push(`- ${warning}`);
    }
  }

  if (summary.consolidation.centralIdeas.length > 0) {
    lines.push('', 'Central Ideas:');
    for (const idea of summary.consolidation.centralIdeas) {
      lines.push(`- ${idea}`);
    }
  }

  if (summary.consolidation.conceptRelationships.length > 0) {
    lines.push('', 'Relationships Between Concepts:');
    for (const rel of summary.consolidation.conceptRelationships) {
      lines.push(`- ${rel}`);
    }
  }

  for (const section of summary.sections) {
    const pagesLabel =
      section.pageNumbers.length > 0 ? `Pages ${section.pageNumbers.join(', ')}` : 'No cited pages';
    lines.push('', `=== ${section.originalHeading} (${pagesLabel}) ===`);
    if (section.statusNote) {
      lines.push(`Status note: ${section.statusNote}`);
    }
    if (section.sectionOverview) {
      lines.push(section.sectionOverview);
    }
    if (section.importantExplanations.length > 0) {
      lines.push('', 'Source-Grounded Explanations:');
      for (const exp of section.importantExplanations) {
        lines.push(`* ${exp}`);
      }
    }
    if (section.explanatoryWordingNotes.length > 0) {
      lines.push('', 'Clarified / Explanatory Notes:');
      for (const note of section.explanatoryWordingNotes) {
        lines.push(`* ${note}`);
      }
    }
    if (section.definitions.length > 0) {
      lines.push('', 'Definitions:');
      for (const def of section.definitions) {
        lines.push(`- ${def.term}${formatPageCiteSuffix(def.pageNumbers)}: ${def.definition}`);
      }
    }
    if (section.formulas.length > 0) {
      lines.push('', 'Formulas & Equations:');
      for (const f of section.formulas) {
        lines.push(
          `- ${f.name}${formatPageCiteSuffix(f.pageNumbers)}: ${f.expression}${f.meaning ? ` (${f.meaning})` : ''}`,
        );
      }
    }
    if (section.processes.length > 0) {
      lines.push('', 'Key Processes:');
      for (const proc of section.processes) {
        lines.push(`- ${proc.title}${formatPageCiteSuffix(proc.pageNumbers)}:`);
        proc.steps.forEach((step, idx) => {
          lines.push(`  ${idx + 1}. ${step}`);
        });
      }
    }
    if (section.comparisons.length > 0) {
      lines.push('', 'Concept Comparisons:');
      for (const comp of section.comparisons) {
        lines.push(`- ${comp.topic}${formatPageCiteSuffix(comp.pageNumbers)}: ${comp.comparisonSummary}`);
      }
    }
    if (section.examples.length > 0) {
      lines.push('', 'Examples:');
      for (const ex of section.examples) {
        const tag = ex.isIllustrative
          ? '[Illustrative Example]'
          : `[Source Example${ex.pageNumbers.length > 0 ? ` · p. ${ex.pageNumbers.join(', ')}` : ''}]`;
        lines.push(`- ${tag} ${ex.title}: ${ex.description}`);
      }
    }
    if (section.keyPoints.length > 0) {
      lines.push('', 'Key Points:');
      for (const pt of section.keyPoints) {
        lines.push(`- ${pt}`);
      }
    }
    if (section.sourceEvidenceExcerpts.length > 0) {
      lines.push('', `Source Evidence Excerpts (${section.sourceDocumentName}):`);
      for (const excerpt of section.sourceEvidenceExcerpts) {
        lines.push(`  "${excerpt}"`);
      }
    }
  }

  if (summary.consolidation.majorConclusions.length > 0) {
    lines.push('', '=== MAJOR CONCLUSIONS ===');
    for (const conc of summary.consolidation.majorConclusions) {
      lines.push(`- ${conc}`);
    }
  }

  if (summary.consolidation.revisionPoints.length > 0) {
    lines.push('', '=== KEY REVISION CHECKLIST ===');
    for (const rev of summary.consolidation.revisionPoints) {
      lines.push(`- ${rev}`);
    }
  }

  return lines.join('\n');
}

function buildLinesForPdf(summary: SummaryRecord): PdfLine[] {
  const out: PdfLine[] = [];
  const pushWrapped = (
    text: string,
    font: 'F1' | 'F2' | 'F3',
    size: number,
    maxChars: number,
    prefix = '',
    firstSpaceBefore = 0,
    keepWithNext = false,
  ) => {
    const wrapped = wrapText(text, maxChars - prefix.length);
    wrapped.forEach((line, idx) => {
      out.push({
        text: `${idx === 0 ? prefix : ' '.repeat(prefix.length)}${line}`,
        font,
        size,
        spaceBefore: idx === 0 ? firstSpaceBefore : 0,
        keepWithNext: keepWithNext && idx === wrapped.length - 1,
      });
    });
  };

  pushWrapped(summary.title, 'F2', 16, 62, '', 0, true);
  pushWrapped(
    `${summary.courseCode} - ${summary.courseName} | ${formatSummaryFormatLabel(summary.format)} (${formatSummaryLengthLabel(summary.length)})`,
    'F1',
    10,
    86,
    '',
    4,
  );
  pushWrapped(
    `Source: ${summary.sourceDocumentName} | Generated: ${summary.createdAt.slice(0, 10)} | ${summary.isDemonstrationData ? 'Demo Summary' : 'Session Only'}`,
    'F1',
    9,
    90,
    '',
    2,
  );

  if (summary.metadata.warnings.length > 0) {
    pushWrapped('Coverage & Formula Audit Notes:', 'F2', 10, 84, '', 8, true);
    for (const warning of summary.metadata.warnings) {
      pushWrapped(warning, 'F1', 9.5, 86, '- ', 2);
    }
  }

  pushWrapped('Overview & Central Ideas', 'F2', 13, 72, '', 14, true);
  pushWrapped(`Main Subject: ${summary.consolidation.mainSubject}`, 'F2', 10.5, 84, '', 4);
  pushWrapped(summary.consolidation.overview, 'F1', 10.5, 86, '', 4);

  if (summary.consolidation.centralIdeas.length > 0) {
    pushWrapped('Central Ideas', 'F2', 10.5, 82, '', 6, true);
    for (const idea of summary.consolidation.centralIdeas) {
      pushWrapped(idea, 'F1', 10, 86, '- ', 2);
    }
  }

  if (summary.consolidation.conceptRelationships.length > 0) {
    pushWrapped('Relationships Between Concepts', 'F2', 10.5, 82, '', 6, true);
    for (const rel of summary.consolidation.conceptRelationships) {
      pushWrapped(rel, 'F1', 10, 86, '* ', 2);
    }
  }

  for (const section of summary.sections) {
    const pageInfo =
      section.pageNumbers.length > 0 ? `Pages ${section.pageNumbers.join(', ')}` : 'Pages unavailable';
    pushWrapped(`${section.originalHeading} (${pageInfo})`, 'F2', 12, 74, '', 12, true);

    if (section.statusNote) {
      pushWrapped(`Note: ${section.statusNote}`, 'F1', 9.5, 88, '', 3);
    }
    if (section.sectionOverview) {
      pushWrapped(section.sectionOverview, 'F1', 10.5, 86, '', 4);
    }
    if (section.importantExplanations.length > 0) {
      pushWrapped('Source-Supported Explanations', 'F2', 10, 84, '', 6, true);
      for (const exp of section.importantExplanations) {
        pushWrapped(exp, 'F1', 10, 86, '- ', 2);
      }
    }
    if (section.explanatoryWordingNotes.length > 0) {
      pushWrapped('Clarified Explanatory Notes', 'F2', 10, 84, '', 6, true);
      for (const note of section.explanatoryWordingNotes) {
        pushWrapped(note, 'F1', 9.5, 86, '* ', 2);
      }
    }
    if (section.definitions.length > 0) {
      pushWrapped('Key Definitions', 'F2', 10, 84, '', 6, true);
      for (const def of section.definitions) {
        pushWrapped(
          `${def.term}${formatPageCiteSuffix(def.pageNumbers)}: ${def.definition}`,
          'F1',
          10,
          86,
          'Def: ',
          2,
        );
      }
    }
    if (section.formulas.length > 0) {
      pushWrapped('Formulas & Equations', 'F2', 10, 84, '', 6, true);
      for (const formula of section.formulas) {
        pushWrapped(
          `${formula.name}${formatPageCiteSuffix(formula.pageNumbers)}: ${formula.expression}`,
          'F3',
          9.5,
          82,
          'Eq: ',
          3,
        );
        if (formula.meaning) {
          pushWrapped(`Meaning: ${formula.meaning}`, 'F1', 9.5, 86, '    ', 1);
        }
      }
    }
    if (section.processes.length > 0) {
      pushWrapped('Key Processes', 'F2', 10, 84, '', 6, true);
      for (const proc of section.processes) {
        pushWrapped(`${proc.title}${formatPageCiteSuffix(proc.pageNumbers)}`, 'F2', 10, 84, '- ', 3, true);
        proc.steps.forEach((step, idx) => {
          pushWrapped(step, 'F1', 9.5, 86, `  ${idx + 1}. `, 1);
        });
      }
    }
    if (section.comparisons.length > 0) {
      pushWrapped('Concept Comparisons', 'F2', 10, 84, '', 6, true);
      for (const comp of section.comparisons) {
        pushWrapped(
          `${comp.topic}${formatPageCiteSuffix(comp.pageNumbers)}: ${comp.comparisonSummary}`,
          'F1',
          10,
          86,
          '- ',
          2,
        );
      }
    }
    if (section.examples.length > 0) {
      pushWrapped('Examples', 'F2', 10, 84, '', 6, true);
      for (const ex of section.examples) {
        const label = ex.isIllustrative
          ? '[Illustrative] '
          : `[Source${ex.pageNumbers.length > 0 ? ` · p. ${ex.pageNumbers.join(', ')}` : ''}] `;
        pushWrapped(`${label}${ex.title}: ${ex.description}`, 'F1', 10, 86, '- ', 2);
      }
    }
    if (section.keyPoints.length > 0) {
      pushWrapped('Section Key Points', 'F2', 10, 84, '', 6, true);
      for (const pt of section.keyPoints) {
        pushWrapped(pt, 'F1', 10, 86, '- ', 2);
      }
    }
    if (section.sourceEvidenceExcerpts.length > 0) {
      pushWrapped(`Verified Source Evidence (${section.sourceDocumentName})`, 'F2', 9.5, 84, '', 6, true);
      for (const excerpt of section.sourceEvidenceExcerpts) {
        pushWrapped(`"${excerpt}"`, 'F1', 9, 88, '  ', 2);
      }
    }
  }

  if (summary.consolidation.majorConclusions.length > 0) {
    pushWrapped('Major Conclusions', 'F2', 12, 74, '', 12, true);
    for (const conclusion of summary.consolidation.majorConclusions) {
      pushWrapped(conclusion, 'F1', 10, 86, '- ', 2);
    }
  }

  if (summary.consolidation.revisionPoints.length > 0) {
    pushWrapped('Key Revision Checklist', 'F2', 12, 74, '', 12, true);
    for (const rev of summary.consolidation.revisionPoints) {
      pushWrapped(rev, 'F1', 10, 86, '- ', 2);
    }
  }

  return out;
}

/**
 * Pure TypeScript PDF 1.4 document builder for ExamForge Smart PDF Summaries.
 * Produces a valid multi-page PDF byte stream using built-in Helvetica & Courier Type1 fonts.
 */
export function buildSummaryPdfBytes(summary: SummaryRecord): Uint8Array {
  const lines = buildLinesForPdf(summary);

  const pageWidth = 612;
  const pageHeight = 792;
  const marginX = 52;
  const topY = 742;
  const bottomY = 56;

  const pages: string[][] = [];
  let currentCommands: string[] = [];
  let cursorY = topY;

  const flushPage = () => {
    if (currentCommands.length > 0) {
      pages.push(currentCommands);
      currentCommands = [];
    }
    cursorY = topY;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineHeight = Math.round(line.size * 1.42);
    const spaceBefore = line.spaceBefore ?? 0;
    const nextLine = lines[i + 1];
    const extraLookahead =
      line.keepWithNext && nextLine
        ? (nextLine.spaceBefore ?? 0) + Math.round(nextLine.size * 1.42)
        : 0;

    if (
      cursorY - spaceBefore - lineHeight - extraLookahead < bottomY &&
      currentCommands.length > 0
    ) {
      flushPage();
    }

    cursorY -= spaceBefore;
    currentCommands.push(
      `BT /${line.font} ${line.size} Tf ${marginX} ${cursorY} Td (${escapePdfLiteral(line.text)}) Tj ET`,
    );
    cursorY -= lineHeight;
  }

  flushPage();
  if (pages.length === 0) {
    pages.push([`BT /F1 11 Tf ${marginX} ${topY} Td (${escapePdfLiteral(summary.title)}) Tj ET`]);
  }

  // Add subtle footer with ExamForge branding & page index on every page
  const totalPages = pages.length;
  const contentStreams = pages.map((cmds, idx) => {
    const footer = `BT /F1 8.5 Tf ${marginX} 32 Td (${escapePdfLiteral(
      `ExamForge Smart Summary | ${summary.courseCode} | Page ${idx + 1} of ${totalPages}`,
    )}) Tj ET`;
    return [...cmds, footer].join('\n');
  });

  // Object allocation:
  // 1: Catalog, 2: Pages, 3: F1 Helvetica, 4: F2 Helvetica-Bold, 5: F3 Courier
  // 6..(6 + N*2 - 1): Page + Content pairs
  const objects: string[] = [];
  const pageObjectIds: number[] = [];

  for (let i = 0; i < totalPages; i += 1) {
    pageObjectIds.push(6 + i * 2);
  }

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${totalPages} >>\nendobj\n`,
  );
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n');
  objects.push('5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n');

  for (let i = 0; i < totalPages; i += 1) {
    const pageObjId = 6 + i * 2;
    const contentObjId = pageObjId + 1;
    const stream = contentStreams[i];
    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`,
    );
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }

  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return new TextEncoder().encode(pdf);
}

export function buildSummaryPdfFileName(summary: SummaryRecord): string {
  const safeCourse = summary.courseCode.replace(/[^a-zA-Z0-9_-]+/g, '_');
  const safeFormat = summary.format.replace(/[^a-zA-Z0-9_-]+/g, '_');
  return `${safeCourse}_${safeFormat}_Summary.pdf`;
}

export function downloadSummaryAsPdf(summary: SummaryRecord): void {
  const bytes = buildSummaryPdfBytes(summary);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = buildSummaryPdfFileName(summary);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
