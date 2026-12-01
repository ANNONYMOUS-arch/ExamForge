import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getActiveUsageLimits,
  getGlobalSpendingPolicy,
  UsageConfigurationError,
} from '../config/usageLimits';
import { getUtcMonthKey, SessionUsageLedger } from './costTracker';
import { SlidingWindowRateLimiter } from './rateLimiter';
import {
  checkGenerationLimits,
  checkGlobalSpendingCeiling,
  checkMonthlyUploadQuota,
} from './usagePolicy';

test('checkMonthlyUploadQuota enforces 5 PDF uploads per month limit', () => {
  const limits = getActiveUsageLimits();
  assert.equal(checkMonthlyUploadQuota(0, limits).allowed, true);
  assert.equal(checkMonthlyUploadQuota(4, limits).remaining, 1);

  const blocked = checkMonthlyUploadQuota(5, limits);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
});

test('checkGenerationLimits enforces 20 OBJ and 10 Theory caps', () => {
  const limits = getActiveUsageLimits();
  assert.equal(checkGenerationLimits(20, 10, limits).allowed, true);
  assert.equal(checkGenerationLimits(21, 0, limits).allowed, false);
  assert.equal(checkGenerationLimits(0, 11, limits).allowed, false);
  assert.equal(checkGenerationLimits(0, 0, limits).allowed, false);
});

test('checkGlobalSpendingCeiling triggers warning and hard stop accurately', () => {
  const policy = { ...getGlobalSpendingPolicy(), monthlyCeilingUsd: 50, softAlertThresholdRatio: 0.8 };

  const safe = checkGlobalSpendingCeiling(10, 5, policy);
  assert.equal(safe.allowed, true);
  assert.equal(safe.warningTriggered, false);

  const warning = checkGlobalSpendingCeiling(39, 2, policy);
  assert.equal(warning.allowed, true);
  assert.equal(warning.warningTriggered, true);

  const capped = checkGlobalSpendingCeiling(49.5, 1, policy);
  assert.equal(capped.allowed, false);
});

test('SlidingWindowRateLimiter throttles bursts and resets after window', () => {
  const limiter = new SlidingWindowRateLimiter(2, 1000);
  assert.equal(limiter.check('user-1', 100).allowed, true);
  assert.equal(limiter.check('user-1', 200).allowed, true);
  assert.equal(limiter.check('user-1', 300).allowed, false);
  assert.equal(limiter.check('user-1', 1200).allowed, true);
});

test('getActiveUsageLimits enforces production defaults (100 / 20 / 15 / 8000) and explicit env overrides', () => {
  const defaults = getActiveUsageLimits({ env: {} });
  assert.equal(defaults.maxMonthlyVerifications, 100);
  assert.equal(defaults.maxMonthlySummaries, 20);
  assert.equal(defaults.maxSummarySections, 15);
  assert.equal(defaults.maxSummaryOutputTokens, 8000);

  const custom = getActiveUsageLimits({
    env: {
      EXAMFORGE_MAX_MONTHLY_VERIFICATIONS: '250',
      EXAMFORGE_MAX_MONTHLY_SUMMARIES: '40',
      EXAMFORGE_MAX_SUMMARY_SECTIONS: '12',
      EXAMFORGE_MAX_SUMMARY_OUTPUT_TOKENS: '12000',
    },
    requireExplicit: true,
  });
  assert.equal(custom.maxMonthlyVerifications, 250);
  assert.equal(custom.maxMonthlySummaries, 40);
  assert.equal(custom.maxSummarySections, 12);
  assert.equal(custom.maxSummaryOutputTokens, 12000);
});

test('getActiveUsageLimits throws UsageConfigurationError on missing, non-integer, or out-of-bounds env values', () => {
  assert.throws(
    () => getActiveUsageLimits({ env: {}, requireExplicit: true }),
    (err: unknown) =>
      err instanceof UsageConfigurationError &&
      err.code === 'INVALID_USAGE_CONFIG' &&
      err.envKey === 'EXAMFORGE_MAX_MONTHLY_VERIFICATIONS',
  );

  for (const invalidVal of ['abc', '0', '-5', '999999', '12.5']) {
    assert.throws(
      () =>
        getActiveUsageLimits({
          env: { EXAMFORGE_MAX_MONTHLY_SUMMARIES: invalidVal },
        }),
      (err: unknown) =>
        err instanceof UsageConfigurationError &&
        err.code === 'INVALID_USAGE_CONFIG' &&
        err.envKey === 'EXAMFORGE_MAX_MONTHLY_SUMMARIES',
    );
  }
});

test('SessionUsageLedger enforces UTC calendar-month rollover and atomic quota reservations', () => {
  let currentNow = new Date('2026-11-30T23:59:50.000Z');
  assert.equal(getUtcMonthKey(currentNow), '2026-11');

  const ledger = new SessionUsageLedger(() => currentNow);

  // Fill limit of 2 slots via atomic reservations at limit - 1 concurrency
  const r1 = ledger.reserveQuota('summary', 'student-utc', 2);
  const r2 = ledger.reserveQuota('summary', 'student-utc', 2);
  const r3 = ledger.reserveQuota('summary', 'student-utc', 2);

  assert.equal(r1.allowed, true);
  assert.equal(r2.allowed, true);
  assert.equal(r3.allowed, false);

  // Release r2 restores availability; commit r1 consumes 1 slot in 2026-11
  if (r2.allowed) ledger.releaseReservation(r2.reservation.reservationId);
  const r4 = ledger.reserveQuota('summary', 'student-utc', 2);
  assert.equal(r4.allowed, true);

  if (r1.allowed) {
    ledger.commitReservation(r1.reservation.reservationId, {
      requestId: 'req-1',
      model: 'gemini-4-hydrogen',
      inputTokens: 100,
      outputTokens: 50,
    });
  }
  if (r4.allowed) {
    ledger.commitReservation(r4.reservation.reservationId, {
      requestId: 'req-2',
      model: 'gemini-4-hydrogen',
      inputTokens: 100,
      outputTokens: 50,
    });
  }
  assert.equal(ledger.getUserSummaryCount('student-utc'), 2);
  assert.equal(ledger.checkUserMonthlySummaryQuota('student-utc', 2).allowed, false);

  // Advance across UTC midnight into 2026-12: counts reset cleanly
  currentNow = new Date('2026-12-01T00:00:05.000Z');
  assert.equal(getUtcMonthKey(currentNow), '2026-12');
  assert.equal(ledger.getUserSummaryCount('student-utc'), 0);
  const decQuota = ledger.checkUserMonthlySummaryQuota('student-utc', 2);
  assert.equal(decQuota.allowed, true);
  assert.equal(decQuota.remaining, 2);
});

