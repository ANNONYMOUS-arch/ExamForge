import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  getActiveUsageLimits,
  getGlobalSpendingPolicy,
  UsageConfigurationError,
} from './server/config/usageLimits';
import {
  IdentityVerificationError,
  parseAllowedOrigins,
  resolveServerUserIdentity,
  type FirebaseTokenVerifier,
} from './server/services/authContext';
import {
  getFirebaseAdminReadiness,
  getFirebaseCloudPersistenceClient,
  getFirebaseFirestoreUsageClient,
  getFirebaseTokenVerifier,
  type FirebaseAdminSdkAdapter,
} from './server/services/firebaseAdmin';
import {
  CloudPersistenceError,
  FirestoreCloudPersistenceRepository,
  type CloudPersistenceClientLike,
} from './server/services/cloudPersistenceRepository';
import {
  GeminiServiceError,
  generateObjQuestionsWithGemini,
  generateTheoryQuestionsWithGemini,
  getConfiguredGeminiModel,
  inspectGeminiModels,
  isGeminiConfigured,
  resolveServerGeminiModel,
  summarizePdfWithGemini,
  verifyQuestionsWithGemini,
  type GenerateObjExamOptions,
  type SummarizePdfOptions,
} from './server/services/geminiService';
import { SlidingWindowRateLimiter } from './server/services/rateLimiter';
import { SessionUsageLedger, sessionUsageLedger } from './server/services/costTracker';
import {
  FirestoreUsageRepository,
  UsagePersistenceError,
  type FirestoreUsageClientLike,
  type UsageRepository,
} from './server/services/usageRepository';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isBundledServer = path.basename(__filename) === 'server.js';
const isProduction =
  process.env.NODE_ENV === 'production' ||
  (isBundledServer && process.env.NODE_ENV !== 'development');

export interface CreateAppOptions {
  enableVite?: boolean;
  usageLedger?: SessionUsageLedger;
  firestoreClient?: FirestoreUsageClientLike;
  cloudPersistenceClient?: CloudPersistenceClientLike;
  cloudPersistenceRepository?: FirestoreCloudPersistenceRepository;
  usageRepository?: UsageRepository;
  env?: Record<string, string | undefined>;
  verifyFirebaseToken?: FirebaseTokenVerifier;
  firebaseAdminSdk?: FirebaseAdminSdkAdapter;
  serviceOverrides?: {
    objInvoker?: GenerateObjExamOptions['invoker'];
    theoryInvoker?: GenerateObjExamOptions['invoker'];
    verifyInvoker?: GenerateObjExamOptions['invoker'];
    summaryInvoker?: SummarizePdfOptions['invoker'];
    summaryConsolidationInvoker?: SummarizePdfOptions['consolidationInvoker'];
    maxRetries?: number;
    retryBaseDelayMs?: number;
    retryMaxDelayMs?: number;
    nowProvider?: () => Date;
  };
}

function sendRouteError(res: Response, error: unknown, fallbackMessage: string): void {
  if (error instanceof IdentityVerificationError) {
    res.status(error.httpStatus).json({
      error: error.message,
      code: error.code,
      retryable: false,
    });
    return;
  }

  if (error instanceof CloudPersistenceError) {
    res.status(error.httpStatus).json({
      error: error.message,
      code: error.code,
      retryable: error.retryable,
    });
    return;
  }

  if (error instanceof UsagePersistenceError) {
    res.status(error.httpStatus).json({
      error: error.message,
      code: error.code,
      retryable: true,
    });
    return;
  }

  if (error instanceof UsageConfigurationError) {
    res.status(500).json({
      error: error.message,
      code: error.code,
      envKey: error.envKey,
      retryable: false,
    });
    return;
  }

  if (error instanceof GeminiServiceError) {
    res.status(error.httpStatus).json({
      error: error.message,
      code: error.code,
      retryable: error.httpStatus === 429 || error.httpStatus >= 500,
    });
    return;
  }

  res.status(500).json({
    error: fallbackMessage,
    code: 'INTERNAL_ERROR',
    retryable: false,
  });
}

