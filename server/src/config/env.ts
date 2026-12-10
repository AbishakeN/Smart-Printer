import dotenv from 'dotenv';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../../../');
dotenv.config({ path: path.resolve(rootDir, '.env') });
dotenv.config();

const rawSupabaseUrl = (process.env.SUPABASE_URL ?? '').trim().replace(/\/rest\/v1\/?$/i, '').replace(/\/$/, '');
const rawServiceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();

export const isSupabaseConfigured = Boolean(
  rawSupabaseUrl &&
    rawServiceKey &&
    !rawSupabaseUrl.includes('your-project-ref') &&
    !rawServiceKey.includes('your-supabase-service-role-key')
);

const rawCfAccount = process.env.CLOUDFLARE_ACCOUNT_ID ?? '';
const rawCfD1Id = process.env.CLOUDFLARE_D1_DATABASE_ID ?? '';
const rawCfToken = process.env.CLOUDFLARE_API_TOKEN ?? '';

export const isCloudflareD1Configured = Boolean(
  rawCfAccount &&
    rawCfD1Id &&
    rawCfToken &&
    !rawCfAccount.includes('your-cloudflare') &&
    !rawCfD1Id.includes('your-d1') &&
    !rawCfToken.includes('your-cloudflare')
);

const rawR2Key = process.env.CLOUDFLARE_R2_ACCESS_KEY_ID ?? '';
const rawR2Secret = process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY ?? '';
const rawR2Bucket = process.env.CLOUDFLARE_R2_BUCKET ?? '';

export const isCloudflareR2Configured = Boolean(
  rawCfAccount && rawR2Key && rawR2Secret && rawR2Bucket
);

export type DatabaseEngine = 'cloudflare_d1' | 'supabase' | 'local_json';
export type StorageEngine = 'cloudflare_r2' | 'supabase_storage' | 'local_disk';

export function getActiveDatabaseEngine(): DatabaseEngine {
  if (process.env.VITEST) return 'local_json';

  const pref = (process.env.DATABASE_PROVIDER ?? 'auto').toLowerCase();
  if (pref === 'cloudflare') {
    if (!isCloudflareD1Configured) {
      throw new Error(
        'DATABASE_PROVIDER=cloudflare is set, but CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_D1_DATABASE_ID, or CLOUDFLARE_API_TOKEN is missing/placeholder in .env. Refusing to fall back to local storage.'
      );
    }
    return 'cloudflare_d1';
  }
  if (pref === 'supabase') {
    if (!isSupabaseConfigured) {
      throw new Error(
        'DATABASE_PROVIDER=supabase is set, but SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing/placeholder in .env. Refusing to fall back to local storage.'
      );
    }
    return 'supabase';
  }
  if (pref === 'local') return 'local_json';
  if (isCloudflareD1Configured) return 'cloudflare_d1';
  if (isSupabaseConfigured) return 'supabase';
  return 'local_json';
}

export function getActiveStorageEngine(): StorageEngine {
  const db = getActiveDatabaseEngine();
  if (isCloudflareR2Configured) return 'cloudflare_r2';
  if (db === 'supabase' && isSupabaseConfigured) return 'supabase_storage';
  return 'local_disk';
}

const vercelOrigins = [
  process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '',
  process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : '',
  process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
].filter(Boolean);
const defaultVercelOrigin = vercelOrigins[0] || '';
const localBaseDir = process.env.VERCEL ? path.join(os.tmpdir(), 'smartprint') : path.resolve(rootDir, 'server');

