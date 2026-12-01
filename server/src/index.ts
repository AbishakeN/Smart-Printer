import { createApp } from './app.js';
import { assertSupabaseConfigured, env } from './config/env.js';

try {
  assertSupabaseConfigured();
} catch (err) {
  console.error('[Startup Error]', (err as Error).message);
  process.exit(1);
}

const app = createApp();

app.listen(env.PORT, () => {
  console.log(`[SmartPrint API] Listening on http://localhost:${env.PORT}`);
});
