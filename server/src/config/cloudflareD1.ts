import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { env, isCloudflareR2Configured } from './env.js';
import {
  createLocalSignedStorageToken,
  signLocalJwt,
  verifyLocalJwt,
} from './localDb.js';

type Row = Record<string, unknown>;

const JSON_COLUMNS = new Set([
  'user_metadata',
  'capabilities',
  'configuration',
  'print_settings',
  'layout_settings',
  'edit_settings',
  'approved_settings',
  'approved_layout',
  'metadata',
  'details',
  'features',
  'raw_gateway_payload',
  'payload',
  'deleted_paths',
  'template_variables',
]);

const BOOLEAN_COLUMNS = new Set([
  'qr_enabled',
  'active',
  'enabled',
  'is_primary',
  'can_print_approved',
  'is_default',
  'read',
  'is_lifetime',
  'signature_valid',
  'whatsapp_opt_in',
]);

const TABLE_DEFAULTS: Record<string, Row> = {
  shops: { active: 1, qr_enabled: 1, qr_version: 1, retention_days: 7 },
  shop_qr_codes: { enabled: 1, is_primary: 0 },
  profiles: { active: 1, can_print_approved: 1, role: 'customer', whatsapp_opt_in: 0 },
  printers: { status: 'online', is_default: 0, default_paper_size: 'A4' },
  shop_services: { enabled: 1, sort_order: 0, configuration: {} },
  print_jobs: { status: 'uploaded', page_count: 1, sheet_count: 1, copies: 1, current_version: 1 },
  print_job_files: { page_count: 1, sequence_number: 1, side: 'single', edit_settings: {} },
  notifications: { read: 0, type: 'info' },
  subscription_plans: { active: 1, is_lifetime: 0, currency: 'INR', features: [] },
  user_subscriptions: { status: 'pending', is_lifetime: 0, currency: 'INR', amount_paid: 0, payment_status: 'pending', webhook_status: 'not_received' },
  subscription_transactions: { currency: 'INR', action_type: 'purchase', payment_status: 'pending', webhook_status: 'not_received', raw_gateway_payload: {} },
  webhook_events: { provider: 'cashfree', signature_valid: 0, processing_status: 'received', payload: {} },
  retained_documents: { document_status: 'active', deletion_attempts: 0, reprint_count: 0, file_size_bytes: 0, page_count: 1 },
  document_deletion_logs: { deleted_paths: [], attempt_number: 1, triggered_by: 'scheduler' },
  whatsapp_notifications: { delivery_status: 'pending', retry_count: 0, max_retries: 3, template_variables: {}, rendered_preview: '' },
};

const UPSERT_CONFLICTS: Record<string, string> = {
  shops: 'public_slug',
  shop_qr_codes: 'token',
  profiles: 'id',
  shop_services: 'shop_id,service_type',
  print_jobs: 'job_number',
  subscription_plans: 'id',
  subscription_transactions: 'cashfree_order_id',
  webhook_events: 'event_key',
  retained_documents: 'file_id',
  whatsapp_notifications: 'idempotency_key',
};

function sanitizeIdent(ident: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(ident)) {
    throw new Error(`Invalid SQL identifier: ${ident}`);
  }
  return ident;
}

function serializeValue(col: string, val: unknown): unknown {
  if (val === undefined) return null;
  if (val === null) return null;
  if (BOOLEAN_COLUMNS.has(col)) return val ? 1 : 0;
  if (JSON_COLUMNS.has(col) && typeof val === 'object') return JSON.stringify(val);
  if (typeof val === 'boolean') return val ? 1 : 0;
  return val;
}

function hydrateRow(row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if (BOOLEAN_COLUMNS.has(k) && (v === 0 || v === 1 || v === true || v === false)) {
      out[k] = Boolean(v);
    } else if (JSON_COLUMNS.has(k) && typeof v === 'string') {
      try {
        out[k] = JSON.parse(v);
      } catch {
        out[k] = v;
      }
    } else {
      out[k] = v;
    }
  }
  return out;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const target = Buffer.from(hash, 'hex');
  return derived.length === target.length && crypto.timingSafeEqual(derived, target);
}

