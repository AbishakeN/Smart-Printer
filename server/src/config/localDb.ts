import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { env } from './env.js';

type Row = Record<string, unknown>;

interface LocalAuthUserRecord {
  id: string;
  email: string;
  passwordHash: string;
  user_metadata: Record<string, unknown>;
  created_at: string;
}

interface LocalDatabaseState {
  auth_users: LocalAuthUserRecord[];
  shops: Row[];
  shop_qr_codes: Row[];
  profiles: Row[];
  printers: Row[];
  shop_services: Row[];
  print_jobs: Row[];
  print_job_files: Row[];
  print_job_edits: Row[];
  print_approvals: Row[];
  print_job_history: Row[];
  print_queue: Row[];
  notifications: Row[];
  audit_logs: Row[];
  subscription_plans: Row[];
  user_subscriptions: Row[];
  subscription_transactions: Row[];
  webhook_events: Row[];
  retained_documents: Row[];
  document_deletion_logs: Row[];
  whatsapp_notifications: Row[];
}

const EMPTY_STATE: LocalDatabaseState = {
  auth_users: [],
  shops: [],
  shop_qr_codes: [],
  profiles: [],
  printers: [],
  shop_services: [],
  print_jobs: [],
  print_job_files: [],
  print_job_edits: [],
  print_approvals: [],
  print_job_history: [],
  print_queue: [],
  notifications: [],
  audit_logs: [],
  subscription_plans: [],
  user_subscriptions: [],
  subscription_transactions: [],
  webhook_events: [],
  retained_documents: [],
  document_deletion_logs: [],
  whatsapp_notifications: [],
};

const TABLE_DEFAULTS: Partial<Record<keyof LocalDatabaseState, Row>> = {
  shops: { active: true, qr_enabled: true, qr_version: 1, retention_days: 7 },
  shop_qr_codes: { enabled: true, is_primary: false },
  profiles: { active: true, can_print_approved: true, role: 'customer', whatsapp_opt_in: false },
  printers: { status: 'online', is_default: false, default_paper_size: 'A4' },
  shop_services: { enabled: true, sort_order: 0, configuration: {} },
  print_jobs: { status: 'uploaded', page_count: 1, sheet_count: 1, copies: 1, current_version: 1 },
  print_job_files: { page_count: 1, sequence_number: 1, side: 'single', edit_settings: {} },
  notifications: { read: false, type: 'info' },
  subscription_plans: { active: true, is_lifetime: false, currency: 'INR', features: [] },
  user_subscriptions: { status: 'pending', is_lifetime: false, currency: 'INR', amount_paid: 0, payment_status: 'pending', webhook_status: 'not_received' },
  subscription_transactions: { currency: 'INR', action_type: 'purchase', payment_status: 'pending', webhook_status: 'not_received', raw_gateway_payload: {} },
  webhook_events: { provider: 'cashfree', signature_valid: false, processing_status: 'received', payload: {} },
  retained_documents: { document_status: 'active', deletion_attempts: 0, reprint_count: 0, file_size_bytes: 0, page_count: 1 },
  document_deletion_logs: { deleted_paths: [], attempt_number: 1, triggered_by: 'scheduler' },
  whatsapp_notifications: { delivery_status: 'pending', retry_count: 0, max_retries: 3, template_variables: {}, rendered_preview: '' },
};

const workerSuffix = process.env.VITEST_WORKER_ID ? `.worker-${process.env.VITEST_WORKER_ID}` : '';
const DB_FILE = path.join(env.LOCAL_DATA_DIR, `db${workerSuffix}.json`);

function ensureDirs(): void {
  fs.mkdirSync(env.LOCAL_DATA_DIR, { recursive: true });
  fs.mkdirSync(env.LOCAL_STORAGE_DIR, { recursive: true });
}

function readDb(): LocalDatabaseState {
  ensureDirs();
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify(EMPTY_STATE, null, 2), 'utf8');
    return structuredClone(EMPTY_STATE);
  }
  const raw = fs.readFileSync(DB_FILE, 'utf8');
  const parsed = JSON.parse(raw) as Partial<LocalDatabaseState>;
  return { ...structuredClone(EMPTY_STATE), ...parsed };
}

