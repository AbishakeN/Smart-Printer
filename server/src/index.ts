import { createApp } from './app.js';
import { assertSupabaseConfigured, env } from './config/env.js';
import { runRetentionCleanupSweep } from './services/retentionService.js';

try {
  assertSupabaseConfigured();
} catch (err) {
  console.error('[Startup Error]', (err as Error).message);
  process.exit(1);
}

const app = createApp();

app.listen(env.PORT, () => {
  console.log(`[Express Print API] Listening on http://localhost:${env.PORT}`);
});

// Background scheduled job for 30-day document cleanup & WhatsApp retry (works offline/browser closed)
if (!process.env.VERCEL && !process.env.VITEST) {
  const SWEEP_INTERVAL_MS = 15 * 60 * 1000;
  setTimeout(() => {
    runRetentionCleanupSweep({ triggeredBy: 'startup_scheduler' }).catch((err) => {
      console.error('[Retention Scheduler Error]', (err as Error).message);
    });
  }, 15_000).unref();

  setInterval(() => {
    runRetentionCleanupSweep({ triggeredBy: 'interval_scheduler' }).catch((err) => {
      console.error('[Retention Scheduler Error]', (err as Error).message);
    });
  }, SWEEP_INTERVAL_MS).unref();
}
