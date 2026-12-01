import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSummaryPath,
  computeReadingProgressPercent,
  getReaderTypographyClasses,
  getStoredReaderFontSize,
  parseSummaryIdFromPath,
  READER_FONT_SIZE_STORAGE_KEY,
  resolveActiveTocAnchor,
  saveReaderFontSize,
} from './summaryReader';

test('persists and loads reader font size with safe fallback on invalid or throwing storage', () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };

  assert.equal(getStoredReaderFontSize(mockStorage), 'base');
  saveReaderFontSize('xl', mockStorage);
  assert.equal(store.get(READER_FONT_SIZE_STORAGE_KEY), 'xl');
  assert.equal(getStoredReaderFontSize(mockStorage), 'xl');

  store.set(READER_FONT_SIZE_STORAGE_KEY, 'invalid-size');
  assert.equal(getStoredReaderFontSize(mockStorage), 'base');

  const throwingStorage = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
  };
  assert.doesNotThrow(() => saveReaderFontSize('lg', throwingStorage));
  assert.equal(getStoredReaderFontSize(throwingStorage), 'base');
});

test('getReaderTypographyClasses scales prose, itemText, itemTitle, formulas, and captions consistently', () => {
  const sm = getReaderTypographyClasses('sm');
  const xl = getReaderTypographyClasses('xl');

  assert.notEqual(sm.prose, xl.prose);
  assert.notEqual(sm.itemText, xl.itemText);
  assert.notEqual(sm.itemTitle, xl.itemTitle);
  assert.notEqual(sm.formula, xl.formula);
  assert.notEqual(sm.caption, xl.caption);
});

test('resolveActiveTocAnchor tracks top, mid-scroll, and bottom sections cleanly', () => {
  const sections = [
    { id: 'summary-overview', rectTop: 90 },
    { id: 'summary-sec-1', rectTop: 320 },
    { id: 'summary-sec-2', rectTop: 840 },
    { id: 'summary-revision', rectTop: 1400 },
  ];

  assert.equal(resolveActiveTocAnchor(sections, 0, 2000, 800), 'summary-overview');

  const midScrollSections = [
    { id: 'summary-overview', rectTop: -420 },
    { id: 'summary-sec-1', rectTop: -120 },
    { id: 'summary-sec-2', rectTop: 140 },
    { id: 'summary-revision', rectTop: 650 },
  ];
  assert.equal(resolveActiveTocAnchor(midScrollSections, 520, 2000, 800), 'summary-sec-2');
  assert.equal(resolveActiveTocAnchor(midScrollSections, 1190, 2000, 800), 'summary-revision');
  assert.equal(computeReadingProgressPercent(600, 1800, 600), 50);
  assert.equal(computeReadingProgressPercent(0, 500, 800), 100);
});

test('parseSummaryIdFromPath and buildSummaryPath round-trip /summaries/:id cleanly', () => {
  assert.equal(parseSummaryIdFromPath('/summaries'), null);
  assert.equal(parseSummaryIdFromPath('/summaries/'), null);
  assert.equal(parseSummaryIdFromPath('/library'), null);
  assert.equal(parseSummaryIdFromPath('/summaries/sum-demo-csc301'), 'sum-demo-csc301');
  assert.equal(parseSummaryIdFromPath('/summaries/sum%20with%20space/'), 'sum with space');
  assert.equal(buildSummaryPath('sum-demo-csc301'), '/summaries/sum-demo-csc301');
  assert.equal(buildSummaryPath(null), '/summaries');
});
