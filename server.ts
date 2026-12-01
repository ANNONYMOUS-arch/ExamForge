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
import { getFirebaseAdminReadiness } from './server/services/firebaseAdmin';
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
  env?: Record<string, string | undefined>;
  verifyFirebaseToken?: FirebaseTokenVerifier;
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
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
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

  const resolveIdentityOrRespond = async (req: Request, res: Response) => {
    return resolveServerUserIdentity(req, res, {
      verifyFirebaseToken: options.verifyFirebaseToken,
      allowedOrigins: [envMap.ALLOWED_ORIGIN, envMap.APP_URL],
    });
  };

  app.get('/api/health', (_req, res) => {
    try {
      const firebaseAdmin = getFirebaseAdminReadiness();
      const limits = resolveLimits();
      res.json({
        status: 'ok',
        phase: 6,
        geminiConfigured: isGeminiConfigured(),
        geminiModel: getConfiguredGeminiModel(),
        firebaseAdminConfigured: firebaseAdmin.configured,
        persistenceMode: firebaseAdmin.persistenceMode,
        usageTrackingConnected: false,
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

  app.get('/api/limits', (_req, res) => {
    try {
      res.json({
        limits: resolveLimits(),
        spendingPolicy: resolveSpendingPolicy(),
        usageTrackingConnected: false,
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
      const firebaseAdmin = getFirebaseAdminReadiness();
      const now = options.serviceOverrides?.nowProvider?.();
      const snapshot = ledger.getUserUsageSnapshot(identity.userId, now);

      res.json({
        monthKey: snapshot.monthKey,
        authMode: identity.authMode,
        isAuthenticated: identity.isAuthenticated,
        persistenceMode: firebaseAdmin.persistenceMode,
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
      await resolveIdentityOrRespond(req, res);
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

      res.json({
        allowed: true,
        maxUploadFileSizeBytes: limits.maxUploadFileSizeBytes,
        remainingMonthlyUploads: Math.max(0, limits.maxMonthlyPdfUploads - currentMonthlyUploads),
        usageTrackingConnected: false,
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
      const result = await generateObjQuestionsWithGemini(req.body, {
        model: requestedModel,
        limits,
        spendingPolicy,
        usageLedger: ledger,
        verifiedUserId: identity.userId,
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
      const result = await generateTheoryQuestionsWithGemini(req.body, {
        model: requestedModel,
        limits,
        spendingPolicy,
        usageLedger: ledger,
        verifiedUserId: identity.userId,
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
      const result = await verifyQuestionsWithGemini(req.body, {
        model: requestedModel,
        limits,
        spendingPolicy,
        usageLedger: ledger,
        verifiedUserId: identity.userId,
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

      if (!wantsStream) {
        const result = await summarizePdfWithGemini(req.body, {
          model: requestedModel,
          limits,
          spendingPolicy,
          usageLedger: ledger,
          verifiedUserId: identity.userId,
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
          usageLedger: ledger,
          verifiedUserId: identity.userId,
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
        if (streamError instanceof GeminiServiceError) {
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
