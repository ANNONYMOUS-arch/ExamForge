export type ReaderFontSize = 'sm' | 'base' | 'lg' | 'xl';

export const READER_FONT_SIZE_STORAGE_KEY = 'examforge.summaryReader.fontSize';

export const READER_FONT_SIZE_LABELS: Record<ReaderFontSize, string> = {
  sm: 'Compact',
  base: 'Standard',
  lg: 'Large',
  xl: 'Extra Large',
};

export interface ReaderTypographyScale {
  prose: string;
  itemText: string;
  itemTitle: string;
  formula: string;
  caption: string;
}

const TYPOGRAPHY_SCALE: Record<ReaderFontSize, ReaderTypographyScale> = {
  sm: {
    prose: 'text-sm leading-relaxed',
    itemText: 'text-[13px] leading-relaxed',
    itemTitle: 'text-xs font-semibold',
    formula: 'text-xs leading-relaxed',
    caption: 'text-xs leading-relaxed',
  },
  base: {
    prose: 'text-[15.5px] leading-7',
    itemText: 'text-sm leading-relaxed',
    itemTitle: 'text-sm font-semibold',
    formula: 'text-sm leading-relaxed',
    caption: 'text-[13px] leading-relaxed',
  },
  lg: {
    prose: 'text-[17px] leading-8',
    itemText: 'text-[16px] leading-7',
    itemTitle: 'text-[15px] font-semibold',
    formula: 'text-[15.5px] leading-relaxed',
    caption: 'text-sm leading-relaxed',
  },
  xl: {
    prose: 'text-[19px] leading-8',
    itemText: 'text-[18px] leading-7',
    itemTitle: 'text-base font-semibold',
    formula: 'text-[17px] leading-relaxed',
    caption: 'text-[15px] leading-relaxed',
  },
};

export function isValidReaderFontSize(value: unknown): value is ReaderFontSize {
  return value === 'sm' || value === 'base' || value === 'lg' || value === 'xl';
}

export function getStoredReaderFontSize(storage?: Pick<Storage, 'getItem'>): ReaderFontSize {
  try {
    const target = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    if (!target) return 'base';
    const raw = target.getItem(READER_FONT_SIZE_STORAGE_KEY);
    return isValidReaderFontSize(raw) ? raw : 'base';
  } catch {
    return 'base';
  }
}

export function saveReaderFontSize(
  size: ReaderFontSize,
  storage?: Pick<Storage, 'setItem'>,
): void {
  try {
    const target = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    if (!target) return;
    target.setItem(READER_FONT_SIZE_STORAGE_KEY, size);
  } catch {
    // Ignore storage quota or private-browsing errors
  }
}

export function getReaderTypographyClasses(size: ReaderFontSize): ReaderTypographyScale {
  return TYPOGRAPHY_SCALE[size];
}

export function computeReadingProgressPercent(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
): number {
  const maxScroll = scrollHeight - clientHeight;
  if (maxScroll <= 0) return 100;
  return Math.min(100, Math.max(0, Math.round((scrollTop / maxScroll) * 100)));
}

export interface TocSectionPosition {
  id: string;
  rectTop: number;
}

export function resolveActiveTocAnchor(
  sections: TocSectionPosition[],
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
  activationOffsetPx = 180,
): string {
  if (sections.length === 0) return '';
  if (scrollTop <= 12) return sections[0].id;
  if (scrollHeight > clientHeight && scrollHeight - (scrollTop + clientHeight) <= 24) {
    return sections[sections.length - 1].id;
  }

  let activeId = sections[0].id;
  for (const section of sections) {
    if (section.rectTop <= activationOffsetPx) {
      activeId = section.id;
    } else {
      break;
    }
  }
  return activeId;
}

export function parseSummaryIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/summaries\/([^/]+)\/?$/);
  if (!match) return null;
  try {
    const decoded = decodeURIComponent(match[1]).trim();
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

export function buildSummaryPath(summaryId?: string | null): string {
  const trimmed = summaryId?.trim();
  return trimmed ? `/summaries/${encodeURIComponent(trimmed)}` : '/summaries';
}
