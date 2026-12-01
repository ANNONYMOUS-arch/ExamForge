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
  configuredBaseUrl: string | undefined = import.meta.env?.VITE_API_BASE_URL,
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
    return `${parsed.origin}${parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '')}${normalizedPath}`;
  } catch {
    return normalizedPath;
  }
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
    const response = await fetch(resolveApiUrl('/api/usage'), { credentials: 'include' });
    if (!response.ok) return null;
    return (await response.json()) as ServerUsageStatusResponse;
  } catch {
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
}): Promise<{ allowed: boolean; error?: string }> {
  try {
    const response = await fetch(resolveApiUrl('/api/documents/validate-upload'), {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const data = (await response.json()) as { allowed?: boolean; error?: string };
    if (!response.ok || data.allowed === false) {
      return {
        allowed: false,
        error: data.error ?? 'Upload rejected by usage policy.',
      };
    }
    return { allowed: true };
  } catch {
    // Allow local policy check to govern if offline/unavailable without faking tracking
    return { allowed: true };
  }
}

export async function generateObjectiveExam(
  payload: ExamGenerationRequestPayload,
): Promise<ExamGenerationResponse> {
  return postGenerationRequest<ExamGenerationResponse>('/api/exams/generate', payload);
}

export async function generateTheoryExam(
  payload: TheoryGenerationRequestPayload,
): Promise<TheoryGenerationResponse> {
  return postGenerationRequest<TheoryGenerationResponse>(
    '/api/exams/generate-theory',
    payload,
  );
}

export async function verifyQuestionSet(
  payload: VerificationRequestPayload,
): Promise<VerificationResponse> {
  return postGenerationRequest<VerificationResponse>('/api/exams/verify', payload);
}

export async function generateSmartSummary(
  payload: SummaryGenerationRequestPayload,
  options?: {
    onProgress?: (event: SummaryPipelineProgressEvent) => void;
  },
): Promise<SummaryGenerationResponse> {
  if (!options?.onProgress) {
    return postGenerationRequest<SummaryGenerationResponse>('/api/summaries/generate', payload);
  }

  let response: Response;
  try {
    response = await fetch(resolveApiUrl('/api/summaries/generate'), {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream, application/json',
      },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new ExamApiError(
      'Unable to reach the ExamForge server. Verify your connection and retry.',
      0,
      'NETWORK_ERROR',
      true,
    );
  }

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
): Promise<TResponse> {
  let response: Response;
  try {
    response = await fetch(resolveApiUrl(url), {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new ExamApiError(
      'Unable to reach the ExamForge server. Verify your connection and retry.',
      0,
      'NETWORK_ERROR',
      true,
    );
  }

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
