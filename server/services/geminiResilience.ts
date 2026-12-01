import crypto from 'node:crypto';

export interface GeminiDiagnosticEvent {
  timestamp: string;
  requestId: string;
  operation: 'obj' | 'theory' | 'verify' | 'summary_section' | 'summary_consolidation';
  model: string;
  userIdHash: string;
  attempt: number;
  maxAttempts: number;
  statusCode?: number;
  errorCode?: string;
  retryable: boolean;
  retryDelayMs?: number;
  durationMs: number;
  outcome: 'success' | 'retrying' | 'failed';
}

export type GeminiDiagnosticLogger = (event: GeminiDiagnosticEvent) => void;

const RETRYABLE_HTTP_STATUSES = new Set([429, 500, 502, 503, 504]);
const NON_RETRYABLE_HTTP_STATUSES = new Set([400, 401, 403, 404, 409, 413, 422]);

export interface RetryPolicyOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
  deadlineMs?: number;
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
  onDiagnostic?: GeminiDiagnosticLogger;
  requestId?: string;
  operation?: GeminiDiagnosticEvent['operation'];
  model?: string;
  userId?: string;
}

export interface ExtractedUpstreamErrorInfo {
  statusCode?: number;
  readableMessage: string;
  upstreamStatus?: string;
  retryAfterMs?: number;
}

export function hashIdentifierForDiagnostics(userId: string): string {
  return crypto.createHash('sha256').update(userId || 'anonymous').digest('hex').slice(0, 12);
}

export function defaultDiagnosticLogger(event: GeminiDiagnosticEvent): void {
  // Structured server-side diagnostics: explicitly excludes API keys, headers, prompts, and PDF text.
  const line = JSON.stringify({
    service: 'examforge-gemini',
    ...event,
  });
  if (event.outcome === 'failed') {
    console.error(line);
  } else if (event.outcome === 'retrying') {
    console.warn(line);
  }
}

export function parseRetryAfterMs(
  headerValue: string | number | null | undefined,
  nowMs: number = Date.now(),
  maxCapMs: number = 15_000,
): number | undefined {
  if (headerValue === undefined || headerValue === null) return undefined;

  if (typeof headerValue === 'number') {
    if (!Number.isFinite(headerValue) || headerValue < 0) return undefined;
    return Math.min(maxCapMs, Math.round(headerValue * 1000));
  }

  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds < 0) return undefined;
    return Math.min(maxCapMs, Math.round(seconds * 1000));
  }

  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    const delta = parsedDate - nowMs;
    if (delta <= 0) return 0;
    return Math.min(maxCapMs, delta);
  }

  return undefined;
}

function readHeaderValue(headers: unknown, targetName: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined;
  const lowerTarget = targetName.toLowerCase();

  if (typeof (headers as { get?: unknown }).get === 'function') {
    const val = (headers as { get: (name: string) => string | null }).get(targetName);
    return val ?? undefined;
  }

  for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
    if (k.toLowerCase() === lowerTarget && (typeof v === 'string' || typeof v === 'number')) {
      return String(v);
    }
  }
  return undefined;
}

