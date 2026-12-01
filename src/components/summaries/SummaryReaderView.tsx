import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  List,
  Printer,
  ShieldCheck,
} from 'lucide-react';
import type { DocumentRecord, SummaryRecord } from '../../types/domain';
import { formatAcademicDate } from '../../utils/formatters';
import {
  downloadSummaryAsPdf,
  formatSummaryForClipboard,
} from '../../utils/summaryPdfExport';
import {
  computeReadingProgressPercent,
  getReaderTypographyClasses,
  getStoredReaderFontSize,
  READER_FONT_SIZE_LABELS,
  resolveActiveTocAnchor,
  saveReaderFontSize,
  type ReaderFontSize,
} from '../../utils/summaryReader';
import {
  formatSummaryFormatLabel,
  formatSummaryLengthLabel,
} from '../../utils/summaryStructure';

interface SummaryReaderViewProps {
  summary: SummaryRecord;
  sourceDocument: DocumentRecord | null;
  onBackToLibrary: () => void;
}

export const SummaryReaderView: React.FC<SummaryReaderViewProps> = ({
  summary,
  sourceDocument,
  onBackToLibrary,
}) => {
  const [fontSize, setFontSize] = useState<ReaderFontSize>(() => getStoredReaderFontSize());
  const [readingProgress, setReadingProgress] = useState<number>(0);
  const [activeAnchor, setActiveAnchor] = useState<string>('summary-overview');
  const [copied, setCopied] = useState(false);
  const [expandedEvidenceIds, setExpandedEvidenceIds] = useState<Record<string, boolean>>({});
  const [mobileTocOpen, setMobileTocOpen] = useState(false);

  const pageTextByNumber = useMemo(() => {
    const map = new Map<number, string>();
    for (const p of sourceDocument?.pages ?? []) {
      map.set(p.pageNumber, p.text);
    }
    return map;
  }, [sourceDocument]);

  const tocAnchorIds = useMemo(() => {
    const ids = ['summary-overview', ...summary.sections.map((s) => `summary-sec-${s.sectionId}`)];
    if (summary.consolidation.majorConclusions.length > 0) {
      ids.push('summary-conclusions');
    }
    if (summary.consolidation.revisionPoints.length > 0) {
      ids.push('summary-revision');
    }
    return ids;
  }, [summary]);

  const syncScrollAndToc = useCallback(() => {
    const scrollTop = window.scrollY;
    const { scrollHeight, clientHeight } = document.documentElement;
    setReadingProgress(computeReadingProgressPercent(scrollTop, scrollHeight, clientHeight));

    const positions = tocAnchorIds
      .map((id) => {
        const el = document.getElementById(id);
        return el ? { id, rectTop: el.getBoundingClientRect().top } : null;
      })
      .filter((item): item is { id: string; rectTop: number } => item !== null);

    const nextActive = resolveActiveTocAnchor(positions, scrollTop, scrollHeight, clientHeight);
    if (nextActive) {
      setActiveAnchor(nextActive);
    }
  }, [tocAnchorIds]);

  useEffect(() => {
    syncScrollAndToc();
    window.addEventListener('scroll', syncScrollAndToc, { passive: true });
    window.addEventListener('resize', syncScrollAndToc, { passive: true });

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        () => {
          syncScrollAndToc();
        },
        {
          root: null,
          rootMargin: '-120px 0px -55% 0px',
          threshold: [0, 0.1, 0.5],
        },
      );
      for (const id of tocAnchorIds) {
        const el = document.getElementById(id);
        if (el) observer.observe(el);
      }
    }

    return () => {
      window.removeEventListener('scroll', syncScrollAndToc);
      window.removeEventListener('resize', syncScrollAndToc);
      observer?.disconnect();
    };
  }, [summary.id, tocAnchorIds, syncScrollAndToc]);

  const handleSelectFontSize = (nextSize: ReaderFontSize) => {
    setFontSize(nextSize);
    saveReaderFontSize(nextSize);
  };

  const scrollToAnchor = (anchorId: string) => {
    setActiveAnchor(anchorId);
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setMobileTocOpen(false);
    }
    const el = document.getElementById(anchorId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleCopySummary = async () => {
    const text = formatSummaryForClipboard(summary);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      document.body.removeChild(area);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const toggleEvidence = (sectionId: string) => {
    setExpandedEvidenceIds((prev) => ({
      ...prev,
      [sectionId]: !prev[sectionId],
    }));
  };

  const typo = getReaderTypographyClasses(fontSize);

  return (
    <div className="summary-print-root space-y-6" data-font-size={fontSize}>
      {/* Sticky Reading Controls + Progress Bar */}
      <div className="print:hidden sticky top-14 sm:top-16 z-20 -mx-1 rounded-xl border border-slate-200 bg-white/95 px-3 py-2.5 sm:px-4 sm:py-3 backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900/95">
        <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-3">
          <div className="flex items-center justify-between gap-2 sm:justify-start sm:gap-3">
            <button
              type="button"
              onClick={onBackToLibrary}
              className="inline-flex min-h-10 sm:min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 sm:px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sm:hidden">Library</span>
              <span className="hidden sm:inline">Summary Library</span>
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span
                data-testid="reading-progress-percent"
                className="font-mono tabular-nums font-medium text-slate-700 dark:text-slate-200"
              >
                {readingProgress}% read
              </span>
              <button
                type="button"
                onClick={() => setMobileTocOpen((prev) => !prev)}
                aria-expanded={mobileTocOpen}
                aria-controls="summary-toc-nav"
                className="lg:hidden inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <List className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Contents</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-1.5 sm:justify-end sm:gap-2">
            {/* Font Size Switcher */}
            <div
              role="group"
              aria-label="Reading font size"
              className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-950"
            >
              {(['sm', 'base', 'lg', 'xl'] as ReaderFontSize[]).map((sizeKey) => (
                <button
                  key={sizeKey}
                  type="button"
                  onClick={() => handleSelectFontSize(sizeKey)}
                  aria-pressed={fontSize === sizeKey}
                  title={`Font size: ${READER_FONT_SIZE_LABELS[sizeKey]}`}
                  className={`min-h-8 min-w-8 sm:min-h-0 sm:min-w-0 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                    fontSize === sizeKey
                      ? 'bg-white text-blue-700 shadow-xs dark:bg-slate-800 dark:text-blue-300'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  {sizeKey === 'sm' ? 'A-' : sizeKey === 'base' ? 'A' : sizeKey === 'lg' ? 'A+' : 'A++'}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={handleCopySummary}
                className="inline-flex min-h-10 sm:min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 sm:px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>

              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex min-h-10 sm:min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 sm:px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Print</span>
              </button>

              <button
                type="button"
                onClick={() => downloadSummaryAsPdf(summary)}
                className="inline-flex min-h-10 sm:min-h-9 items-center gap-1.5 rounded-lg bg-blue-700 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="sm:hidden">PDF</span>
                <span className="hidden sm:inline">Download PDF</span>
              </button>
            </div>
          </div>
        </div>

        {/* Reading Progress Track */}
        <div
          aria-label="Reading progress"
          aria-valuenow={readingProgress}
          aria-valuemin={0}
          aria-valuemax={100}
          role="progressbar"
          className="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
        >
          <div
            className="h-full bg-blue-700 transition-[width] duration-150 dark:bg-blue-500"
            style={{ width: `${readingProgress}%` }}
          />
        </div>
      </div>

      {/* Main 2-Column Editorial Workspace (collapses cleanly to full-width block in print) */}
      <div className="summary-print-grid grid grid-cols-1 gap-5 lg:gap-8 lg:grid-cols-[260px_minmax(0,1fr)] print:block print:gap-0">
        {/* Table of Contents */}
        <aside
          aria-label="Summary table of contents"
          className="print:hidden lg:sticky lg:top-40 lg:self-start"
        >
          <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setMobileTocOpen((prev) => !prev)}
              aria-expanded={mobileTocOpen}
              aria-controls="summary-toc-nav"
              className="lg:hidden flex min-h-11 w-full items-center justify-between px-4 py-3 text-left"
            >
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                Table of Contents · {summary.sections.length} section{summary.sections.length === 1 ? '' : 's'}
              </span>
              {mobileTocOpen ? (
                <ChevronUp className="h-4 w-4 text-slate-500" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4 text-slate-500" aria-hidden="true" />
              )}
            </button>

            <div className={`${mobileTocOpen ? 'block border-t border-slate-200 dark:border-slate-800' : 'hidden'} p-4 lg:block lg:border-t-0`}>
              <p className="hidden lg:block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Table of Contents
              </p>
              <nav id="summary-toc-nav" className="space-y-1 lg:mt-3">
                <button
                  type="button"
                  onClick={() => scrollToAnchor('summary-overview')}
                  aria-current={activeAnchor === 'summary-overview' ? 'location' : undefined}
                  className={`flex min-h-10 lg:min-h-0 w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                    activeAnchor === 'summary-overview'
                      ? 'bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                      : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <span>Overview & Central Ideas</span>
                </button>

                {summary.sections.map((section) => {
                  const anchor = `summary-sec-${section.sectionId}`;
                  const active = activeAnchor === anchor;
                  return (
                    <button
                      key={section.sectionId}
                      type="button"
                      onClick={() => scrollToAnchor(anchor)}
                      aria-current={active ? 'location' : undefined}
                      className={`flex min-h-10 lg:min-h-0 w-full items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                        active
                          ? 'bg-blue-50 font-medium text-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                          : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <span className="line-clamp-2 break-words">{section.originalHeading}</span>
                      {section.pageNumbers.length > 0 && (
                        <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
                          p.{section.pageNumbers[0]}
                          {section.pageNumbers.length > 1
                            ? `–${section.pageNumbers[section.pageNumbers.length - 1]}`
                            : ''}
                        </span>
                      )}
                    </button>
                  );
                })}

                {summary.consolidation.majorConclusions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => scrollToAnchor('summary-conclusions')}
                    aria-current={activeAnchor === 'summary-conclusions' ? 'location' : undefined}
                    className={`flex min-h-10 lg:min-h-0 w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                      activeAnchor === 'summary-conclusions'
                        ? 'bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                        : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <span>Major Conclusions</span>
                  </button>
                )}

                {summary.consolidation.revisionPoints.length > 0 && (
                  <button
                    type="button"
                    onClick={() => scrollToAnchor('summary-revision')}
                    aria-current={activeAnchor === 'summary-revision' ? 'location' : undefined}
                    className={`flex min-h-10 lg:min-h-0 w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                      activeAnchor === 'summary-revision'
                        ? 'bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                        : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <span>Key Revision Checklist</span>
                  </button>
                )}
              </nav>
            </div>
          </div>
        </aside>

        {/* Academic Document Reading Column */}
        <article className="summary-print-article min-w-0 rounded-xl border border-slate-200 bg-white px-4 py-6 sm:px-10 sm:py-10 dark:border-slate-800 dark:bg-slate-900 print:w-full print:max-w-none print:border-0 print:bg-white print:p-0">
          <div className="summary-print-prose mx-auto max-w-[70ch] space-y-8 print:max-w-none">
            {/* Document Masthead */}
            <header className="border-b border-slate-200 pb-6 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium text-blue-700 dark:text-blue-400">
                <span className="font-mono">{summary.courseCode}</span>
                <span aria-hidden="true">·</span>
                <span>{summary.courseName}</span>
                <span aria-hidden="true">·</span>
                <span>{formatSummaryFormatLabel(summary.format)}</span>
                <span aria-hidden="true">·</span>
                <span>{formatSummaryLengthLabel(summary.length)} length</span>
              </div>

              <h1 className="mt-2 break-words font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-slate-50">
                {summary.title}
              </h1>

              <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-xs text-slate-500 dark:text-slate-400">
                <div>
                  <dt className="inline">Source PDF: </dt>
                  <dd className="inline font-medium text-slate-700 dark:text-slate-200">
                    {summary.sourceDocumentName}
                  </dd>
                </div>
                <div>
                  <dt className="inline">Generated: </dt>
                  <dd className="inline font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    {formatAcademicDate(summary.createdAt)}
                  </dd>
                </div>
                <div>
                  <dt className="inline">Storage: </dt>
                  <dd className="inline font-medium text-slate-700 dark:text-slate-200">
                    {summary.isDemonstrationData
                      ? 'Demo Summary'
                      : 'Session Only (Not Saved Permanently)'}
                  </dd>
                </div>
              </dl>

              {/* Grounding & Validation Banner */}
              {summary.metadata.warnings.length > 0 && (
                <div className="summary-print-avoid-break mt-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <div>
                      <p className="font-semibold">Coverage & Formula Audit Notes</p>
                      <ul className="mt-1 list-disc space-y-1 pl-4">
                        {summary.metadata.warnings.map((warning) => (
                          <li key={warning}>{warning}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}

              {summary.metadata.formulaPreservation.sourceFormulasDetected > 0 &&
                summary.metadata.formulaPreservation.missingExpressions.length === 0 && (
                  <div className="mt-4 flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400">
                    <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      Source check verified all {summary.metadata.formulaPreservation.preservedCount} detected mathematical expression
                      {summary.metadata.formulaPreservation.preservedCount === 1 ? '' : 's'} and cited page references.
                    </span>
                  </div>
                )}
            </header>

            {/* Stage 3 Overview & Central Ideas */}
            <section id="summary-overview" className="scroll-mt-36 space-y-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Main Subject
                </p>
                <p className="mt-1 font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {summary.consolidation.mainSubject}
                </p>
              </div>

              <p className={`${typo.prose} text-slate-800 dark:text-slate-200`}>
                {summary.consolidation.overview}
              </p>

              {summary.consolidation.centralIdeas.length > 0 && (
                <div className="pt-2">
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-50">
                    Central Ideas
                  </h2>
                  <ul className={`mt-2 list-disc space-y-2 pl-5 text-slate-700 dark:text-slate-300 ${typo.prose}`}>
                    {summary.consolidation.centralIdeas.map((idea) => (
                      <li key={idea}>{idea}</li>
                    ))}
                  </ul>
                </div>
              )}

              {summary.consolidation.conceptRelationships.length > 0 && (
                <div className="pt-2">
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-50">
                    Relationships Between Concepts
                  </h2>
                  <ul className={`mt-2 list-disc space-y-2 pl-5 text-slate-700 dark:text-slate-300 ${typo.prose}`}>
                    {summary.consolidation.conceptRelationships.map((rel) => (
                      <li key={rel}>{rel}</li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            {/* Section-by-Section Content */}
            <div className="divide-y divide-slate-200 border-t border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {summary.sections.map((section) => {
                const isExpanded = Boolean(expandedEvidenceIds[section.sectionId]);
                const isInactive =
                  section.processingStatus === 'omitted' ||
                  section.processingStatus === 'failed';

                return (
                  <section
                    key={section.sectionId}
                    id={`summary-sec-${section.sectionId}`}
                    className="scroll-mt-36 space-y-5 py-8 first:pt-7"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-50">
                        {section.originalHeading}
                      </h2>
                      <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                        {section.pageNumbers.length > 0 && (
                          <span className="font-mono tabular-nums">
                            Source pages: {section.pageNumbers.join(', ')}
                          </span>
                        )}
                        {section.processingStatus !== 'completed' && (
                          <span className="font-medium text-amber-700 dark:text-amber-400">
                            {section.processingStatus.replace(/_/g, ' ')}
                          </span>
                        )}
                      </div>
                    </div>

                    {section.statusNote && (
                      <div className="summary-print-avoid-break rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                        {section.statusNote}
                      </div>
                    )}

                    {!isInactive && (
                      <>
                        {section.sectionOverview && (
                          <p className={`${typo.prose} text-slate-800 dark:text-slate-200`}>
                            {section.sectionOverview}
                          </p>
                        )}

                        {/* Directly Supported Source Explanations */}
                        {section.importantExplanations.length > 0 && (
                          <div className="space-y-2">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              Source-Supported Explanations
                            </h3>
                            <ul className={`list-disc space-y-2 pl-5 text-slate-800 dark:text-slate-200 ${typo.prose}`}>
                              {section.importantExplanations.map((exp) => (
                                <li key={exp}>{exp}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {/* Generated Clarified / Explanatory Wording */}
                        {section.explanatoryWordingNotes.length > 0 && (
                          <div
                            data-reader-block="explanatory-notes"
                            className="summary-print-avoid-break rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/50"
                          >
                            <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                              Clarified Explanation (Generated Pedagogical Wording)
                            </p>
                            <ul className={`mt-2 list-disc space-y-1.5 pl-4 text-slate-700 dark:text-slate-300 ${typo.itemText}`}>
                              {section.explanatoryWordingNotes.map((note) => (
                                <li key={note}>{note}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {/* Key Definitions */}
                        {section.definitions.length > 0 && (
                          <div className="space-y-2.5">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              Key Definitions
                            </h3>
                            <dl
                              data-reader-block="definitions"
                              className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800"
                            >
                              {section.definitions.map((def) => (
                                <div
                                  key={`${def.term}-${def.pageNumbers.join(',')}`}
                                  className="summary-print-avoid-break px-4 py-3"
                                >
                                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                                    <dt className={`font-display text-slate-900 dark:text-slate-100 ${typo.itemTitle}`}>
                                      {def.term}
                                    </dt>
                                    {def.pageNumbers.length > 0 && (
                                      <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                                        p. {def.pageNumbers.join(', ')}
                                      </span>
                                    )}
                                  </div>
                                  <dd className={`mt-1 text-slate-700 dark:text-slate-300 ${typo.itemText}`}>
                                    {def.definition}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          </div>
                        )}

                        {/* Preserved Formulas & Equations */}
                        {section.formulas.length > 0 && (
                          <div className="space-y-2.5">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              Formulas & Equations
                            </h3>
                            <div data-reader-block="formulas" className="space-y-2.5">
                              {section.formulas.map((formula) => (
                                <div
                                  key={`${formula.name}-${formula.expression}`}
                                  className="summary-print-avoid-break rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60"
                                >
                                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                                    <p className={`text-slate-900 dark:text-slate-100 ${typo.itemTitle}`}>
                                      {formula.name}
                                    </p>
                                    {formula.pageNumbers.length > 0 && (
                                      <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                                        p. {formula.pageNumbers.join(', ')}
                                      </span>
                                    )}
                                  </div>
                                  <p
                                    className={`summary-print-formula mt-2 max-w-full overflow-x-auto rounded-md bg-white px-3 py-2 font-mono font-medium text-blue-900 dark:bg-slate-900 dark:text-blue-200 ${typo.formula}`}
                                  >
                                    {formula.expression}
                                  </p>
                                  {formula.meaning && (
                                    <p className={`mt-2 text-slate-600 dark:text-slate-300 ${typo.caption}`}>
                                      {formula.meaning}
                                    </p>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Processes & Comparisons */}
                        {section.processes.length > 0 && (
                          <div data-reader-block="processes" className="space-y-3">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              Key Processes
                            </h3>
                            {section.processes.map((proc) => (
                              <div
                                key={proc.title}
                                className="summary-print-avoid-break rounded-lg border border-slate-200 p-4 dark:border-slate-800"
                              >
                                <div className="flex flex-wrap items-baseline justify-between gap-2">
                                  <p className={`text-slate-900 dark:text-slate-100 ${typo.itemTitle}`}>
                                    {proc.title}
                                  </p>
                                  {proc.pageNumbers.length > 0 && (
                                    <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                                      p. {proc.pageNumbers.join(', ')}
                                    </span>
                                  )}
                                </div>
                                <ol className={`mt-2 list-decimal space-y-1.5 pl-5 text-slate-700 dark:text-slate-300 ${typo.itemText}`}>
                                  {proc.steps.map((step) => (
                                    <li key={step}>{step}</li>
                                  ))}
                                </ol>
                              </div>
                            ))}
                          </div>
                        )}

                        {section.comparisons.length > 0 && (
                          <div data-reader-block="comparisons" className="space-y-2.5">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              Concept Comparisons
                            </h3>
                            <div className="space-y-2">
                              {section.comparisons.map((comp) => (
                                <div
                                  key={comp.topic}
                                  className="summary-print-avoid-break rounded-lg border border-slate-200 p-3.5 dark:border-slate-800"
                                >
                                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                                    <p className={`text-slate-900 dark:text-slate-100 ${typo.itemTitle}`}>
                                      {comp.topic}
                                    </p>
                                    {comp.pageNumbers.length > 0 && (
                                      <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                                        p. {comp.pageNumbers.join(', ')}
                                      </span>
                                    )}
                                  </div>
                                  <p className={`mt-1 text-slate-700 dark:text-slate-300 ${typo.itemText}`}>
                                    {comp.comparisonSummary}
                                  </p>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Source vs Illustrative Examples */}
                        {section.examples.length > 0 && (
                          <div data-reader-block="examples" className="space-y-2.5">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              Examples
                            </h3>
                            <div className="space-y-2">
                              {section.examples.map((ex) => (
                                <div
                                  key={`${ex.title}-${ex.description.slice(0, 24)}`}
                                  className="summary-print-avoid-break rounded-lg border border-slate-200 p-3.5 dark:border-slate-800"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <p className={`text-slate-900 dark:text-slate-100 ${typo.itemTitle}`}>
                                      {ex.title}
                                    </p>
                                    <span className="font-mono text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                      {ex.isIllustrative
                                        ? 'Illustrative Example (Explanatory)'
                                        : `Source Example · p. ${ex.pageNumbers.join(', ')}`}
                                    </span>
                                  </div>
                                  <p className={`mt-1 text-slate-700 dark:text-slate-300 ${typo.itemText}`}>
                                    {ex.description}
                                  </p>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Key Takeaways */}
                        {section.keyPoints.length > 0 && (
                          <div data-reader-block="key-points" className="space-y-2">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              Section Key Points
                            </h3>
                            <ul className={`list-disc space-y-1.5 pl-5 text-slate-700 dark:text-slate-300 ${typo.itemText}`}>
                              {section.keyPoints.map((pt) => (
                                <li key={pt}>{pt}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {/* Expandable Source Evidence (button hidden on print, expanded content printable) */}
                        {(section.sourceEvidenceExcerpts.length > 0 ||
                          section.pageNumbers.some((p) => pageTextByNumber.has(p))) && (
                          <div className="pt-1">
                            <button
                              type="button"
                              onClick={() => toggleEvidence(section.sectionId)}
                              aria-expanded={isExpanded}
                              className="print:hidden inline-flex min-h-10 sm:min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>
                                {isExpanded ? 'Hide Source References' : 'View Source References'}
                              </span>
                              {isExpanded ? (
                                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                            </button>

                            {isExpanded && (
                              <div className="summary-print-avoid-break mt-3 space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60 print:mt-2 print:bg-white">
                                {section.sourceEvidenceExcerpts.length > 0 && (
                                  <div>
                                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                                      Verified Supporting Excerpts ({section.sourceDocumentName})
                                    </p>
                                    <ul className={`mt-1.5 space-y-1.5 text-slate-600 dark:text-slate-300 ${typo.caption}`}>
                                      {section.sourceEvidenceExcerpts.map((excerpt) => (
                                        <li
                                          key={excerpt}
                                          className="rounded-md bg-white px-3 py-2 italic dark:bg-slate-900 print:border print:border-slate-200"
                                        >
                                          “{excerpt}”
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                )}

                                {section.pageNumbers.some((p) => pageTextByNumber.has(p)) && (
                                  <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                                      Extracted Page Text
                                    </p>
                                    {section.pageNumbers.map((pageNum) => {
                                      const text = pageTextByNumber.get(pageNum);
                                      if (!text) return null;
                                      return (
                                        <div
                                          key={pageNum}
                                          className="summary-print-avoid-break rounded-md border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900"
                                        >
                                          <p className="font-mono text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                                            Page {pageNum}
                                          </p>
                                          <p className={`mt-1 whitespace-pre-line text-slate-600 dark:text-slate-300 ${typo.caption}`}>
                                            {text}
                                          </p>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </section>
                );
              })}
            </div>

            {/* Major Conclusions */}
            {summary.consolidation.majorConclusions.length > 0 && (
              <section
                id="summary-conclusions"
                className="scroll-mt-36 space-y-3 border-t border-slate-200 pt-7 dark:border-slate-800"
              >
                <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-50">
                  Major Conclusions
                </h2>
                <ul className={`list-disc space-y-2 pl-5 text-slate-800 dark:text-slate-200 ${typo.prose}`}>
                  {summary.consolidation.majorConclusions.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </section>
            )}

            {/* Key Revision Points */}
            {summary.consolidation.revisionPoints.length > 0 && (
              <section
                id="summary-revision"
                data-reader-block="revision-points"
                className="summary-print-avoid-break scroll-mt-36 space-y-3 border-t border-slate-200 pt-7 dark:border-slate-800"
              >
                <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-50">
                  Key Revision Checklist
                </h2>
                <ul className={`space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-5 text-slate-800 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-200 ${typo.itemText}`}>
                  {summary.consolidation.revisionPoints.map((point, idx) => (
                    <li key={point} className="flex items-start gap-3">
                      <span className="font-mono text-xs font-semibold text-blue-700 tabular-nums dark:text-blue-400">
                        {String(idx + 1).padStart(2, '0')}.
                      </span>
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </article>
      </div>
    </div>
  );
};
