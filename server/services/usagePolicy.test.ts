import test from 'node:test';
import assert from 'node:assert/strict';
import { getActiveUsageLimits, getGlobalSpendingPolicy } from '../config/usageLimits';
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