export async function createExamForgeApp(options: CreateAppOptions = {}) {
  const app = express();
  const envMap = options.env ?? process.env;
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '6mb' }));

  const allowedOrigins = parseAllowedOrigins([envMap.ALLOWED_ORIGIN, envMap.APP_URL]);
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    if (req.path.startsWith('/api/')) {
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
      const host =
        (typeof req.headers['x-forwarded-host'] === 'string' && req.headers['x-forwarded-host']) ||
        (typeof req.headers.host === 'string' && req.headers.host) ||
        '';
      let isSameHost = false;
      if (origin && host) {
        try {
          isSameHost = new URL(origin).host === host;
        } catch {
          isSameHost = false;
        }
      }
      const isAllowedOrigin = Boolean(origin) && (allowedOrigins.has(origin) || isSameHost);
      if (origin) {
        if (!isAllowedOrigin) {
          res.status(403).json({
            error: 'Origin not allowed by CORS policy.',
            code: 'CORS_FORBIDDEN',
            retryable: false,
          });
          return;
        }
        if (allowedOrigins.has(origin)) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
          res.setHeader('Access-Control-Allow-Credentials', 'true');
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
          res.setHeader(
            'Access-Control-Allow-Headers',
            'Content-Type, Authorization, Idempotency-Key, X-Idempotency-Key',
          );
        }
      }
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }

    next();
  });

  const ledger = options.usageLedger ?? sessionUsageLedger;
  const resolveLimits = () => getActiveUsageLimits({ env: envMap });
  const resolveSpendingPolicy = () => getGlobalSpendingPolicy(envMap);

  let initialRequestsPerMinute = 6;
  try {
    initialRequestsPerMinute = resolveSpendingPolicy().perUserRequestsPerMinute;
  } catch {
    // Allow app to boot and surface UsageConfigurationError cleanly on API calls
  }

  const generationLimiter = new SlidingWindowRateLimiter(initialRequestsPerMinute, 60_000);

  // Eagerly attempt Firebase Admin initialization at startup without crashing when unconfigured
  getFirebaseAdminReadiness({ env: envMap, sdk: options.firebaseAdminSdk });

  const fsClient =
    options.firestoreClient ??
    getFirebaseFirestoreUsageClient({ env: envMap, sdk: options.firebaseAdminSdk });
  const firestoreUsageRepo: UsageRepository | null =
    options.usageRepository ??
    (fsClient
      ? new FirestoreUsageRepository(fsClient, {
          nowProvider: options.serviceOverrides?.nowProvider,
        })
      : null);

  const cloudFsClient =
    options.cloudPersistenceClient ??
    getFirebaseCloudPersistenceClient({ env: envMap, sdk: options.firebaseAdminSdk });
  const cloudPersistenceRepo: FirestoreCloudPersistenceRepository | null =
    options.cloudPersistenceRepository ??
    (cloudFsClient
      ? new FirestoreCloudPersistenceRepository(cloudFsClient, {
          nowProvider: options.serviceOverrides?.nowProvider,
        })
      : null);

  const isUsageTrackingConnected = async (): Promise<boolean> => {
    if (!firestoreUsageRepo) return false;
    if (typeof firestoreUsageRepo.verifyUsable === 'function') {
      return firestoreUsageRepo.verifyUsable();
    }
    return true;
  };

  const isCloudPersistenceConnected = async (): Promise<boolean> => {
    if (!cloudPersistenceRepo) return false;
    return cloudPersistenceRepo.verifyUsable();
  };

  const extractIdempotencyKey = (req: Request): string | undefined => {
    const headerVal = req.get('Idempotency-Key') ?? req.get('X-Idempotency-Key');
    const raw =
      typeof headerVal === 'string' && headerVal.trim()
        ? headerVal
        : typeof req.body?.requestId === 'string'
          ? req.body.requestId
          : undefined;
    if (!raw) return undefined;
    const trimmed = raw.trim();
    return trimmed ? trimmed.slice(0, 128) : undefined;
  };

  const resolveAiUsageOptions = (
    identity: Awaited<ReturnType<typeof resolveServerUserIdentity>>,
    req: Request,
  ) => {
    const idempotencyKey = extractIdempotencyKey(req);
    if (identity.isAuthenticated) {
      if (!firestoreUsageRepo || identity.userId.startsWith('anon:')) {
        throw new UsagePersistenceError(
          'Persistent Firestore usage tracking is unavailable for authenticated accounts. Please retry shortly.',
        );
      }
      return {
        usageLedger: ledger,
        usageRepository: firestoreUsageRepo,
        verifiedUserId: identity.userId,
        idempotencyKey,
      };
    }

    return {
      usageLedger: ledger,
      verifiedUserId: identity.userId,
      idempotencyKey,
    };
  };

  const resolveIdentityOrRespond = async (req: Request, res: Response) => {
    const firebaseVerifier =
      options.verifyFirebaseToken ??
      getFirebaseTokenVerifier({ env: envMap, sdk: options.firebaseAdminSdk });
    return resolveServerUserIdentity(req, res, {
      verifyFirebaseToken: firebaseVerifier,
      allowedOrigins: [envMap.ALLOWED_ORIGIN, envMap.APP_URL],
    });
  };

  app.get('/api/health', async (_req, res) => {
    try {
      const firebaseAdmin = getFirebaseAdminReadiness({
        env: envMap,
        sdk: options.firebaseAdminSdk,
      });
      const limits = resolveLimits();
      const usageTrackingConnected = await isUsageTrackingConnected();
      const cloudPersistenceConnected = await isCloudPersistenceConnected();
      res.json({
        status: 'ok',
        phase: 6,
        geminiConfigured: isGeminiConfigured(),
        geminiModel: getConfiguredGeminiModel(),
        firebaseAdminConfigured: firebaseAdmin.configured,
        persistenceMode: cloudPersistenceConnected ? 'firebase_ready' : 'session_only',
        cloudPersistenceConnected,
        usageTrackingConnected,
        limitsSummary: {
          maxMonthlyVerifications: limits.maxMonthlyVerifications,
          maxMonthlySummaries: limits.maxMonthlySummaries,
          maxSummarySections: limits.maxSummarySections,
          maxSummaryOutputTokens: limits.maxSummaryOutputTokens,
        },
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      sendRouteError(res, error, 'Health check failed due to server configuration error.');
    }
  });

  app.get('/api/gemini/models', async (_req, res) => {
    try {
      const inspection = await inspectGeminiModels();
      res.json(inspection);
    } catch (error) {
      sendRouteError(res, error, 'Unable to inspect available Gemini models.');
    }
  });

  app.get('/api/limits', async (_req, res) => {
    try {
      const usageTrackingConnected = await isUsageTrackingConnected();
      res.json({
        limits: resolveLimits(),
        spendingPolicy: resolveSpendingPolicy(),
        usageTrackingConnected,
      });
    } catch (error) {
      sendRouteError(res, error, 'Unable to read usage limits configuration.');
    }
  });

  app.get('/api/usage', async (req, res) => {
    try {
      const identity = await resolveIdentityOrRespond(req, res);
      const limits = resolveLimits();
      const spendingPolicy = resolveSpendingPolicy();
      const firebaseAdmin = getFirebaseAdminReadiness({
        env: envMap,
        sdk: options.firebaseAdminSdk,
      });
      const now = options.serviceOverrides?.nowProvider?.();

      if (identity.isAuthenticated) {
        if (!firestoreUsageRepo || identity.userId.startsWith('anon:')) {
          throw new UsagePersistenceError(
            'Persistent Firestore usage tracking is unavailable for authenticated accounts.',
          );
        }
        const record = await firestoreUsageRepo.getMonthlyUsage(identity.userId, now);
        const cloudPersistenceConnected = await isCloudPersistenceConnected();
        res.json({
          monthKey: record.monthKey,
          authMode: identity.authMode,
          isAuthenticated: true,
          persistenceMode: cloudPersistenceConnected ? 'firebase_ready' : 'session_only',
          firebaseConfigured: firebaseAdmin.configured,
          usageTrackingConnected: true,
          limits,
          spendingPolicy,
          usage: {
            generationsUsed: record.generationsUsed,
            generationsRemaining: Math.max(0, limits.maxMonthlyGenerations - record.generationsUsed),
            verificationsUsed: record.verificationsUsed,
            verificationsRemaining: Math.max(
              0,
              limits.maxMonthlyVerifications - record.verificationsUsed,
            ),
            summariesUsed: record.summariesUsed,
            summariesRemaining: Math.max(0, limits.maxMonthlySummaries - record.summariesUsed),
            spendUsd: record.spendUsd,
          },
        });
        return;
      }

      const snapshot = ledger.getUserUsageSnapshot(identity.userId, now);
      res.json({
        monthKey: snapshot.monthKey,
        authMode: identity.authMode,
        isAuthenticated: false,
        persistenceMode: 'session_only',
        firebaseConfigured: firebaseAdmin.configured,
        usageTrackingConnected: false,
        limits,
        spendingPolicy,
        usage: {
          generationsUsed: snapshot.generationsUsed,
          generationsRemaining: Math.max(0, limits.maxMonthlyGenerations - snapshot.generationsUsed),
          verificationsUsed: snapshot.verificationsUsed,
          verificationsRemaining: Math.max(
            0,
            limits.maxMonthlyVerifications - snapshot.verificationsUsed,
          ),
          summariesUsed: snapshot.summariesUsed,
          summariesRemaining: Math.max(0, limits.maxMonthlySummaries - snapshot.summariesUsed),
          spendUsd: ledger.getCurrentMonthSpendUsd(now),
        },
      });
    } catch (error) {
      sendRouteError(res, error, 'Unable to resolve monthly usage status.');
    }
  });

  app.post('/api/documents/validate-upload', async (req, res) => {
    try {
      const identity = await resolveIdentityOrRespond(req, res);
      const limits = resolveLimits();
      const fileSizeBytes = Number(req.body?.fileSizeBytes ?? 0);
      const currentMonthlyUploads = Number(req.body?.currentMonthlyUploads ?? 0);

      if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0) {
        res.status(400).json({ allowed: false, error: 'Selected PDF file is empty.' });
        return;
      }

      if (fileSizeBytes > limits.maxUploadFileSizeBytes) {
        res.status(413).json({
          allowed: false,
          error: `File exceeds the configurable ${Math.round(limits.maxUploadFileSizeBytes / (1024 * 1024))} MB upload limit.`,
        });
        return;
      }

      if (currentMonthlyUploads >= limits.maxMonthlyPdfUploads) {
        res.status(429).json({
          allowed: false,
          error: `Monthly upload allowance reached (${limits.maxMonthlyPdfUploads} PDFs/month).`,
        });
        return;
      }

      const usageTrackingConnected = identity.isAuthenticated
        ? await isUsageTrackingConnected()
        : false;
      res.json({
        allowed: true,
        maxUploadFileSizeBytes: limits.maxUploadFileSizeBytes,
        remainingMonthlyUploads: Math.max(0, limits.maxMonthlyPdfUploads - currentMonthlyUploads),
        usageTrackingConnected,
      });
    } catch (error) {
      sendRouteError(res, error, 'Unable to validate upload policy.');
    }
  });

  app.post('/api/exams/generate', async (req, res) => {
    try {
      const identity = await resolveIdentityOrRespond(req, res);
      const limits = resolveLimits();
      const spendingPolicy = resolveSpendingPolicy();

      const limiterKey = `${req.ip || 'unknown'}:${identity.userId}`;
      const rateDecision = generationLimiter.check(limiterKey);
      if (!rateDecision.allowed) {
        res.status(429).json({
          error: 'Rate limit exceeded. Please wait before submitting another generation request.',
          code: 'RATE_LIMITED',
          retryable: true,
          resetAfterMs: rateDecision.resetAfterMs,
        });
        return;
      }

      const requestedModel = resolveServerGeminiModel(req.body?.model);
      const aiUsageOptions = resolveAiUsageOptions(identity, req);
      const result = await generateObjQuestionsWithGemini(req.body, {
        model: requestedModel,
        limits,
        spendingPolicy,
        ...aiUsageOptions,
        invoker: options.serviceOverrides?.objInvoker,
        maxRetries: options.serviceOverrides?.maxRetries,
        retryBaseDelayMs: options.serviceOverrides?.retryBaseDelayMs,
        retryMaxDelayMs: options.serviceOverrides?.retryMaxDelayMs,
        nowProvider: options.serviceOverrides?.nowProvider,
      });
      res.status(200).json(result);
    } catch (error) {
      sendRouteError(res, error, 'Unexpected server error during exam generation.');
    }
  });

  app.post('/api/exams/generate-theory', async (req, res) => {
    try {
      const identity = await resolveIdentityOrRespond(req, res);
      const limits = resolveLimits();
      const spendingPolicy = resolveSpendingPolicy();

      const limiterKey = `${req.ip || 'unknown'}:${identity.userId}`;
      const rateDecision = generationLimiter.check(limiterKey);
      if (!rateDecision.allowed) {
        res.status(429).json({
          error: 'Rate limit exceeded. Please wait before submitting another generation request.',
          code: 'RATE_LIMITED',
          retryable: true,
          resetAfterMs: rateDecision.resetAfterMs,
        });
        return;
      }

      const requestedModel = resolveServerGeminiModel(req.body?.model);
      const aiUsageOptions = resolveAiUsageOptions(identity, req);
      const result = await generateTheoryQuestionsWithGemini(req.body, {
        model: requestedModel,
        limits,
        spendingPolicy,
        ...aiUsageOptions,
        invoker: options.serviceOverrides?.theoryInvoker,
        maxRetries: options.serviceOverrides?.maxRetries,
        retryBaseDelayMs: options.serviceOverrides?.retryBaseDelayMs,
        retryMaxDelayMs: options.serviceOverrides?.retryMaxDelayMs,
        nowProvider: options.serviceOverrides?.nowProvider,
      });
      res.status(200).json(result);
    } catch (error) {
      sendRouteError(res, error, 'Unexpected server error during theory question generation.');
    }
  });

  app.post('/api/exams/verify', async (req, res) => {
    try {
      const identity = await resolveIdentityOrRespond(req, res);
      const limits = resolveLimits();
      const spendingPolicy = resolveSpendingPolicy();

      const limiterKey = `${req.ip || 'unknown'}:${identity.userId}`;
      const rateDecision = generationLimiter.check(limiterKey);
      if (!rateDecision.allowed) {
        res.status(429).json({
          error: 'Rate limit exceeded. Please wait before submitting another verification request.',
          code: 'RATE_LIMITED',
          retryable: true,
          resetAfterMs: rateDecision.resetAfterMs,
        });
        return;
      }

      const requestedModel = resolveServerGeminiModel(req.body?.model);
      const aiUsageOptions = resolveAiUsageOptions(identity, req);
      const result = await verifyQuestionsWithGemini(req.body, {
        model: requestedModel,
        limits,
        spendingPolicy,
        ...aiUsageOptions,
        invoker: options.serviceOverrides?.verifyInvoker,
        maxRetries: options.serviceOverrides?.maxRetries,
        retryBaseDelayMs: options.serviceOverrides?.retryBaseDelayMs,
        retryMaxDelayMs: options.serviceOverrides?.retryMaxDelayMs,
        nowProvider: options.serviceOverrides?.nowProvider,
      });
      res.status(200).json(result);
    } catch (error) {
      sendRouteError(res, error, 'Unexpected server error during answer verification.');
    }
  });

  app.post('/api/summaries/generate', async (req, res) => {
    const wantsStream = Boolean(req.headers.accept?.includes('text/event-stream'));

    try {
      const identity = await resolveIdentityOrRespond(req, res);
      const limits = resolveLimits();
      const spendingPolicy = resolveSpendingPolicy();

      const limiterKey = `${req.ip || 'unknown'}:${identity.userId}`;
      const rateDecision = generationLimiter.check(limiterKey);
      if (!rateDecision.allowed) {
        res.status(429).json({
          error: 'Rate limit exceeded. Please wait before submitting another summary request.',
          code: 'RATE_LIMITED',
          retryable: true,
          resetAfterMs: rateDecision.resetAfterMs,
        });
        return;
      }

      const requestedModel = resolveServerGeminiModel(req.body?.model);
      const aiUsageOptions = resolveAiUsageOptions(identity, req);

      if (!wantsStream) {
        const result = await summarizePdfWithGemini(req.body, {
          model: requestedModel,
          limits,
          spendingPolicy,
          ...aiUsageOptions,
          invoker: options.serviceOverrides?.summaryInvoker,
          consolidationInvoker: options.serviceOverrides?.summaryConsolidationInvoker,
          maxRetries: options.serviceOverrides?.maxRetries,
          retryBaseDelayMs: options.serviceOverrides?.retryBaseDelayMs,
          retryMaxDelayMs: options.serviceOverrides?.retryMaxDelayMs,
          nowProvider: options.serviceOverrides?.nowProvider,
        });
        res.status(200).json(result);
        return;
      }

      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      let clientClosed = false;
      req.on('close', () => {
        clientClosed = true;
      });

      const writeSse = (event: string, data: unknown) => {
        if (clientClosed || res.writableEnded) return;
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      const keepAliveTimer = setInterval(() => {
        if (!clientClosed && !res.writableEnded) {
          res.write(': keepalive\n\n');
        }
      }, 8_000);

      try {
        const result = await summarizePdfWithGemini(req.body, {
          model: requestedModel,
          limits,
          spendingPolicy,
          ...aiUsageOptions,
          invoker: options.serviceOverrides?.summaryInvoker,
          consolidationInvoker: options.serviceOverrides?.summaryConsolidationInvoker,
          maxRetries: options.serviceOverrides?.maxRetries,
          retryBaseDelayMs: options.serviceOverrides?.retryBaseDelayMs,
          retryMaxDelayMs: options.serviceOverrides?.retryMaxDelayMs,
          nowProvider: options.serviceOverrides?.nowProvider,
          onProgress: (progressEvent) => {
            writeSse('progress', progressEvent);
          },
        });
        writeSse('result', result);
        if (!res.writableEnded) res.end();
      } catch (streamError) {
        if (streamError instanceof UsagePersistenceError) {
          writeSse('error', {
            error: streamError.message,
            code: streamError.code,
            status: streamError.httpStatus,
            retryable: true,
          });
        } else if (streamError instanceof GeminiServiceError) {
          writeSse('error', {
            error: streamError.message,
            code: streamError.code,
            status: streamError.httpStatus,
            retryable: streamError.httpStatus === 429 || streamError.httpStatus >= 500,
          });
        } else if (streamError instanceof UsageConfigurationError) {
          writeSse('error', {
            error: streamError.message,
            code: streamError.code,
            status: 500,
            retryable: false,
          });
        } else {
          writeSse('error', {
            error: 'Unexpected server error during smart summary generation.',
            code: 'INTERNAL_ERROR',
            status: 500,
            retryable: false,
          });
        }
        if (!res.writableEnded) res.end();
      } finally {
        clearInterval(keepAliveTimer);
      }
    } catch (error) {
      if (!res.headersSent) {
        sendRouteError(res, error, 'Unexpected server error during smart summary generation.');
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  const requireAuthenticatedPersistence = async (req: Request, res: Response) => {
    const identity = await resolveIdentityOrRespond(req, res);
    if (!identity.isAuthenticated || identity.userId.startsWith('anon:')) {
      throw new IdentityVerificationError(
        'Sign in with an authenticated account to access cloud persistence.',
        401,
        'AUTHENTICATION_REQUIRED',
      );
    }
    if (!cloudPersistenceRepo) {
      throw new CloudPersistenceError(
        'Cloud persistence is unavailable in this environment.',
        503,
        'PERSISTENCE_ERROR',
        true,
      );
    }
    return { identity, repo: cloudPersistenceRepo };
  };

  const parsePaginationQuery = (req: Request): { limit?: number; cursor?: string } => {
    const rawLimit = req.query.limit;
    let limit: number | undefined;
    if (rawLimit !== undefined && rawLimit !== '') {
      const parsed = Number(rawLimit);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new CloudPersistenceError(
          'Pagination limit must be a positive integer.',
          400,
          'VALIDATION_ERROR',
          false,
        );
      }
      limit = parsed;
    }
    const cursor = typeof req.query.cursor === 'string' && req.query.cursor.trim()
      ? req.query.cursor.trim()
      : undefined;
    return { limit, cursor };
  };

  app.get('/api/persistence/documents', async (req, res) => {
    try {
      const { identity, repo } = await requireAuthenticatedPersistence(req, res);
      const result = await repo.listDocuments(identity.userId, parsePaginationQuery(req));
      res.status(200).json(result);
    } catch (error) {
      sendRouteError(res, error, 'Unable to load saved documents.');
    }
  });

  app.post('/api/persistence/documents', async (req, res) => {
    try {
      const { identity, repo } = await requireAuthenticatedPersistence(req, res);
      const saved = await repo.saveDocumentWithChunks(identity.userId, req.body);
      res.status(200).json(saved);
    } catch (error) {
      sendRouteError(res, error, 'Unable to save document to cloud persistence.');
    }
  });

  app.get('/api/persistence/documents/:documentId', async (req, res) => {
    try {
      const { identity, repo } = await requireAuthenticatedPersistence(req, res);
      const includeChunks = req.query.includeChunks !== 'false';
      if (includeChunks) {
        const result = await repo.getDocumentChunks(identity.userId, req.params.documentId);
        res.status(200).json(result);
        return;
      }
      const document = await repo.getDocument(identity.userId, req.params.documentId);
      if (!document) {
        res.status(404).json({ error: 'Document not found.', code: 'NOT_FOUND', retryable: false });
        return;
      }
      res.status(200).json({ document });
    } catch (error) {
      sendRouteError(res, error, 'Unable to load document record.');
    }
  });

  app.get('/api/persistence/documents/:documentId/chunks', async (req, res) => {
    try {
      const { identity, repo } = await requireAuthenticatedPersistence(req, res);
      const result = await repo.getDocumentChunks(identity.userId, req.params.documentId);
      res.status(200).json(result);
    } catch (error) {
      sendRouteError(res, error, 'Unable to load extracted document text chunks.');
    }
  });

  app.delete('/api/persistence/documents/:documentId', async (req, res) => {
    try {
      const { identity, repo } = await requireAuthenticatedPersistence(req, res);
      const result = await repo.deleteDocument(identity.userId, req.params.documentId);
      res.status(200).json(result);
    } catch (error) {
      sendRouteError(res, error, 'Unable to delete document from cloud persistence.');
    }
  });

  app.get('/api/persistence/question-sets', async (req, res) => {
    try {
      const { identity, repo } = await requireAuthenticatedPersistence(req, res);
      const result = await repo.listQuestionSets(identity.userId, parsePaginationQuery(req));
      res.status(200).json(result);
    } catch (error) {
      sendRouteError(res, error, 'Unable to load saved question sets.');
    }
  });

  app.post('/api/persistence/question-sets', async (req, res) => {
    try {
      const { identity, repo } = await requireAuthenticatedPersistence(req, res);
      const questionSet = await repo.saveQuestionSet(identity.userId, req.body);
      res.status(200).json({ questionSet });
    } catch (error) {
      sendRouteError(res, error, 'Unable to save question set to cloud persistence.');
    }
  });

  app.get('/api/persistence/question-sets/:questionSetId', async (req, res) => {
    try {
      const { identity, repo } = await requireAuthenticatedPersistence(req, res);
      const questionSet = await repo.getQuestionSet(identity.userId, req.params.questionSetId);
      if (!questionSet) {
        res.status(404).json({ error: 'Question set not found.', code: 'NOT_FOUND', retryable: false });
        return;
      }
      res.status(200).json({ questionSet });
    } catch (error) {
      sendRouteError(res, error, 'Unable to load question set.');
    }
  });

  app.delete('/api/persistence/question-sets/:questionSetId', async (req, res) => {
    try {
      const { identity, repo } = await requireAuthenticatedPersistence(req, res);
      const result = await repo.deleteQuestionSet(identity.userId, req.params.questionSetId);
      res.status(200).json(result);
    } catch (error) {
      sendRouteError(res, error, 'Unable to delete question set from cloud persistence.');
    }
  });

  app.get('/api/persistence/summaries', async (req, res) => {
    try {
      const { identity, repo } = await requireAuthenticatedPersistence(req, res);
      const result = await repo.listSummaries(identity.userId, parsePaginationQuery(req));
      res.status(200).json(result);
    } catch (error) {
      sendRouteError(res, error, 'Unable to load saved smart summaries.');
    }
  });

  app.post('/api/persistence/summaries', async (req, res) => {
    try {
      const { identity, repo } = await requireAuthenticatedPersistence(req, res);
      const summary = await repo.saveSummary(identity.userId, req.body);
      res.status(200).json({ summary });
    } catch (error) {
      sendRouteError(res, error, 'Unable to save smart summary to cloud persistence.');
    }
  });

  app.get('/api/persistence/summaries/:summaryId', async (req, res) => {
    try {
      const { identity, repo } = await requireAuthenticatedPersistence(req, res);
      const summary = await repo.getSummary(identity.userId, req.params.summaryId);
      if (!summary) {
        res.status(404).json({ error: 'Summary not found.', code: 'NOT_FOUND', retryable: false });
        return;
      }
      res.status(200).json({ summary });
    } catch (error) {
      sendRouteError(res, error, 'Unable to load smart summary.');
    }
  });

  app.delete('/api/persistence/summaries/:summaryId', async (req, res) => {
    try {
      const { identity, repo } = await requireAuthenticatedPersistence(req, res);
      const result = await repo.deleteSummary(identity.userId, req.params.summaryId);
      res.status(200).json(result);
    } catch (error) {
      sendRouteError(res, error, 'Unable to delete smart summary from cloud persistence.');
    }
  });

  app.get('/api/persistence/verifications', async (req, res) => {
    try {
      const { identity, repo } = await requireAuthenticatedPersistence(req, res);
      const { limit, cursor } = parsePaginationQuery(req);
      const questionSetId =
        typeof req.query.questionSetId === 'string' && req.query.questionSetId.trim()
          ? req.query.questionSetId.trim()
          : undefined;
      const result = await repo.listVerificationResults(identity.userId, {
        questionSetId,
        limit,
        cursor,
      });
      res.status(200).json(result);
    } catch (error) {
      sendRouteError(res, error, 'Unable to load verification history.');
    }
  });

  app.post('/api/persistence/verifications', async (req, res) => {
    try {
      const { identity, repo } = await requireAuthenticatedPersistence(req, res);
      const saved = await repo.saveVerificationResult(identity.userId, req.body);
      res.status(200).json(saved);
    } catch (error) {
      sendRouteError(res, error, 'Unable to save verification result to cloud persistence.');
    }
  });

  app.get('/api/persistence/verifications/:verificationId', async (req, res) => {
    try {
      const { identity, repo } = await requireAuthenticatedPersistence(req, res);
      const record = await repo.getVerificationResult(
        identity.userId,
        req.params.verificationId,
      );
      if (!record) {
        res.status(404).json({ error: 'Verification record not found.', code: 'NOT_FOUND', retryable: false });
        return;
      }
      res.status(200).json({ record });
    } catch (error) {
      sendRouteError(res, error, 'Unable to load verification result.');
    }
  });

  app.delete('/api/persistence/verifications/:verificationId', async (req, res) => {
    try {
      const { identity, repo } = await requireAuthenticatedPersistence(req, res);
      const result = await repo.deleteVerificationResult(
        identity.userId,
        req.params.verificationId,
      );
      res.status(200).json(result);
    } catch (error) {
      sendRouteError(res, error, 'Unable to delete verification result.');
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({
      error: 'API endpoint not found.',
      code: 'NOT_FOUND',
      retryable: false,
    });
  });

  const shouldEnableVite = options.enableVite ?? !isProduction;
  if (shouldEnableVite) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (options.enableVite !== false) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  return app;
}

async function startServer() {
  const app = await createExamForgeApp();
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`ExamForge server listening on http://localhost:${PORT}`);
  });
  // Keep reverse-proxy idle timeouts and request deadlines safely above 75s AI deadlines
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 120_000;
  return server;
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectExecution) {
  startServer().catch((error) => {
    console.error('Failed to start ExamForge server:', error);
    process.exit(1);
  });
}
