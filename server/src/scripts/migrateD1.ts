import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeD1Sql } from '../config/cloudflareD1.js';
import { isCloudflareD1Configured } from '../config/env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function splitSqlStatements(sql: string): string[] {
  const cleaned = sql
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');

  const statements: string[] = [];
  let current = '';
  let inTriggerBlock = false;

  for (const rawPart of cleaned.split(';')) {
    const part = rawPart.trim();
    if (!part && !inTriggerBlock) continue;

    current = current ? `${current}; ${part}` : part;
    if (/\bbegin\b/i.test(part)) {
      inTriggerBlock = true;
    }
    if (inTriggerBlock) {
      if (/\bend\b$/i.test(part)) {
        statements.push(`${current};`);
        current = '';
        inTriggerBlock = false;
      }
    } else if (current.trim()) {
      statements.push(`${current};`);
      current = '';
    }
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

async function run() {
  if (!isCloudflareD1Configured) {
    console.error(
      'Cloudflare D1 is not configured. Set CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_D1_DATABASE_ID, and CLOUDFLARE_API_TOKEN in .env.'
    );
    process.exit(1);
  }

  const sqlPath = path.resolve(__dirname, '../../../cloudflare/migrations/0001_initial_schema.sql');
  const sql = await fs.readFile(sqlPath, 'utf8');
  const statements = splitSqlStatements(sql);

  console.log(`[D1 Migrate] Executing ${statements.length} SQL statements on Cloudflare D1...`);
  for (let i = 0; i < statements.length; i++) {
    await executeD1Sql(statements[i]);
    console.log(`[D1 Migrate] (${i + 1}/${statements.length}) OK`);
  }
  console.log('[D1 Migrate] Cloudflare D1 schema migration complete!');
}

run().catch((err) => {
  console.error('[D1 Migrate] Failed:', err);
  process.exit(1);
});