export function extractUpstreamErrorInfo(error: unknown): ExtractedUpstreamErrorInfo {
  const errObj =
    error && typeof error === 'object' ? (error as Record<string, unknown>) : null;

  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Unexpected Gemini service communication error.';

  let statusCode: number | undefined;
  for (const candidate of [
    errObj?.status,
    errObj?.statusCode,
    errObj?.httpStatus,
    errObj?.code,
    (errObj?.response as Record<string, unknown> | undefined)?.status,
  ]) {
    const n = Number(candidate);
    if (Number.isInteger(n) && n >= 400 && n <= 599) {
      statusCode = n;
      break;
    }
  }

  let retryAfterMs: number | undefined = parseRetryAfterMs(
    (errObj?.retryAfter as string | number | undefined) ??
      readHeaderValue(errObj?.headers, 'retry-after') ??
      readHeaderValue(
        (errObj?.response as Record<string, unknown> | undefined)?.headers,
        'retry-after',
      ),
  );

  let readableMessage = rawMessage.trim();
  let upstreamStatus: string | undefined;

  const jsonStart = readableMessage.indexOf('{');
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(readableMessage.slice(jsonStart)) as {
        error?: { code?: number; message?: string; status?: string };
      };
      if (parsed?.error) {
        if (typeof parsed.error.message === 'string' && parsed.error.message.trim()) {
          readableMessage = parsed.error.message.trim();
        }
        if (
          statusCode === undefined &&
          typeof parsed.error.code === 'number' &&
          parsed.error.code >= 400 &&
          parsed.error.code <= 599
        ) {
          statusCode = parsed.error.code;
        }
        if (typeof parsed.error.status === 'string') {
          upstreamStatus = parsed.error.status;
        }
      }
    } catch {
      // Keep original text when payload is not JSON
    }
  }

  // Fallback HTTP status code detection from string messages (e.g. "[503 Service Unavailable]")
  if (statusCode === undefined) {
    const statusMatch = rawMessage.match(/\b(400|401|403|404|409|413|422|429|500|502|503|504)\b/);
    if (statusMatch) {
      statusCode = Number(statusMatch[1]);
    }
  }

  // Sanitize any accidental key-like substrings before returning or logging
  readableMessage = readableMessage
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]');

  return {
    statusCode,
    readableMessage,
    upstreamStatus,
    retryAfterMs,
  };
}

export function isRetryableGeminiError(error: unknown): boolean {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = String((error as { code?: unknown }).code);
    if (
      code === 'MISSING_API_KEY' ||
      code === 'VALIDATION_ERROR' ||
      code === 'QUOTA_EXCEEDED' ||
      code === 'SPENDING_CEILING_REACHED' ||
      code === 'DUPLICATE_REQUEST' ||
      code === 'INVALID_RESPONSE' ||
      code === 'INSUFFICIENT_SOURCE_CONTENT' ||
      code === 'AUTHENTICATION_FAILED'
    ) {
      return false;
    }
    if (code === 'TIMEOUT' || code === 'RATE_LIMITED') {
      return true;
    }
  }

  const info = extractUpstreamErrorInfo(error);
  if (info.statusCode !== undefined) {
    if (NON_RETRYABLE_HTTP_STATUSES.has(info.statusCode)) {
      return false;
    }
    if (RETRYABLE_HTTP_STATUSES.has(info.statusCode)) {
      return true;
    }
  }

  const lower = `${info.readableMessage} ${info.upstreamStatus ?? ''}`.toLowerCase();
  if (
    lower.includes('api key') ||
    lower.includes('permission denied') ||
    lower.includes('unauthorized') ||
    lower.includes('invalid argument') ||
    lower.includes('malformed json')
  ) {
    return false;
  }

  return (
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('bad gateway') ||
    lower.includes('gateway timeout') ||
    lower.includes('internal error') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('fetch failed') ||
    lower.includes('timed out') ||
    lower.includes('timeout')
  );
}

