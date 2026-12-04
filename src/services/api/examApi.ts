import type {
  BackendHealthStatus,
  ExamGenerationRequestPayload,
  ExamGenerationResponse,
  FreeUsageLimits,
  GlobalSpendingPolicy,
  ServerUsageStatusResponse,
  SummaryGenerationRequestPayload,
  SummaryGenerationResponse,
  SummaryPipelineProgressEvent,
  TheoryGenerationRequestPayload,
  TheoryGenerationResponse,
  VerificationRequestPayload,
  VerificationResponse,
} from '../../types/domain';
import {
  DEFAULT_FREE_USAGE_LIMITS,
  DEFAULT_GLOBAL_SPENDING_POLICY,
} from '../../config/usagePolicy';
import { firebaseAuthService } from '../firebase/authService';
import {
  getGuestSessionHeaderMap,
  notifyGuestSessionExpired,
  updateRotatedGuestFallback,
} from './guestSessionClient';

export type ApiAuthTokenProvider = (forceRefresh?: boolean) => Promise<string | null>;

const DEFAULT_TOKEN_PROVIDER: ApiAuthTokenProvider = (forceRefresh = false) =>
  firebaseAuthService.getCurrentIdToken(forceRefresh);

let activeAuthTokenProvider: ApiAuthTokenProvider = DEFAULT_TOKEN_PROVIDER;

export function setApiAuthTokenProvider(provider: ApiAuthTokenProvider | null): void {
  activeAuthTokenProvider = provider ?? DEFAULT_TOKEN_PROVIDER;
}

export function resetApiAuthTokenProvider(): void {
  activeAuthTokenProvider = DEFAULT_TOKEN_PROVIDER;
}

