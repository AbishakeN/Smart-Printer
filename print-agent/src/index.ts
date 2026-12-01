import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const execFileAsync = promisify(execFile);

const SERVER_URL = (process.env.PRINT_AGENT_SERVER_URL || 'http://localhost:4000/api').replace(/\/$/, '');
const AGENT_KEY = process.env.PRINT_AGENT_API_KEY || '';
const SHOP_ID = process.env.PRINT_AGENT_SHOP_ID || '';
const POLL_MS = Number(process.env.PRINT_AGENT_POLL_INTERVAL_MS || 4000);
const MODE = process.env.PRINT_AGENT_PRINTER_MODE || 'os_spooler';

interface PendingAgentJob {
  queueId: string;
  jobId: string;
  jobNumber: string;
  printerName: string;
  copies: number;
  duplex: boolean;
  colourMode: string;
  paperSize: string;
  pdfUrl: string | null;
}

async function reportStatus(queueId: string, status: 'printing' | 'completed' | 'failed', errorMessage?: string) {
  await fetch(`${SERVER_URL}/printers/agent/queue/${queueId}/status`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-print-agent-key': AGENT_KEY,
    },
    body: JSON.stringify({ status, errorMessage }),
  });
}

async function sendFileToOsPrinter(pdfPath: string, job: PendingAgentJob): Promise<void> {
  if (MODE === 'dry_run') {
    console.log(`[PrintAgent DRY_RUN] Would print ${job.jobNumber} to "${job.printerName}"`);
    return;
  }

  const platform = os.platform();
  if (platform === 'win32') {
    // Windows spooler dispatch using PowerShell Start-Process -Verb PrintTo / Print
    const escapedPath = pdfPath.replace(/'/g, "''");
    const cmd =
      job.printerName && job.printerName !== 'Default'
        ? `Start-Process -FilePath '${escapedPath}' -Verb PrintTo -ArgumentList '${job.printerName.replace(/'/g, "''")}' -WindowStyle Hidden -Wait`
        : `Start-Process -FilePath '${escapedPath}' -Verb Print -WindowStyle Hidden -Wait`;
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], {
      timeout: 30000,
    });
    return;
  }

  // Linux / macOS CUPS spooler (`lp`)
  const args: string[] = [];
  if (job.printerName && job.printerName !== 'Default') {
    args.push('-d', job.printerName);
  }
  args.push('-n', String(Math.max(1, job.copies || 1)));
  if (job.duplex) {
    args.push('-o', 'sides=two-sided-long-edge');
  }
  args.push(pdfPath);
  await execFileAsync('lp', args, { timeout: 30000 });
}

async function pollOnce(): Promise<void> {
  if (!AGENT_KEY) {
    console.error('[PrintAgent] PRINT_AGENT_API_KEY is missing in .env');
    return;
  }

  const qs = SHOP_ID ? `?shopId=${encodeURIComponent(SHOP_ID)}` : '';
  const res = await fetch(`${SERVER_URL}/printers/agent/pending${qs}`, {
    headers: { 'x-print-agent-key': AGENT_KEY },
  });
  if (!res.ok) {
    throw new Error(`Poll failed (${res.status})`);
  }
  const { jobs } = (await res.json()) as { jobs: PendingAgentJob[] };

  for (const job of jobs) {
    console.log(`[PrintAgent] Processing approved job ${job.jobNumber} -> ${job.printerName}`);
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'smartprint-job-'));
    const pdfPath = path.join(tmpDir, `${job.jobNumber}.pdf`);

    try {
      await reportStatus(job.queueId, 'printing');
      if (!job.pdfUrl) {
        throw new Error('Signed approved PDF URL missing');
      }
      const pdfRes = await fetch(job.pdfUrl);
      if (!pdfRes.ok) {
        throw new Error(`Failed to download approved PDF (${pdfRes.status})`);
      }
      const buf = Buffer.from(await pdfRes.arrayBuffer());
      await fs.writeFile(pdfPath, buf);

      await sendFileToOsPrinter(pdfPath, job);
      await reportStatus(job.queueId, 'completed');
      console.log(`[PrintAgent] Completed ${job.jobNumber}`);
    } catch (err) {
      const msg = (err as Error).message;
      console.error(`[PrintAgent] Failed ${job.jobNumber}:`, msg);
      await reportStatus(job.queueId, 'failed', msg);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }
}

console.log(`[PrintAgent] Started (${MODE}) polling ${SERVER_URL} every ${POLL_MS}ms`);
setInterval(() => {
  pollOnce().catch((err) => console.error('[PrintAgent] Poll error:', (err as Error).message));
}, POLL_MS);
pollOnce().catch((err) => console.error('[PrintAgent] Initial poll error:', (err as Error).message));