export function computeBackoffDelayMs(input: {
  attempt: number;
  baseDelayMs: number;
  maxDelayMs: number;
  retryAfterMs?: number;
  random: () => number;
}): number {
  if (input.retryAfterMs !== undefined && input.retryAfterMs >= 0) {
    const jitter = Math.round(input.random() * 150);
    return Math.min(input.maxDelayMs, input.retryAfterMs + jitter);
  }
  const exp = input.baseDelayMs * 2 ** Math.max(0, input.attempt - 1);
  const capped = Math.min(input.maxDelayMs, exp);
  // Full jitter bounded between 50% and 100% of exponential cap to prevent thundering herds
  const jittered = Math.round(capped * (0.5 + 0.5 * input.random()));
  return Math.min(input.maxDelayMs, Math.max(10, jittered));
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runAttemptWithTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;

  const createTimeoutError = () => {
    const timeoutError = new Error(timeoutMessage) as Error & {
      statusCode?: number;
      code?: string;
    };
    timeoutError.statusCode = 504;
    timeoutError.code = 'TIMEOUT';
    return timeoutError;
  };

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      reject(createTimeoutError());
      controller.abort();
    }, timeoutMs);
  });

  try {
    return await Promise.race([fn(controller.signal), timeoutPromise]);
  } catch (error) {
    if (timedOut) {
      throw createTimeoutError();
    }
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function executeWithGeminiRetry<T>(
  invokeAttempt: (attemptContext: { attempt: number; signal: AbortSignal }) => Promise<T>,
  options: RetryPolicyOptions = {},
): Promise<{ result: T; attempts: number }> {
  const maxRetries = Math.max(0, Math.min(4, Math.floor(options.maxRetries ?? 2)));
  const maxAttempts = 1 + maxRetries;
  const baseDelayMs = Math.max(50, options.baseDelayMs ?? 450);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? 8_000);
  const timeoutMs = Math.max(100, options.timeoutMs ?? 35_000);
  const random = options.random ?? Math.random;
  const sleep = options.sleep ?? defaultSleep;
  const logDiagnostic = options.onDiagnostic ?? defaultDiagnosticLogger;
  const requestId = options.requestId ?? crypto.randomUUID();
  const operation = options.operation ?? 'summary_section';
  const model = options.model ?? 'configured-gemini-model';
  const userIdHash = hashIdentifierForDiagnostics(options.userId ?? 'anonymous');

  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const remainingBudgetMs =
      options.deadlineMs !== undefined ? options.deadlineMs - Date.now() : timeoutMs;
    if (options.deadlineMs !== undefined && remainingBudgetMs <= 50) {
      if (lastError) throw lastError;
      const deadlineError = new Error(
        'Gemini request exceeded the overall pipeline timeout budget.',
      ) as Error & { statusCode?: number; code?: string };
      deadlineError.statusCode = 504;
      deadlineError.code = 'TIMEOUT';
      throw deadlineError;
    }

    const attemptTimeoutMs =
      options.deadlineMs !== undefined ? Math.min(timeoutMs, remainingBudgetMs) : timeoutMs;

    const attemptStart = Date.now();
    try {
      const result = await runAttemptWithTimeout(
        (signal) => invokeAttempt({ attempt, signal }),
        attemptTimeoutMs,
        `Gemini request timed out after ${Math.max(1, Math.round(attemptTimeoutMs / 1000))}s.`,
      );
      logDiagnostic({
        timestamp: new Date().toISOString(),
        requestId,
        operation,
        model,
        userIdHash,
        attempt,
        maxAttempts,
        retryable: false,
        durationMs: Math.max(1, Date.now() - attemptStart),
        outcome: 'success',
      });
      return { result, attempts: attempt };
    } catch (error) {
      lastError = error;
      const info = extractUpstreamErrorInfo(error);
      const retryable = attempt < maxAttempts && isRetryableGeminiError(error);
      const computedDelayMs = retryable
        ? computeBackoffDelayMs({
            attempt,
            baseDelayMs,
            maxDelayMs,
            retryAfterMs: info.retryAfterMs,
            random,
          })
        : undefined;

      const remainingAfterAttemptMs =
        options.deadlineMs !== undefined ? options.deadlineMs - Date.now() : Infinity;
      const canRetryWithinDeadline =
        retryable &&
        (options.deadlineMs === undefined ||
          remainingAfterAttemptMs > (computedDelayMs ?? 0) + 150);

      logDiagnostic({
        timestamp: new Date().toISOString(),
        requestId,
        operation,
        model,
        userIdHash,
        attempt,
        maxAttempts,
        statusCode: info.statusCode,
        errorCode:
          error && typeof error === 'object' && 'code' in error
            ? String((error as { code?: unknown }).code)
            : undefined,
        retryable: canRetryWithinDeadline,
        retryDelayMs: canRetryWithinDeadline ? computedDelayMs : undefined,
        durationMs: Math.max(1, Date.now() - attemptStart),
        outcome: canRetryWithinDeadline ? 'retrying' : 'failed',
      });

      if (!canRetryWithinDeadline) {
        throw error;
      }

      if (computedDelayMs && computedDelayMs > 0) {
        await sleep(computedDelayMs);
      }
    }
  }

  throw lastError;
}