export const env = {
  NODE_ENV: process.env.NODE_ENV ?? 'development',
  PORT: Number(process.env.PORT ?? 4000),
  APP_BASE_URL: (process.env.APP_BASE_URL || defaultVercelOrigin || 'http://localhost:5173').replace(/\/$/, ''),
  API_BASE_URL: (process.env.API_BASE_URL || defaultVercelOrigin || 'http://localhost:4000').replace(/\/$/, ''),
  CORS_ORIGIN: process.env.CORS_ORIGIN || vercelOrigins.join(',') || 'http://localhost:5173',
  MAX_UPLOAD_FILE_SIZE_MB: Number(process.env.MAX_UPLOAD_FILE_SIZE_MB ?? 50),
  GUEST_SESSION_SECRET: process.env.GUEST_SESSION_SECRET ?? 'dev-only-change-guest-session-secret-64chars-minimum',
  AUTH_JWT_SECRET: process.env.AUTH_JWT_SECRET ?? process.env.GUEST_SESSION_SECRET ?? 'local-admin-jwt-secret-change-in-production',
  PRINT_AGENT_API_KEY: process.env.PRINT_AGENT_API_KEY ?? 'smartprint-local-agent-dev-key',
  DATABASE_PROVIDER: process.env.DATABASE_PROVIDER ?? 'auto',
  CLOUDFLARE_ACCOUNT_ID: rawCfAccount,
  CLOUDFLARE_D1_DATABASE_ID: rawCfD1Id,
  CLOUDFLARE_API_TOKEN: rawCfToken,
  CLOUDFLARE_R2_BUCKET: rawR2Bucket || 'smartprint-documents',
  CLOUDFLARE_R2_ACCESS_KEY_ID: rawR2Key,
  CLOUDFLARE_R2_SECRET_ACCESS_KEY: rawR2Secret,
  CLOUDFLARE_R2_ENDPOINT:
    process.env.CLOUDFLARE_R2_ENDPOINT ||
    (rawCfAccount ? `https://${rawCfAccount}.r2.cloudflarestorage.com` : ''),
  SUPABASE_URL: rawSupabaseUrl,
  SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY ?? '',
  SUPABASE_SERVICE_ROLE_KEY: rawServiceKey,
  SUPABASE_STORAGE_BUCKET: process.env.SUPABASE_STORAGE_BUCKET ?? 'print-documents',
  SIGNED_URL_EXPIRY_SECONDS: Number(process.env.SIGNED_URL_EXPIRY_SECONDS ?? 300),
  LIBREOFFICE_PATH: process.env.LIBREOFFICE_PATH ?? 'soffice',
  SMTP_HOST: process.env.SMTP_HOST ?? '',
  SMTP_PORT: Number(process.env.SMTP_PORT ?? 587),
  SMTP_USER: process.env.SMTP_USER ?? '',
  SMTP_PASS: process.env.SMTP_PASS ?? '',
  SMTP_FROM: process.env.SMTP_FROM ?? 'noreply@smartprint.local',
  CASHFREE_CLIENT_ID: (process.env.CASHFREE_CLIENT_ID ?? '').trim(),
  CASHFREE_CLIENT_SECRET: (process.env.CASHFREE_CLIENT_SECRET ?? '').trim(),
  CASHFREE_ENVIRONMENT: ((process.env.CASHFREE_ENVIRONMENT ?? 'SANDBOX').trim().toUpperCase() === 'PRODUCTION'
    ? 'PRODUCTION'
    : 'SANDBOX') as 'SANDBOX' | 'PRODUCTION',
  CASHFREE_API_VERSION: (process.env.CASHFREE_API_VERSION ?? '2025-01-01').trim() || '2025-01-01',
  CASHFREE_WEBHOOK_SECRET: (process.env.CASHFREE_WEBHOOK_SECRET ?? '').trim(),
  WHATSAPP_ACCESS_TOKEN: (process.env.WHATSAPP_ACCESS_TOKEN ?? '').trim(),
  WHATSAPP_PHONE_NUMBER_ID: (process.env.WHATSAPP_PHONE_NUMBER_ID ?? '').trim(),
  WHATSAPP_BUSINESS_ACCOUNT_ID: (process.env.WHATSAPP_BUSINESS_ACCOUNT_ID ?? '').trim(),
  WHATSAPP_API_VERSION: (process.env.WHATSAPP_API_VERSION ?? 'v22.0').trim() || 'v22.0',
  WHATSAPP_TEMPLATE_NAME: (process.env.WHATSAPP_TEMPLATE_NAME ?? 'smartprint_document_retention').trim(),
  WHATSAPP_TEMPLATE_LANGUAGE: (process.env.WHATSAPP_TEMPLATE_LANGUAGE ?? 'en_US').trim() || 'en_US',
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: (process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ?? '').trim(),
  WHATSAPP_APP_SECRET: (process.env.WHATSAPP_APP_SECRET ?? '').trim(),
  CRON_SECRET: (process.env.CRON_SECRET ?? '').trim(),
  DOCUMENT_RETENTION_DAYS: 30,
  LOCAL_DATA_DIR: path.join(localBaseDir, '.data'),
  LOCAL_STORAGE_DIR: path.join(localBaseDir, '.storage'),
};

export function assertSupabaseConfigured(): void {
  const engine = getActiveDatabaseEngine();
  const storage = getActiveStorageEngine();
  console.log(`[Express Print] Database Engine: ${engine} | Storage Engine: ${storage}`);
}
