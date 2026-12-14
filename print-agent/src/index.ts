import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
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
const BRIDGE_PORT = Number(process.env.PRINT_AGENT_BRIDGE_PORT || 4199);

interface AgentDetectedPrinter {
  name: string;
  driverName: string;
  portName: string;
  connectionType: 'usb' | 'wifi' | 'bluetooth';
  status: 'online' | 'offline';
  rawStatus: string;
  source: 'local_agent';
}

function classifyAgentPort(port: string, name: string): 'usb' | 'wifi' | 'bluetooth' {
  const p = `${port} ${name}`.toLowerCase();
  if (p.includes('bth') || p.includes('bluetooth')) return 'bluetooth';
  if (p.includes('usb')) return 'usb';
  if (/wsd|ip_|tcp|http|ipp|dnssd|socket|lpd|wi-fi|wifi|\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/.test(p)) {
    return 'wifi';
  }
  return 'usb';
}

interface AgentAvailability {
  bluetoothAdapterOnline: boolean;
  bluetoothAdapterName: string | null;
  wifiConnected: boolean;
  wifiSsid: string | null;
  wifiSignal: string | null;
}

async function detectLocalOsPrinters(): Promise<{
  detected: AgentDetectedPrinter[];
  availability: AgentAvailability;
}> {
  const results: AgentDetectedPrinter[] = [];
  const seen = new Set<string>();
  const availability: AgentAvailability = {
    bluetoothAdapterOnline: false,
    bluetoothAdapterName: null,
    wifiConnected: false,
    wifiSsid: null,
    wifiSignal: null,
  };
  const pushUnique = (item: AgentDetectedPrinter) => {
    const key = `${item.connectionType}:${item.name.toLowerCase()}`;
    if (!seen.has(key)) {
      seen.add(key);
      results.push(item);
    }
  };

  if (os.platform() === 'win32') {
    try {
      const wlanOut = await execFileAsync('netsh', ['wlan', 'show', 'interfaces'], { timeout: 1500 })
        .then((r) => r.stdout)
        .catch(() => '');
      const stateMatch = wlanOut.match(/^\s*State\s*:\s*(.+)$/im);
      const ssidMatch = wlanOut.match(/^\s*SSID\s*:\s*(.+)$/im);
      const signalMatch = wlanOut.match(/^\s*Signal\s*:\s*(.+)$/im);
      availability.wifiConnected = Boolean(
        stateMatch && /connected/i.test(stateMatch[1]) && !/disconnected/i.test(stateMatch[1])
      );
      availability.wifiSsid = ssidMatch ? ssidMatch[1].trim() : null;
      availability.wifiSignal = signalMatch ? signalMatch[1].trim() : null;

      const psScript = [
        '$printers = @(Get-Printer | Select-Object Name,DriverName,PortName,PrinterStatus,WorkOffline);',
        '$btPrinters = @();',
        'try { $btPrinters = @(Get-PnpDevice -Class Bluetooth -Status OK -ErrorAction SilentlyContinue | Select-Object FriendlyName,InstanceId) } catch {};',
        '@{ printers = $printers; btPrinters = $btPrinters } | ConvertTo-Json -Compress -Depth 3',
      ].join(' ');
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psScript], {
        timeout: 3500,
      });
      const parsed = JSON.parse(stdout.trim() || '{}') as {
        printers?: Array<Record<string, unknown>>;
        btPrinters?: Array<Record<string, unknown>>;
      };
      const queues = Array.isArray(parsed.printers) ? parsed.printers : parsed.printers ? [parsed.printers] : [];
      for (const q of queues) {
        const name = String(q.Name || '').trim();
        if (!name || /microsoft print to pdf|onenote|xps document writer|fax/i.test(name)) continue;
        const portName = String(q.PortName || '');
        const workOffline = Boolean(q.WorkOffline);
        const statusCode = Number(q.PrinterStatus ?? 0);
        const isOnline = !workOffline && (statusCode === 0 || statusCode === 3);
        pushUnique({
          name,
          driverName: String(q.DriverName || 'Printer Driver'),
          portName,
          connectionType: classifyAgentPort(portName, name),
          status: isOnline ? 'online' : 'offline',
          rawStatus: workOffline ? 'Offline' : 'Ready',
          source: 'local_agent',
        });
      }
      const btList = Array.isArray(parsed.btPrinters) ? parsed.btPrinters : parsed.btPrinters ? [parsed.btPrinters] : [];
      for (const b of btList) {
        const name = String(b.FriendlyName || '').trim();
        const id = String(b.InstanceId || '').trim();
        if (!name) continue;
        if (/^usb\\/i.test(id) || (/bluetooth/i.test(name) && /intel|realtek|qualcomm|mediatek|broadcom|wireless|adapter|radio/i.test(name))) {
          availability.bluetoothAdapterOnline = true;
          if (!availability.bluetoothAdapterName) availability.bluetoothAdapterName = name;
          continue;
        }
        if (/bth\\ms_bthbrb|bth\\ms_bthle/i.test(id)) {
          availability.bluetoothAdapterOnline = true;
          continue;
        }
        if (/enumerator|adapter|radio|transport|avrcp|a2dp|hands-free|headset|earbud|airpod|airdopes|buds|tws|audio|speaker|mouse|keyboard|hid|avctp|rfcomm protocol tdi/i.test(`${name} ${id}`)) continue;
        if (!/bthprint|00001126|00001127|00001101|printer|print|thermal|pos-|pos58|pos80|xprinter|epson|canon|hp |brother|zebra|tsc|bixolon|star|rongta|munbyn|phomemo|niimbot|peripage|mfp|mpt-|rpp/i.test(`${name} ${id}`)) continue;
        pushUnique({
          name,
          driverName: 'Bluetooth Paired Printer',
          portName: id || name,
          connectionType: 'bluetooth',
          status: 'online',
          rawStatus: 'Paired & Ready',
          source: 'local_agent',
        });
      }
    } catch {
      // ignore probe failure
    }
  } else {
    try {
      const { stdout } = await execFileAsync('lpstat', ['-p', '-v'], { timeout: 2500 });
      const uris = new Map<string, string>();
      for (const line of stdout.split('\n')) {
        const u = line.match(/^device for\s+(\S+):\s+(.+)$/i);
        if (u) uris.set(u[1], u[2].trim());
      }
      for (const line of stdout.split('\n')) {
        const m = line.match(/^printer\s+(\S+)\s+(.*)$/i);
        if (!m) continue;
        const name = m[1];
        const port = uris.get(name) || m[2];
        const offline = /disabled|paused|offline/i.test(m[2]);
        pushUnique({
          name,
          driverName: 'CUPS Printer',
          portName: port,
          connectionType: classifyAgentPort(port, name),
          status: offline ? 'offline' : 'online',
          rawStatus: offline ? 'Offline' : 'Ready',
          source: 'local_agent',
        });
      }
    } catch {
      // ignore probe failure
    }
  }
  return { detected: results, availability };
}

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

