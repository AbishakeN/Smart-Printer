import zlib from 'node:zlib';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { attachIdentity } from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import { generalLimiter } from './middleware/rateLimit.js';
import { adminRouter } from './routes/admin.js';
import { authRouter } from './routes/auth.js';
import { cronRouter } from './routes/cron.js';
import { jobsRouter } from './routes/jobs.js';
import { notificationsRouter } from './routes/notifications.js';
import { paymentsRouter } from './routes/payments.js';
import { printersRouter } from './routes/printers.js';
import { reportsRouter } from './routes/reports.js';
import { retainedDocumentsRouter } from './routes/retainedDocuments.js';
import { servicesRouter } from './routes/services.js';
import { shopsRouter } from './routes/shops.js';
import { storageRouter } from './routes/storage.js';
import { subscriptionsRouter } from './routes/subscriptions.js';
import { superAdminRouter } from './routes/superAdmin.js';
import { webhooksRouter } from './routes/webhooks.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  const allowedOrigins = env.CORS_ORIGIN.split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
  app.use(
    cors((req, callback) => {
      const origin = req.headers.origin;
      const host = req.headers.host;
      const isSameOrigin = Boolean(
        origin && host && (origin === `https://${host}` || origin === `http://${host}`)
      );
      const isAllowed =
        !origin ||
        isSameOrigin ||
        allowedOrigins.includes(origin) ||
        (env.NODE_ENV !== 'production' &&
          /^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+):\d+$/.test(origin));

      if (isAllowed) {
        callback(null, { origin: true, credentials: true });
        return;
      }
      callback(new Error('Not allowed by CORS'));
    })
  );
  app.use(
    express.json({
      limit: '10mb',
      verify: (req, _res, buf) => {
        (req as express.Request).rawBody = buf.toString('utf8');
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  app.use((req, res, next) => {
    const accept = String(req.headers['accept-encoding'] || '');
    if (!accept.includes('gzip')) {
      next();
      return;
    }
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      try {
        const serialized = JSON.stringify(body);
        if (serialized.length > 1024 && !res.headersSent) {
          const compressed = zlib.gzipSync(serialized);
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Vary', 'Accept-Encoding');
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          return res.send(compressed);
        }
      } catch {
        // Fallback to uncompressed JSON response
      }
      return origJson(body);
    }) as typeof res.json;
    next();
  });
  app.use(generalLimiter);
  app.use(attachIdentity);

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'smart-qr-print-api',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/shops', shopsRouter);
  app.use('/api/services', servicesRouter);
  app.use('/api/jobs', jobsRouter);
  app.use('/api/printers', printersRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/super-admin', superAdminRouter);
  app.use('/api/storage', storageRouter);
  app.use('/api/subscriptions', subscriptionsRouter);
  app.use('/api/payments', paymentsRouter);
  app.use('/api/retained-documents', retainedDocumentsRouter);
  app.use('/api/webhooks', webhooksRouter);
  app.use('/api/cron', cronRouter);

  app.use(errorHandler);
  return app;
}
