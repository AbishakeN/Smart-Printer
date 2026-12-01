import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getCloudflareD1Adapter } from './cloudflareD1.js';
import { env, getActiveDatabaseEngine } from './env.js';
import { getLocalSupabaseAdapter } from './localDb.js';

let adminClient: SupabaseClient | null = null;
let d1Adapter: ReturnType<typeof getCloudflareD1Adapter> | null = null;
let localAdapter: ReturnType<typeof getLocalSupabaseAdapter> | null = null;

export function getSupabaseAdmin(): SupabaseClient {
  const engine = getActiveDatabaseEngine();

  if (engine === 'cloudflare_d1') {
    if (!d1Adapter) {
      d1Adapter = getCloudflareD1Adapter();
    }
    return d1Adapter as unknown as SupabaseClient;
  }

  if (engine === 'supabase') {
    if (!adminClient) {
      adminClient = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
        },
      });
    }
    return adminClient;
  }

  if (!localAdapter) {
    localAdapter = getLocalSupabaseAdapter();
  }
  return localAdapter as unknown as SupabaseClient;
}