function startLocalBridgeServer(): void {
  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'GET' && req.url === '/status') {
      const { detected, availability } = await detectLocalOsPrinters();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          hostname: os.hostname(),
          platform: os.platform(),
          availability,
          detected,
        })
      );
      return;
    }

    if (req.method === 'POST' && req.url === '/print') {
      const chunks: Buffer[] = [];
      for await (const ch of req) chunks.push(ch as Buffer);
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          pdfUrl: string;
          printerName: string;
          copies?: number;
          duplex?: boolean;
          jobNumber?: string;
        };
        if (!body.pdfUrl) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'pdfUrl required' }));
          return;
        }
        const pdfRes = await fetch(body.pdfUrl);
        if (!pdfRes.ok) throw new Error(`PDF download failed (${pdfRes.status})`);
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'smartprint-direct-'));
        const pdfPath = path.join(tmpDir, `${body.jobNumber || 'print'}.pdf`);
        try {
          await fs.writeFile(pdfPath, Buffer.from(await pdfRes.arrayBuffer()));
          await sendFileToOsPrinter(pdfPath, {
            queueId: 'direct',
            jobId: 'direct',
            jobNumber: body.jobNumber || 'DIRECT',
            printerName: body.printerName || 'Default',
            copies: body.copies || 1,
            duplex: Boolean(body.duplex),
            colourMode: 'colour',
            paperSize: 'A4',
            pdfUrl: body.pdfUrl,
          });
        } finally {
          await fs.rm(tmpDir, { recursive: true, force: true });
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: (err as Error).message }));
      }
      return;
    }

    res.writeHead(404);
    res.end();
  });

  server.on('error', (err) => {
    console.warn(`[PrintAgent] Local bridge on port ${BRIDGE_PORT} skipped:`, err.message);
  });
  server.listen(BRIDGE_PORT, '127.0.0.1', () => {
    console.log(`[PrintAgent] Local hardware bridge listening on http://127.0.0.1:${BRIDGE_PORT}`);
  });
}

startLocalBridgeServer();
console.log(`[PrintAgent] Started (${MODE}) polling ${SERVER_URL} every ${POLL_MS}ms`);
setInterval(() => {
  pollOnce().catch((err) => console.error('[PrintAgent] Poll error:', (err as Error).message));
}, POLL_MS);
pollOnce().catch((err) => console.error('[PrintAgent] Initial poll error:', (err as Error).message));