interface D1QueryResponse {
  success: boolean;
  errors?: Array<{ message: string }>;
  result?: Array<{
    success: boolean;
    results?: Row[];
    meta?: Record<string, unknown>;
  }>;
}

export async function executeD1Sql(sql: string, params: unknown[] = []): Promise<Row[]> {
  const url = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/d1/database/${env.CLOUDFLARE_D1_DATABASE_ID}/query`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ sql, params }),
  });

  const body = (await res.json()) as D1QueryResponse;
  if (!res.ok || !body.success) {
    const errMsg = body.errors?.map((e) => e.message).join('; ') || `D1 HTTP ${res.status}`;
    throw new Error(`Cloudflare D1 error: ${errMsg}`);
  }
  return body.result?.[0]?.results ?? [];
}

export async function pingCloudflareD1(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const start = Date.now();
  try {
    await executeD1Sql('SELECT 1 as ok');
    return { ok: true, latencyMs: Date.now() - start };
  } catch (err) {
    return { ok: false, latencyMs: Date.now() - start, error: (err as Error).message };
  }
}

// ============================================================================
// AWS SigV4 Helper for Cloudflare R2 S3-compatible private bucket
// ============================================================================
function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function getSigV4SigningKey(secretKey: string, dateStamp: string, region = 'auto', service = 's3'): Buffer {
  const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  return hmacSha256(kService, 'aws4_request');
}

async function r2SignedFetch(
  method: 'PUT' | 'GET' | 'DELETE',
  objectKey: string,
  body?: Buffer,
  contentType?: string
): Promise<Response> {
  const endpointUrl = new URL(env.CLOUDFLARE_R2_ENDPOINT);
  const host = endpointUrl.host;
  const encodedKey = objectKey.split('/').map(encodeURIComponent).join('/');
  const canonicalUri = `/${env.CLOUDFLARE_R2_BUCKET}/${encodedKey}`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(body ?? '');

  const headers: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (contentType) headers['content-type'] = contentType;

  const sortedHeaderKeys = Object.keys(headers).sort();
  const canonicalHeaders = sortedHeaderKeys.map((k) => `${k}:${headers[k]}\n`).join('');
  const signedHeaders = sortedHeaderKeys.join(';');

  const canonicalRequest = [
    method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');
  const signingKey = getSigV4SigningKey(env.CLOUDFLARE_R2_SECRET_ACCESS_KEY, dateStamp);
  const signature = crypto.createHmac('sha256', signingKey).update(stringToSign).digest('hex');

  const authHeader = `AWS4-HMAC-SHA256 Credential=${env.CLOUDFLARE_R2_ACCESS_KEY_ID}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return fetch(`${endpointUrl.origin}${canonicalUri}`, {
    method,
    headers: { ...headers, Authorization: authHeader },
    body: body ? new Uint8Array(body) : undefined,
  });
}

