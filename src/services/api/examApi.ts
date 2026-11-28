import type {
  BackendHealthStatus,
  ExamGenerationRequestPayload,
  ExamGenerationResponse,
  FreeUsageLimits,
  GlobalSpendingPolicy,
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
  ) {
    super(message);
    this.name = 'ExamApiError';
  }
}

export async function fetchBackendHealth(): Promise<BackendHealthStatus | null> {
  try {
    const response = await fetch('/api/health');
    if (!response.ok) return null;
    return (await response.json()) as BackendHealthStatus;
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
    const response = await fetch('/api/limits');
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
    const response = await fetch('/api/documents/validate-upload', {
      method: 'POST',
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

async function postGenerationRequest<TResponse>(
  url: string,
  payload: unknown,
): Promise<TResponse> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new ExamApiError(
      'Unable to reach the ExamForge server. Verify your connection and retry.',
      0,
      'NETWORK_ERROR',
    );
  }

  let parsedBody: unknown = null;
  try {
    parsedBody = await response.json();
  } catch {
    parsedBody = null;
  }

  if (!response.ok) {
    const errRecord = (parsedBody ?? {}) as { error?: string; code?: string };
    throw new ExamApiError(
      errRecord.error ?? `Exam generation failed with status ${response.status}.`,
      response.status,
      errRecord.code,
    );
  }

  return parsedBody as TResponse;
}
