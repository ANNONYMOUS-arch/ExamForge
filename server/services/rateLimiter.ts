export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  resetAfterMs: number;
}

/**
 * In-memory sliding window rate limiter prepared for Phase 2 API protection.
 * In multi-instance production deployments, replace backing store with Redis or Firestore counters.
 */
export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
  ) {}

  check(key: string, nowMs: number = Date.now()): RateLimitDecision {
    const cutoff = nowMs - this.windowMs;
    const existing = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);

    if (existing.length >= this.maxRequests) {
      const oldest = existing[0] ?? nowMs;
      return {
        allowed: false,
        remaining: 0,
        resetAfterMs: Math.max(0, oldest + this.windowMs - nowMs),
      };
    }

    existing.push(nowMs);
    this.hits.set(key, existing);

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - existing.length),
      resetAfterMs: this.windowMs,
    };
  }
}
