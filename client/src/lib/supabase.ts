import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const rawUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim().replace(/\/rest\/v1\/?$/i, '').replace(/\/$/, '');
const rawKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();

export const isSupabaseClientConfigured = Boolean(
  rawUrl &&
    rawKey &&
    !rawUrl.includes('your-project-ref') &&
    !rawKey.includes('your-supabase-anon-key')
);

export const supabase: SupabaseClient | null = isSupabaseClientConfigured
  ? createClient(rawUrl!, rawKey!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    })
  : null;
