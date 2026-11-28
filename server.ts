import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getActiveUsageLimits, getGlobalSpendingPolicy } from './server/config/usageLimits';
import { getFirebaseAdminReadiness } from './server/services/firebaseAdmin';
import {
  GeminiServiceError,
  generateObjQuestionsWithGemini,
  generateTheoryQuestionsWithGemini,
  getConfiguredGeminiModel,
  isGeminiConfigured,
  verifyQuestionsWithGemini,
} from './server/services/geminiService';
import { SlidingWindowRateLimiter } from './server/services/rateLimiter';
import { sessionUsageLedger } from './server/services/costTracker';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '6mb' }));

  const spendingPolicy = getGlobalSpendingPolicy();
  const generationLimiter = new SlidingWindowRateLimiter(
    spendingPolicy.perUserRequestsPerMinute,
    60_000,
  );

  app.get('/api/health', (_req, res) => {
    const firebaseAdmin = getFirebaseAdminReadiness();
    res.json({
      status: 'ok',
      phase: 5,
      geminiConfigured: isGeminiConfigured(),
      geminiModel: getConfiguredGeminiModel(),
      firebaseAdminConfigured: firebaseAdmin.configured,
      usageTrackingConnected: false,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/limits', (_req, res) => {
    res.json({
      limits: getActiveUsageLimits(),
      spendingPolicy: getGlobalSpendingPolicy(),
      usageTrackingConnected: false,
    });
  });

  app.post('/api/documents/validate-upload', (req, res) => {
    const limits = getActiveUsageLimits();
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
  });

  app.post('/api/exams/generate', async (req, res) => {
    const userId =
      typeof req.body?.userId === 'string' && req.body.userId.trim()
        ? req.body.userId.trim()
        : 'anonymous';
    const limiterKey = `${req.ip || 'unknown'}:${userId}`;
    const rateDecision = generationLimiter.check(limiterKey);
    if (!rateDecision.allowed) {
      res.status(429).json({
        error: 'Rate limit exceeded. Please wait before submitting another generation request.',
        code: 'RATE_LIMITED',
        resetAfterMs: rateDecision.resetAfterMs,
      });
      return;
    }

    try {
      const result = await generateObjQuestionsWithGemini(req.body, {
        limits: getActiveUsageLimits(),
        spendingPolicy: getGlobalSpendingPolicy(),
        usageLedger: sessionUsageLedger,
      });
      res.status(200).json(result);
    } catch (error) {
      if (error instanceof GeminiServiceError) {
        res.status(error.httpStatus).json({
          error: error.message,
          code: error.code,
        });
        return;
      }

      const fallbackMessage =
        error instanceof Error ? error.message : 'Unexpected server error during exam generation.';
      res.status(500).json({
        error: fallbackMessage,
        code: 'INTERNAL_ERROR',
      });
    }
  });

  app.post('/api/exams/generate-theory', async (req, res) => {
    const userId =
      typeof req.body?.userId === 'string' && req.body.userId.trim()
        ? req.body.userId.trim()
        : 'anonymous';
    const limiterKey = `${req.ip || 'unknown'}:${userId}`;
    const rateDecision = generationLimiter.check(limiterKey);
    if (!rateDecision.allowed) {
      res.status(429).json({
        error: 'Rate limit exceeded. Please wait before submitting another generation request.',
        code: 'RATE_LIMITED',
        resetAfterMs: rateDecision.resetAfterMs,
      });
      return;
    }

    try {
      const result = await generateTheoryQuestionsWithGemini(req.body, {
        limits: getActiveUsageLimits(),
        spendingPolicy: getGlobalSpendingPolicy(),
        usageLedger: sessionUsageLedger,
      });
      res.status(200).json(result);
    } catch (error) {
      if (error instanceof GeminiServiceError) {
        res.status(error.httpStatus).json({
          error: error.message,
          code: error.code,
        });
        return;
      }

      const fallbackMessage =
        error instanceof Error
          ? error.message
          : 'Unexpected server error during theory question generation.';
      res.status(500).json({
        error: fallbackMessage,
        code: 'INTERNAL_ERROR',
      });
    }
  });

  app.post('/api/exams/verify', async (req, res) => {
    const userId =
      typeof req.body?.userId === 'string' && req.body.userId.trim()
        ? req.body.userId.trim()
        : 'anonymous';
    const limiterKey = `${req.ip || 'unknown'}:${userId}`;
    const rateDecision = generationLimiter.check(limiterKey);
    if (!rateDecision.allowed) {
      res.status(429).json({
        error: 'Rate limit exceeded. Please wait before submitting another verification request.',
        code: 'RATE_LIMITED',
        resetAfterMs: rateDecision.resetAfterMs,
      });
      return;
    }

    try {
      const result = await verifyQuestionsWithGemini(req.body, {
        limits: getActiveUsageLimits(),
        spendingPolicy: getGlobalSpendingPolicy(),
        usageLedger: sessionUsageLedger,
      });
      res.status(200).json(result);
    } catch (error) {
      if (error instanceof GeminiServiceError) {
        res.status(error.httpStatus).json({
          error: error.message,
          code: error.code,
        });
        return;
      }

      const fallbackMessage =
        error instanceof Error
          ? error.message
          : 'Unexpected server error during answer verification.';
      res.status(500).json({
        error: fallbackMessage,
        code: 'INTERNAL_ERROR',
      });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ExamForge server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((error) => {
  console.error('Failed to start ExamForge server:', error);
  process.exit(1);
});