function writeDb(state: LocalDatabaseState): void {
  ensureDirs();
  const tmp = `${DB_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, DB_FILE);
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

export function signLocalJwt(payload: { sub: string; email: string }): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(
    JSON.stringify({ ...payload, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 86400 * 7 })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', env.AUTH_JWT_SECRET)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${sig}`;
}

export function verifyLocalJwt(token: string): { sub: string; email: string } | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = crypto
    .createHmac('sha256', env.AUTH_JWT_SECRET)
    .update(`${header}.${body}`)
    .digest('base64url');
  if (sig !== expected) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
      sub: string;
      email: string;
      exp: number;
    };
    if (parsed.exp && parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return { sub: parsed.sub, email: parsed.email };
  } catch {
    return null;
  }
}

export function createLocalSignedStorageToken(storagePath: string, expiresInSeconds: number): string {
  const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
  const payload = `${storagePath}|${exp}`;
  const sig = crypto.createHmac('sha256', env.GUEST_SESSION_SECRET).update(payload).digest('hex');
  return `${exp}.${sig}`;
}

export function verifyLocalSignedStorageToken(storagePath: string, token: string): boolean {
  const [expStr, sig] = token.split('.');
  const exp = Number(expStr);
  if (!exp || !sig || exp < Math.floor(Date.now() / 1000)) return false;
  const expected = crypto
    .createHmac('sha256', env.GUEST_SESSION_SECRET)
    .update(`${storagePath}|${exp}`)
    .digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expected, 'hex'));
  } catch {
    return false;
  }
}

