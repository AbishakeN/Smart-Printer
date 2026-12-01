import { createApp } from './app.js';
import { assertSupabaseConfigured, env } from './config/env.js';

try {
  assertSupabaseConfigured();
} catch (err) {
  console.error('[Startup Error]', (err as Error).message);
  if (!process.env.VERCEL) {
    process.exit(1);
  }
}

const app = createApp();

if (!process.env.VERCEL) {
  app.listen(env.PORT, () => {
    console.log(`[SmartPrint API] Listening on http://localhost:${env.PORT}`);
  });
}

export default app;