function createR2PresignedGetUrl(objectKey: string, expiresInSeconds: number): string {
  const endpointUrl = new URL(env.CLOUDFLARE_R2_ENDPOINT);
  const host = endpointUrl.host;
  const encodedKey = objectKey.split('/').map(encodeURIComponent).join('/');
  const canonicalUri = `/${env.CLOUDFLARE_R2_BUCKET}/${encodedKey}`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;

  const params = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${env.CLOUDFLARE_R2_ACCESS_KEY_ID}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(Math.max(30, Math.min(604800, expiresInSeconds))),
    'X-Amz-SignedHeaders': 'host',
  });
  const sortedParams = new URLSearchParams([...params.entries()].sort((a, b) => a[0].localeCompare(b[0])));
  const canonicalRequest = [
    'GET',
    canonicalUri,
    sortedParams.toString(),
    `host:${host}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');
  const signingKey = getSigV4SigningKey(env.CLOUDFLARE_R2_SECRET_ACCESS_KEY, dateStamp);
  const signature = crypto.createHmac('sha256', signingKey).update(stringToSign).digest('hex');
  sortedParams.set('X-Amz-Signature', signature);

  return `${endpointUrl.origin}${canonicalUri}?${sortedParams.toString()}`;
}

class D1QueryBuilder {
  private table: string;
  private mode: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private selectSpec = '*';
  private payload: Row | Row[] = {};
  private onConflictCols = '';
  private whereClauses: Array<{ sql: string; params: unknown[] }> = [];
  private nestedFilters: Array<(row: Row) => boolean> = [];
  private sorts: Array<{ col: string; ascending: boolean }> = [];
  private limitCount: number | null = null;
  private returnMode: 'many' | 'single' | 'maybeSingle' = 'many';

  constructor(table: string) {
    this.table = sanitizeIdent(table);
  }

  select(spec = '*') {
    this.selectSpec = spec;
    return this;
  }

  insert(data: Row | Row[]) {
    this.mode = 'insert';
    this.payload = data;
    return this;
  }

  update(data: Row) {
    this.mode = 'update';
    this.payload = data;
    return this;
  }

  upsert(data: Row | Row[], opts?: { onConflict?: string }) {
    this.mode = 'upsert';
    this.payload = data;
    this.onConflictCols = opts?.onConflict || UPSERT_CONFLICTS[this.table] || 'id';
    return this;
  }

  delete() {
    this.mode = 'delete';
    return this;
  }

  eq(col: string, val: unknown) {
    if (col.includes('.')) {
      const [rel, field] = col.split('.');
      this.nestedFilters.push((row) => {
        const sub = row[rel] as Row | null | undefined;
        return sub?.[field] === val;
      });
    } else {
      const c = sanitizeIdent(col);
      this.whereClauses.push({ sql: `"${c}" = ?`, params: [serializeValue(c, val)] });
    }
    return this;
  }

  neq(col: string, val: unknown) {
    const c = sanitizeIdent(col);
    this.whereClauses.push({ sql: `"${c}" != ?`, params: [serializeValue(c, val)] });
    return this;
  }

  in(col: string, vals: unknown[]) {
    const c = sanitizeIdent(col);
    if (vals.length === 0) {
      this.whereClauses.push({ sql: '1 = 0', params: [] });
      return this;
    }
    const placeholders = vals.map(() => '?').join(', ');
    this.whereClauses.push({
      sql: `"${c}" IN (${placeholders})`,
      params: vals.map((v) => serializeValue(c, v)),
    });
    return this;
  }

  gte(col: string, val: string) {
    const c = sanitizeIdent(col);
    this.whereClauses.push({ sql: `"${c}" >= ?`, params: [val] });
    return this;
  }

  lte(col: string, val: string) {
    const c = sanitizeIdent(col);
    this.whereClauses.push({ sql: `"${c}" <= ?`, params: [val] });
    return this;
  }

  or(expr: string) {
    const parts = expr.split(',').map((s) => s.trim());
    const subSql: string[] = [];
    const subParams: unknown[] = [];
    for (const part of parts) {
      const [col, op, val] = part.split('.');
      if (op === 'eq' && col) {
        const c = sanitizeIdent(col);
        subSql.push(`"${c}" = ?`);
        subParams.push(serializeValue(c, val));
      }
    }
    if (subSql.length > 0) {
      this.whereClauses.push({ sql: `(${subSql.join(' OR ')})`, params: subParams });
    }
    return this;
  }

  order(col: string, opts?: { ascending?: boolean }) {
    this.sorts.push({ col: sanitizeIdent(col), ascending: opts?.ascending ?? true });
    return this;
  }

  limit(n: number) {
    this.limitCount = n;
    return this;
  }

  single() {
    this.returnMode = 'single';
    return this.execute();
  }

  maybeSingle() {
    this.returnMode = 'maybeSingle';
    return this.execute();
  }

  then<TResult1 = unknown, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: { message: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ) {
    return this.execute().then(onfulfilled, onrejected);
  }

  private buildWhere(): { sql: string; params: unknown[] } {
    if (this.whereClauses.length === 0) return { sql: '', params: [] };
    return {
      sql: ` WHERE ${this.whereClauses.map((w) => w.sql).join(' AND ')}`,
      params: this.whereClauses.flatMap((w) => w.params),
    };
  }

  private async execute(): Promise<{ data: unknown; error: { message: string } | null }> {
    try {
      const now = new Date().toISOString();

      if (this.mode === 'insert' || this.mode === 'upsert') {
        const items = Array.isArray(this.payload) ? this.payload : [this.payload];
        const results: Row[] = [];
        const defaults = TABLE_DEFAULTS[this.table] ?? {};

        for (const item of items) {
          const merged: Row = {
            id: item.id ?? crypto.randomUUID(),
            ...defaults,
            ...item,
          };
          if (this.table !== 'shop_qr_codes' && this.table !== 'shop_services' && this.table !== 'print_job_files' && this.table !== 'print_job_edits' && this.table !== 'print_job_history' && this.table !== 'print_queue' && this.table !== 'notifications' && this.table !== 'audit_logs' && this.table !== 'print_approvals' && this.table !== 'auth_users') {
            merged.updated_at = merged.updated_at ?? now;
          }
          if (this.table !== 'print_approvals') {
            merged.created_at = merged.created_at ?? now;
          } else {
            merged.approved_at = merged.approved_at ?? now;
          }

          const cols = Object.keys(merged).map(sanitizeIdent);
          const colList = cols.map((c) => `"${c}"`).join(', ');
          const placeholders = cols.map(() => '?').join(', ');
          const values = cols.map((c) => serializeValue(c, merged[c]));

          if (this.mode === 'upsert') {
            const conflictCols = this.onConflictCols.split(',').map((c) => `"${sanitizeIdent(c.trim())}"`).join(', ');
            const updateCols = cols
              .filter((c) => c !== 'id' && c !== 'created_at')
              .map((c) => `"${c}" = excluded."${c}"`)
              .join(', ');
            const sql = `INSERT INTO "${this.table}" (${colList}) VALUES (${placeholders}) ON CONFLICT(${conflictCols}) DO UPDATE SET ${updateCols} RETURNING *`;
            const rows = await executeD1Sql(sql, values);
            results.push(hydrateRow(rows[0] ?? merged));
          } else {
            const sql = `INSERT INTO "${this.table}" (${colList}) VALUES (${placeholders}) RETURNING *`;
            const rows = await executeD1Sql(sql, values);
            results.push(hydrateRow(rows[0] ?? merged));
          }
        }

        const out = Array.isArray(this.payload) ? results : results[0];
        return this.formatResult(out, Array.isArray(this.payload));
      }

      if (this.mode === 'update') {
        const patch: Row = { ...this.payload };
        if (['shops', 'profiles', 'printers', 'print_jobs'].includes(this.table)) {
          patch.updated_at = now;
        }
        const cols = Object.keys(patch).map(sanitizeIdent);
        const setSql = cols.map((c) => `"${c}" = ?`).join(', ');
        const setParams = cols.map((c) => serializeValue(c, patch[c]));
        const where = this.buildWhere();
        const sql = `UPDATE "${this.table}" SET ${setSql}${where.sql} RETURNING *`;
        const rows = await executeD1Sql(sql, [...setParams, ...where.params]);
        return this.formatResult(rows.map(hydrateRow), true);
      }

      if (this.mode === 'delete') {
        const where = this.buildWhere();
        await executeD1Sql(`DELETE FROM "${this.table}"${where.sql}`, where.params);
        return { data: [], error: null };
      }

      // SELECT
      const where = this.buildWhere();
      const orderSql =
        this.sorts.length > 0
          ? ` ORDER BY ${this.sorts.map((s) => `"${s.col}" ${s.ascending ? 'ASC' : 'DESC'}`).join(', ')}`
          : '';
      const limitSql = this.limitCount !== null && this.nestedFilters.length === 0 ? ` LIMIT ${Number(this.limitCount)}` : '';

      const rawRows = await executeD1Sql(`SELECT * FROM "${this.table}"${where.sql}${orderSql}${limitSql}`, where.params);
      let rows = rawRows.map(hydrateRow);

      // Hydrate relations for print_queue joins
      if (this.table === 'print_queue' && this.selectSpec.includes('print_jobs')) {
        rows = await Promise.all(
          rows.map(async (row) => {
            const [jobRows, printerRows, approvalRows] = await Promise.all([
              executeD1Sql('SELECT * FROM "print_jobs" WHERE "id" = ?', [row.job_id]),
              executeD1Sql('SELECT * FROM "printers" WHERE "id" = ?', [row.printer_id]),
              executeD1Sql('SELECT * FROM "print_approvals" WHERE "id" = ?', [row.approval_id]),
            ]);
            return {
              ...row,
              print_jobs: jobRows[0] ? hydrateRow(jobRows[0]) : null,
              printers: printerRows[0] ? hydrateRow(printerRows[0]) : null,
              print_approvals: approvalRows[0] ? hydrateRow(approvalRows[0]) : null,
            };
          })
        );
      }

      if (this.nestedFilters.length > 0) {
        rows = rows.filter((r) => this.nestedFilters.every((fn) => fn(r)));
        if (this.limitCount !== null) rows = rows.slice(0, this.limitCount);
      }

      return this.formatResult(rows, true);
    } catch (err) {
      return { data: null, error: { message: (err as Error).message } };
    }
  }

  private formatResult(
    val: unknown,
    isList: boolean
  ): { data: unknown; error: { message: string } | null } {
    if (this.returnMode === 'many') return { data: val, error: null };
    const first = isList && Array.isArray(val) ? val[0] ?? null : val ?? null;
    if (this.returnMode === 'single' && !first) {
      return { data: null, error: { message: 'Record not found' } };
    }
    return { data: first, error: null };
  }
}

export function getCloudflareD1Adapter() {
  return {
    from(table: string) {
      return new D1QueryBuilder(table);
    },

    async rpc(fnName: string, params?: { batch_limit?: number }) {
      if (fnName === 'get_expired_job_paths') {
        const nowIso = new Date().toISOString();
        const limit = Number(params?.batch_limit ?? 100);
        const expiredJobs = await executeD1Sql(
          `SELECT id, original_file_path, processed_file_path, preview_path FROM print_jobs WHERE expires_at IS NOT NULL AND expires_at < ? AND (original_file_path IS NOT NULL OR processed_file_path IS NOT NULL OR preview_path IS NOT NULL) LIMIT ?`,
          [nowIso, limit]
        );
        const results = await Promise.all(
          expiredJobs.map(async (j) => {
            const files = await executeD1Sql(
              'SELECT original_path, processed_path FROM print_job_files WHERE job_id = ?',
              [j.id]
            );
            const paths = [
              j.original_file_path,
              j.processed_file_path,
              j.preview_path,
              ...files.flatMap((f) => [f.original_path, f.processed_path]),
            ].filter(Boolean);
            return { job_id: j.id, paths };
          })
        );
        return { data: results, error: null };
      }
      return { data: null, error: { message: `Unknown RPC ${fnName}` } };
    },

    auth: {
      async getUser(token: string) {
        const verified = verifyLocalJwt(token);
        if (!verified) return { data: { user: null }, error: { message: 'Invalid token' } };
        const rows = await executeD1Sql('SELECT id, email FROM auth_users WHERE id = ?', [verified.sub]);
        if (!rows[0]) return { data: { user: null }, error: { message: 'User not found' } };
        return { data: { user: { id: rows[0].id, email: rows[0].email } }, error: null };
      },

      async signInWithPassword({ email, password }: { email: string; password: string }) {
        const rows = await executeD1Sql('SELECT * FROM auth_users WHERE lower(email) = lower(?)', [
          email.trim(),
        ]);
        const user = rows[0];
        if (!user || !verifyPassword(password, String(user.password_hash))) {
          return { data: { user: null, session: null }, error: { message: 'Invalid email or password' } };
        }
        const accessToken = signLocalJwt({ sub: String(user.id), email: String(user.email) });
        return {
          data: {
            user: { id: user.id, email: user.email },
            session: { access_token: accessToken },
          },
          error: null,
        };
      },

      admin: {
        async listUsers() {
          const rows = await executeD1Sql('SELECT id, email, user_metadata FROM auth_users');
          return {
            data: {
              users: rows.map((u) => ({
                id: u.id,
                email: u.email,
                user_metadata: typeof u.user_metadata === 'string' ? JSON.parse(u.user_metadata) : u.user_metadata,
              })),
            },
            error: null,
          };
        },

        async createUser({
          email,
          password,
          user_metadata,
        }: {
          email: string;
          password: string;
          email_confirm?: boolean;
          user_metadata?: Record<string, unknown>;
        }) {
          const existing = await executeD1Sql('SELECT id FROM auth_users WHERE lower(email) = lower(?)', [
            email.trim(),
          ]);
          if (existing.length > 0) {
            return { data: { user: null }, error: { message: 'User email already exists' } };
          }
          const id = crypto.randomUUID();
          await executeD1Sql(
            'INSERT INTO auth_users (id, email, password_hash, user_metadata) VALUES (?, ?, ?, ?)',
            [id, email.trim().toLowerCase(), hashPassword(password), JSON.stringify(user_metadata ?? {})]
          );
          return { data: { user: { id, email: email.trim().toLowerCase() } }, error: null };
        },
      },
    },

    storage: {
      from(_bucket: string) {
        return {
          async upload(storagePath: string, buffer: Buffer, opts?: { contentType?: string }) {
            if (isCloudflareR2Configured) {
              const res = await r2SignedFetch(
                'PUT',
                storagePath,
                buffer,
                opts?.contentType || 'application/octet-stream'
              );
              if (!res.ok) {
                return { data: null, error: { message: `R2 upload failed (${res.status})` } };
              }
              return { data: { path: storagePath }, error: null };
            }

            const fullPath = path.resolve(env.LOCAL_STORAGE_DIR, storagePath);
            if (!fullPath.startsWith(env.LOCAL_STORAGE_DIR)) {
              return { data: null, error: { message: 'Invalid storage path' } };
            }
            await fsp.mkdir(path.dirname(fullPath), { recursive: true });
            await fsp.writeFile(fullPath, buffer);
            return { data: { path: storagePath }, error: null };
          },

          async download(storagePath: string) {
            if (isCloudflareR2Configured) {
              const res = await r2SignedFetch('GET', storagePath);
              if (!res.ok) {
                return { data: null, error: { message: `R2 download failed (${res.status})` } };
              }
              const arr = await res.arrayBuffer();
              return { data: { arrayBuffer: async () => arr }, error: null };
            }

            const fullPath = path.resolve(env.LOCAL_STORAGE_DIR, storagePath);
            if (!fullPath.startsWith(env.LOCAL_STORAGE_DIR) || !fs.existsSync(fullPath)) {
              return { data: null, error: { message: 'File not found in local storage' } };
            }
            const buf = await fsp.readFile(fullPath);
            return {
              data: {
                arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
              },
              error: null,
            };
          },

          async createSignedUrl(storagePath: string, expiresInSeconds: number) {
            if (isCloudflareR2Configured) {
              return {
                data: { signedUrl: createR2PresignedGetUrl(storagePath, expiresInSeconds) },
                error: null,
              };
            }
            const token = createLocalSignedStorageToken(storagePath, expiresInSeconds);
            const url = `${env.API_BASE_URL}/api/storage/signed?path=${encodeURIComponent(
              storagePath
            )}&token=${encodeURIComponent(token)}`;
            return { data: { signedUrl: url }, error: null };
          },

          async remove(paths: string[]) {
            for (const p of paths) {
              if (isCloudflareR2Configured) {
                await r2SignedFetch('DELETE', p).catch(() => {});
              } else {
                const fullPath = path.resolve(env.LOCAL_STORAGE_DIR, p);
                if (fullPath.startsWith(env.LOCAL_STORAGE_DIR) && fs.existsSync(fullPath)) {
                  await fsp.unlink(fullPath).catch(() => {});
                }
              }
            }
            return { data: [], error: null };
          },
        };
      },
    },
  };
}