function createClientIdempotencyKey(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `ef-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export class ExamApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly retryable?: boolean,
  ) {
    super(message);
    this.name = 'ExamApiError';
  }
}

export function resolveApiUrl(
  endpointPath: string,
  configuredBaseUrl: string | undefined = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL,
): string {
  const normalizedPath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;
  const trimmedBase = configuredBaseUrl?.trim().replace(/\/+$/, '') ?? '';
  if (!trimmedBase) {
    return normalizedPath;
  }
  try {
    const parsed = new URL(trimmedBase);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return normalizedPath;
    }
    if (
      typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
      parsed.hostname !== 'localhost' &&
      parsed.hostname !== '127.0.0.1'
    ) {
      return normalizedPath;
    }
    return `${parsed.origin}${parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '')}${normalizedPath}`;
  } catch {
    return normalizedPath;
  }
}

async function resolveAuthHeaderMap(
  forceRefresh = false,
): Promise<Record<string, string>> {
  let token: string | null = null;
  try {
    token = await activeAuthTokenProvider(forceRefresh);
  } catch {
    throw new ExamApiError(
      'Unable to verify your login session. Please sign in again.',
      401,
      'TOKEN_RETRIEVAL_FAILED',
      false,
    );
  }

  if (token === null) {
    return {};
  }

  const trimmed = typeof token === 'string' ? token.trim() : '';
  if (!trimmed) {
    throw new ExamApiError(
      'Unable to verify your login session. Please sign in again.',
      401,
      'TOKEN_RETRIEVAL_FAILED',
      false,
    );
  }

  return {
    Authorization: `Bearer ${trimmed}`,
  };
}

export async function fetchWithDynamicFirebaseAuth(
  endpointPath: string,
  init: RequestInit = {},
): Promise<{ response: Response; usedBearerAuth: boolean }> {
  const authHeaders = await resolveAuthHeaderMap(false);
  const usedBearerAuth = Boolean(authHeaders.Authorization);
  const guestHeaders = usedBearerAuth ? {} : getGuestSessionHeaderMap();
  const buildInit = (extraHeaders: Record<string, string>): RequestInit => {
    const baseHeaders =
      init.headers && !(init.headers instanceof Headers) && !Array.isArray(init.headers)
        ? (init.headers as Record<string, string>)
        : {};
    return {
      ...init,
      credentials: init.credentials ?? 'include',
      headers: {
        ...baseHeaders,
        ...extraHeaders,
      },
    };
  };

  let response: Response;
  try {
    response = await fetch(
      resolveApiUrl(endpointPath),
      buildInit({ ...guestHeaders, ...authHeaders }),
    );
  } catch {
    throw new ExamApiError(
      'Unable to reach the ExamForge server. Verify your connection and retry.',
      0,
      'NETWORK_ERROR',
      true,
    );
  }

  updateRotatedGuestFallback(response.headers);

  if (response.status === 401 && usedBearerAuth) {
    const refreshedHeaders = await resolveAuthHeaderMap(true);
    if (!refreshedHeaders.Authorization) {
      throw new ExamApiError(
        'Unable to verify your login session. Please sign in again.',
        401,
        'TOKEN_RETRIEVAL_FAILED',
        false,
      );
    }
    try {
      response = await fetch(resolveApiUrl(endpointPath), buildInit(refreshedHeaders));
    } catch {
      throw new ExamApiError(
        'Unable to reach the ExamForge server. Verify your connection and retry.',
        0,
        'NETWORK_ERROR',
        true,
      );
    }
  } else if (response.status === 401 && !usedBearerAuth) {
    try {
      const cloned = response.clone();
      const errBody = (await cloned.json()) as { code?: string; error?: string };
      if (
        errBody.code === 'GUEST_SESSION_EXPIRED' ||
        errBody.code === 'GUEST_SESSION_REVOKED' ||
        errBody.code === 'INVALID_GUEST_SESSION' ||
        errBody.code === 'GUEST_SESSION_REQUIRED'
      ) {
        notifyGuestSessionExpired(
          errBody.code,
          errBody.error ?? 'Your demo workspace session is no longer active.',
        );
      }
    } catch {
      // Ignore JSON parsing failures on non-JSON error responses
    }
  }

  return { response, usedBearerAuth };
}

export async function fetchBackendHealth(): Promise<BackendHealthStatus | null> {
  try {
    const response = await fetch(resolveApiUrl('/api/health'), { credentials: 'include' });
    if (!response.ok) return null;
    return (await response.json()) as BackendHealthStatus;
  } catch {
    return null;
  }
}

export async function fetchServerUsage(): Promise<ServerUsageStatusResponse | null> {
  try {
    const { response } = await fetchWithDynamicFirebaseAuth('/api/usage', {
      method: 'GET',
      credentials: 'include',
    });
    if (!response.ok) return null;
    return (await response.json()) as ServerUsageStatusResponse;
  } catch (error) {
    if (error instanceof ExamApiError && error.code === 'TOKEN_RETRIEVAL_FAILED') {
      throw error;
    }
    return null;
  }
}

export async function fetchActiveUsageLimits(): Promise<{
  limits: FreeUsageLimits;
  spendingPolicy: GlobalSpendingPolicy;
  usageTrackingConnected: boolean;
}> {
  try {
    const response = await fetch(resolveApiUrl('/api/limits'), { credentials: 'include' });
    if (!response.ok) {
      throw new Error('Failed to load limits');
    }
    return (await response.json()) as {
      limits: FreeUsageLimits;
      spendingPolicy: GlobalSpendingPolicy;
      usageTrackingConnected: boolean;
    };
  } catch {
    return {
      limits: DEFAULT_FREE_USAGE_LIMITS,
      spendingPolicy: DEFAULT_GLOBAL_SPENDING_POLICY,
      usageTrackingConnected: false,
    };
  }
}

export async function validateUploadWithServerPolicy(input: {
  fileSizeBytes: number;
  currentMonthlyUploads: number;
}): Promise<{ allowed: boolean; error?: string; uploadsUsed?: number }> {
  try {
    const { response } = await fetchWithDynamicFirebaseAuth('/api/documents/validate-upload', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const data = (await response.json()) as {
      allowed?: boolean;
      error?: string;
      uploadsUsed?: number;
    };
    if (!response.ok || data.allowed === false) {
      return {
        allowed: false,
        error: data.error ?? 'Upload rejected by usage policy.',
        uploadsUsed: data.uploadsUsed,
      };
    }
    return { allowed: true, uploadsUsed: data.uploadsUsed };
  } catch (error) {
    if (error instanceof ExamApiError && error.code === 'TOKEN_RETRIEVAL_FAILED') {
      throw error;
    }
    // Allow local policy check to govern if offline/unavailable without faking tracking
    return { allowed: true };
  }
}

export async function generateObjectiveExam(
  payload: ExamGenerationRequestPayload,
  options?: { idempotencyKey?: string },
): Promise<ExamGenerationResponse> {
  return postGenerationRequest<ExamGenerationResponse>('/api/exams/generate', payload, {
    idempotencyKey: options?.idempotencyKey ?? createClientIdempotencyKey(),
  });
}

export async function generateTheoryExam(
  payload: TheoryGenerationRequestPayload,
  options?: { idempotencyKey?: string },
): Promise<TheoryGenerationResponse> {
  return postGenerationRequest<TheoryGenerationResponse>('/api/exams/generate-theory', payload, {
    idempotencyKey: options?.idempotencyKey ?? createClientIdempotencyKey(),
  });
}

export async function verifyQuestionSet(
  payload: VerificationRequestPayload,
  options?: { idempotencyKey?: string },
): Promise<VerificationResponse> {
  return postGenerationRequest<VerificationResponse>('/api/exams/verify', payload, {
    idempotencyKey: options?.idempotencyKey ?? createClientIdempotencyKey(),
  });
}

export async function generateSmartSummary(
  payload: SummaryGenerationRequestPayload,
  options?: {
    onProgress?: (event: SummaryPipelineProgressEvent) => void;
    idempotencyKey?: string;
  },
): Promise<SummaryGenerationResponse> {
  const idempotencyKey = options?.idempotencyKey ?? createClientIdempotencyKey();

  if (!options?.onProgress) {
    return postGenerationRequest<SummaryGenerationResponse>('/api/summaries/generate', payload, {
      idempotencyKey,
    });
  }

  const { response } = await fetchWithDynamicFirebaseAuth('/api/summaries/generate', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream, application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(payload),
  });

  const contentType = response.headers.get('content-type') ?? '';
  if (!response.ok || !contentType.includes('text/event-stream') || !response.body) {
    let parsedBody: unknown = null;
    try {
      parsedBody = await response.json();
    } catch {
      parsedBody = null;
    }

    if (!response.ok) {
      const errRecord = (parsedBody ?? {}) as {
        error?: string;
        code?: string;
        retryable?: boolean;
      };
      const isRetryable =
        typeof errRecord.retryable === 'boolean'
          ? errRecord.retryable
          : response.status === 429 || response.status >= 500;
      throw new ExamApiError(
        errRecord.error ?? `Request failed with status ${response.status}.`,
        response.status,
        errRecord.code,
        isRetryable,
      );
    }

    return parsedBody as SummaryGenerationResponse;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalResult: SummaryGenerationResponse | null = null;

  const processEventBlock = (rawBlock: string) => {
    const trimmed = rawBlock.trim();
    if (!trimmed || trimmed.startsWith(':')) return;

    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) return;

    const payloadText = dataLines.join('\n');
    let parsed: unknown;
    try {
      parsed = JSON.parse(payloadText);
    } catch {
      return;
    }

    if (eventName === 'progress') {
      options.onProgress?.(parsed as SummaryPipelineProgressEvent);
    } else if (eventName === 'result') {
      finalResult = parsed as SummaryGenerationResponse;
    } else if (eventName === 'error') {
      const errObj = parsed as {
        error?: string;
        code?: string;
        status?: number;
        retryable?: boolean;
      };
      throw new ExamApiError(
        errObj.error ?? 'Smart summary generation failed.',
        errObj.status ?? 502,
        errObj.code,
        Boolean(errObj.retryable),
      );
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let boundaryIdx = buffer.indexOf('\n\n');
    while (boundaryIdx !== -1) {
      const block = buffer.slice(0, boundaryIdx);
      buffer = buffer.slice(boundaryIdx + 2);
      processEventBlock(block);
      boundaryIdx = buffer.indexOf('\n\n');
    }
  }

  if (buffer.trim()) {
    processEventBlock(buffer);
  }

  if (!finalResult) {
    throw new ExamApiError(
      'The summary stream ended before completion. Please retry or try a single chapter/section.',
      504,
      'TIMEOUT',
      true,
    );
  }

  return finalResult;
}

async function postGenerationRequest<TResponse>(
  url: string,
  payload: unknown,
  options?: { idempotencyKey?: string },
): Promise<TResponse> {
  const { response } = await fetchWithDynamicFirebaseAuth(url, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(options?.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
    },
    body: JSON.stringify(payload),
  });

  let parsedBody: unknown = null;
  try {
    parsedBody = await response.json();
  } catch {
    parsedBody = null;
  }

  if (!response.ok) {
    const errRecord = (parsedBody ?? {}) as {
      error?: string;
      code?: string;
      retryable?: boolean;
    };
    const isRetryable =
      typeof errRecord.retryable === 'boolean'
        ? errRecord.retryable
        : response.status === 429 || response.status >= 500;
    throw new ExamApiError(
      errRecord.error ?? `Request failed with status ${response.status}.`,
      response.status,
      errRecord.code,
      isRetryable,
    );
  }

  return parsedBody as TResponse;
}
