import crypto from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { env } from '../config/env.js';
import { runRetentionCleanupSweep } from '../services/retentionService.js';

export const cronRouter = Router();

function authorizeCron(req: Request, res: Response, next: NextFunction): void {
  if (!env.CRON_SECRET) {
    if (req.headers['x-vercel-cron'] === '1') {
      next();
      return;
    }
    res.status(503).json({ error: 'CRON_SECRET is not configured for external cron calls' });
    return;
  }

  const authHeader = req.headers.authorization || '';
  const expected = `Bearer ${env.CRON_SECRET}`;
  try {
    const a = Buffer.from(authHeader);
    const b = Buffer.from(expected);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      next();
      return;
    }
  } catch {
    // invalid header
  }

  res.status(401).json({ error: 'Unauthorized cron request' });
}

async function handleCleanup(_req: Request, res: Response, next: NextFunction) {
  try {
    const result = await runRetentionCleanupSweep({ triggeredBy: 'cron', batchLimit: 100 });
    res.json({ ok: true, ...result });
  } catch (err) {
    next(err);
  }
}

cronRouter.get('/retention-cleanup', authorizeCron, handleCleanup);
cronRouter.post('/retention-cleanup', authorizeCron, handleCleanup);