function getNestedValue(row: Row, dottedKey: string): unknown {
  const parts = dottedKey.split('.');
  let cur: unknown = row;
  for (const part of parts) {
    if (cur && typeof cur === 'object') {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

class LocalQueryBuilder {
  private table: keyof LocalDatabaseState;
  private mode: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private selectSpec = '*';
  private payload: Row | Row[] = {};
  private onConflictCols: string[] = [];
  private filters: Array<(row: Row) => boolean> = [];
  private sorts: Array<{ col: string; ascending: boolean }> = [];
  private limitCount: number | null = null;
  private returnMode: 'many' | 'single' | 'maybeSingle' = 'many';

  constructor(table: keyof LocalDatabaseState) {
    this.table = table;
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
    this.onConflictCols = (opts?.onConflict || 'id').split(',').map((s) => s.trim());
    return this;
  }

  delete() {
    this.mode = 'delete';
    return this;
  }

  eq(col: string, val: unknown) {
    this.filters.push((row) => getNestedValue(row, col) === val);
    return this;
  }

  neq(col: string, val: unknown) {
    this.filters.push((row) => getNestedValue(row, col) !== val);
    return this;
  }

  in(col: string, vals: unknown[]) {
    this.filters.push((row) => vals.includes(getNestedValue(row, col)));
    return this;
  }

  gte(col: string, val: string) {
    this.filters.push((row) => String(getNestedValue(row, col) ?? '') >= val);
    return this;
  }

  lte(col: string, val: string) {
    this.filters.push((row) => String(getNestedValue(row, col) ?? '') <= val);
    return this;
  }

  or(expr: string) {
    const clauses = expr.split(',').map((c) => c.trim());
    this.filters.push((row) =>
      clauses.some((clause) => {
        const [col, op, val] = clause.split('.');
        if (op === 'eq') return String(getNestedValue(row, col)) === val;
        return false;
      })
    );
    return this;
  }

  order(col: string, opts?: { ascending?: boolean }) {
    this.sorts.push({ col, ascending: opts?.ascending ?? true });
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

  private enrichJoins(state: LocalDatabaseState, rows: Row[]): Row[] {
    if (this.table !== 'print_queue' || !this.selectSpec.includes('print_jobs')) {
      return rows;
    }
    return rows.map((row) => {
      const job = state.print_jobs.find((j) => j.id === row.job_id) ?? null;
      const printer = state.printers.find((p) => p.id === row.printer_id) ?? null;
      const approval = state.print_approvals.find((a) => a.id === row.approval_id) ?? null;
      return {
        ...row,
        print_jobs: job,
        printers: printer,
        print_approvals: approval,
      };
    });
  }

  private async execute(): Promise<{ data: unknown; error: { message: string } | null }> {
    try {
      const state = readDb();
      const rows = state[this.table] as Row[];
      const now = new Date().toISOString();

      if (this.mode === 'insert') {
        const items = Array.isArray(this.payload) ? this.payload : [this.payload];
        const inserted: Row[] = [];
        const defaults = TABLE_DEFAULTS[this.table] ?? {};
        for (const item of items) {
          const record: Row = {
            id: item.id ?? crypto.randomUUID(),
            created_at: item.created_at ?? now,
            updated_at: item.updated_at ?? now,
            ...defaults,
            ...item,
          };
          // Enforce DB-level security check for print_queue in local mode too
          if (this.table === 'print_queue') {
            const job = state.print_jobs.find((j) => j.id === record.job_id);
            if (!job || !['approved', 'queued_for_print'].includes(String(job.status))) {
              return {
                data: null,
                error: { message: `Security violation: print job ${record.job_id} is not approved` },
              };
            }
            const approval = state.print_approvals.find(
              (a) =>
                a.id === record.approval_id &&
                a.job_id === record.job_id &&
                a.approval_status === 'approved' &&
                a.approved_version === job.current_version
            );
            if (!approval) {
              return {
                data: null,
                error: { message: 'Security violation: no valid approval matching current version' },
              };
            }
          }
          rows.push(record);
          inserted.push(record);
        }
        writeDb(state);
        return this.formatResult(Array.isArray(this.payload) ? inserted : inserted[0], Array.isArray(this.payload));
      }

      if (this.mode === 'upsert') {
        const items = Array.isArray(this.payload) ? this.payload : [this.payload];
        const results: Row[] = [];
        for (const item of items) {
          const idx = rows.findIndex((existing) =>
            this.onConflictCols.every((c) => existing[c] !== undefined && existing[c] === item[c])
          );
          if (idx >= 0) {
            rows[idx] = { ...rows[idx], ...item, updated_at: now };
            results.push(rows[idx]);
          } else {
            const defaults = TABLE_DEFAULTS[this.table] ?? {};
            const created: Row = {
              id: item.id ?? crypto.randomUUID(),
              created_at: now,
              updated_at: now,
              ...defaults,
              ...item,
            };
            rows.push(created);
            results.push(created);
          }
        }
        writeDb(state);
        return this.formatResult(Array.isArray(this.payload) ? results : results[0], Array.isArray(this.payload));
      }

      if (this.mode === 'update') {
        const updated: Row[] = [];
        for (let i = 0; i < rows.length; i++) {
          if (this.filters.every((fn) => fn(rows[i]))) {
            rows[i] = { ...rows[i], ...this.payload, updated_at: now };
            updated.push(rows[i]);
          }
        }
        writeDb(state);
        return this.formatResult(updated, true);
      }

      if (this.mode === 'delete') {
        const remaining = rows.filter((r) => !this.filters.every((fn) => fn(r)));
        (state[this.table] as Row[]) = remaining;
        writeDb(state);
        return { data: [], error: null };
      }

      // SELECT
      let result = this.enrichJoins(state, rows);
      result = result.filter((row) => this.filters.every((fn) => fn(row)));

      for (const s of [...this.sorts].reverse()) {
        result.sort((a, b) => {
          const av = a[s.col];
          const bv = b[s.col];
          if (av === bv) return 0;
          if (av === undefined || av === null) return 1;
          if (bv === undefined || bv === null) return -1;
          const cmp = av < bv ? -1 : 1;
          return s.ascending ? cmp : -cmp;
        });
      }

      if (this.limitCount !== null) {
        result = result.slice(0, this.limitCount);
      }

      return this.formatResult(result, true);
    } catch (err) {
      return { data: null, error: { message: (err as Error).message } };
    }
  }

  private formatResult(
    val: unknown,
    isList: boolean
  ): { data: unknown; error: { message: string } | null } {
    if (this.returnMode === 'many') {
      return { data: val, error: null };
    }
    const first = isList && Array.isArray(val) ? val[0] ?? null : val ?? null;
    if (this.returnMode === 'single' && !first) {
      return { data: null, error: { message: 'Record not found' } };
    }
    return { data: first, error: null };
  }
}

export function getLocalSupabaseAdapter() {
  return {
    from(table: keyof LocalDatabaseState) {
      return new LocalQueryBuilder(table);
    },

    async rpc(fnName: string, params?: { batch_limit?: number }) {
      if (fnName === 'get_expired_job_paths') {
        const state = readDb();
        const nowIso = new Date().toISOString();
        const limit = params?.batch_limit ?? 100;
        const expired = state.print_jobs
          .filter(
            (j) =>
              j.expires_at &&
              String(j.expires_at) < nowIso &&
              (j.original_file_path || j.processed_file_path || j.preview_path)
          )
          .slice(0, limit)
          .map((j) => {
            const jobFiles = state.print_job_files.filter((f) => f.job_id === j.id);
            const paths = [
              j.original_file_path,
              j.processed_file_path,
              j.preview_path,
              ...jobFiles.map((f) => f.original_path),
              ...jobFiles.map((f) => f.processed_path),
            ].filter(Boolean);
            return { job_id: j.id, paths };
          });
        return { data: expired, error: null };
      }
      return { data: null, error: { message: `Unknown RPC ${fnName}` } };
    },

    auth: {
      async getUser(token: string) {
        const verified = verifyLocalJwt(token);
        if (!verified) return { data: { user: null }, error: { message: 'Invalid token' } };
        const state = readDb();
        const user = state.auth_users.find((u) => u.id === verified.sub);
        if (!user) return { data: { user: null }, error: { message: 'User not found' } };
        return { data: { user: { id: user.id, email: user.email } }, error: null };
      },

      async signInWithPassword({ email, password }: { email: string; password: string }) {
        const state = readDb();
        const user = state.auth_users.find(
          (u) => u.email.toLowerCase() === email.trim().toLowerCase()
        );
        if (!user || !verifyPassword(password, user.passwordHash)) {
          return { data: { user: null, session: null }, error: { message: 'Invalid email or password' } };
        }
        const accessToken = signLocalJwt({ sub: user.id, email: user.email });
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
          const state = readDb();
          return {
            data: {
              users: state.auth_users.map((u) => ({
                id: u.id,
                email: u.email,
                user_metadata: u.user_metadata,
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
          const state = readDb();
          const exists = state.auth_users.find(
            (u) => u.email.toLowerCase() === email.trim().toLowerCase()
          );
          if (exists) {
            return { data: { user: null }, error: { message: 'User email already exists' } };
          }
          const created: LocalAuthUserRecord = {
            id: crypto.randomUUID(),
            email: email.trim().toLowerCase(),
            passwordHash: hashPassword(password),
            user_metadata: user_metadata ?? {},
            created_at: new Date().toISOString(),
          };
          state.auth_users.push(created);
          writeDb(state);
          return { data: { user: { id: created.id, email: created.email } }, error: null };
        },
      },
    },

    storage: {
      from(_bucket: string) {
        return {
          async upload(storagePath: string, buffer: Buffer) {
            ensureDirs();
            const fullPath = path.resolve(env.LOCAL_STORAGE_DIR, storagePath);
            if (!fullPath.startsWith(env.LOCAL_STORAGE_DIR)) {
              return { data: null, error: { message: 'Invalid storage path' } };
            }
            await fsp.mkdir(path.dirname(fullPath), { recursive: true });
            await fsp.writeFile(fullPath, buffer);
            return { data: { path: storagePath }, error: null };
          },

          async download(storagePath: string) {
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
            const token = createLocalSignedStorageToken(storagePath, expiresInSeconds);
            const url = `${env.API_BASE_URL}/api/storage/signed?path=${encodeURIComponent(
              storagePath
            )}&token=${encodeURIComponent(token)}`;
            return { data: { signedUrl: url }, error: null };
          },

          async remove(paths: string[]) {
            for (const p of paths) {
              const fullPath = path.resolve(env.LOCAL_STORAGE_DIR, p);
              if (fullPath.startsWith(env.LOCAL_STORAGE_DIR) && fs.existsSync(fullPath)) {
                await fsp.unlink(fullPath).catch(() => {});
              }
            }
            return { data: [], error: null };
          },
        };
      },
    },
  };
}
