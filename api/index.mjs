import { createApp } from '../server/dist/app.js';
import { assertSupabaseConfigured } from '../server/dist/config/env.js';

assertSupabaseConfigured();

const app = createApp();

export default app;
