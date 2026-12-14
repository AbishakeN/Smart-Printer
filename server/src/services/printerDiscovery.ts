import { execFile } from 'node:child_process';
import dgram from 'node:dgram';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface DetectedHardwarePrinter {
  name: string;
  driverName: string;
  portName: string;
  connectionType: 'usb' | 'wifi' | 'bluetooth';
  status: 'online' | 'offline';
  rawStatus: string;
  source: 'os_spooler' | 'os_bluetooth' | 'mdns_lan';
  ipAddress?: string;
}

export function classifyPrinterPort(port: string, name: string): 'usb' | 'wifi' | 'bluetooth' {
  const p = `${port} ${name}`.toLowerCase();
  if (p.includes('bth') || p.includes('bluetooth')) return 'bluetooth';
  if (p.includes('usb')) return 'usb';
  if (
    p.includes('wsd') ||
    p.includes('ip_') ||
    p.includes('tcp') ||
    p.includes('http') ||
    p.includes('ipp') ||
    p.includes('dnssd') ||
    p.includes('socket') ||
    p.includes('lpd') ||
    p.includes('wi-fi') ||
    p.includes('wifi') ||
    /\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/.test(p)
  ) {
    return 'wifi';
  }
  return 'usb';
}

function isVirtualOrIgnoredQueue(name: string): boolean {
  return /microsoft print to pdf|onenote|xps document writer|fax|adobe pdf|foxit pdf|cutepdf/i.test(name);
}

function isAudioOrNonPrinterBt(name: string, instanceId: string): boolean {
  const combined = `${name} ${instanceId}`.toLowerCase();
  if (/enumerator|adapter|radio|transport|avrcp|a2dp|hands-free|headset|earbud|airpod|airdopes|buds|tws|audio|speaker|mouse|keyboard|hid|avctp|rfcomm protocol tdi/i.test(combined)) {
    return true;
  }
  // Ignore common Bluetooth audio/HID service UUIDs
  if (/0000110[abcdel]|0000111e|00001124|00001200/i.test(instanceId)) {
    return true;
  }
  return false;
}

function isLikelyBluetoothPrinter(name: string, instanceId: string): boolean {
  const combined = `${name} ${instanceId}`.toLowerCase();
  if (isAudioOrNonPrinterBt(name, instanceId)) return false;
  // Standard Bluetooth printer PnP / HCRP / Serial Port / known printer keywords
  return (
    /bthprint|00001126|00001127|00001101|printer|print|thermal|pos-|pos58|pos80|xprinter|epson|canon|hp |brother|zebra|tsc|bixolon|star|rongta|munbyn|phomemo|niimbot|peripage|mfp/i.test(
      combined
    )
  );
}

function encodeDnsQuestion(serviceName: string): Buffer {
  const header = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  const labels = serviceName.split('.').filter(Boolean);
  const nameParts: Buffer[] = [];
  for (const label of labels) {
    const b = Buffer.from(label, 'utf8');
    nameParts.push(Buffer.from([b.length]), b);
  }
  nameParts.push(Buffer.from([0x00]));
  // QTYPE = PTR (12), QCLASS = IN (1)
  const tail = Buffer.from([0x00, 0x0c, 0x00, 0x01]);
  return Buffer.concat([header, ...nameParts, tail]);
}

function readDnsName(buf: Buffer, offset: number, depth = 0): { name: string; nextOffset: number } {
  if (depth > 8 || offset >= buf.length) return { name: '', nextOffset: offset + 1 };
  const parts: string[] = [];
  let pos = offset;
  let jumped = false;
  let endPos = offset;

  while (pos < buf.length) {
    const len = buf[pos];
    if (len === 0) {
      if (!jumped) endPos = pos + 1;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= buf.length) break;
      const ptr = ((len & 0x3f) << 8) | buf[pos + 1];
      if (!jumped) endPos = pos + 2;
      jumped = true;
      const target = readDnsName(buf, ptr, depth + 1);
      if (target.name) parts.push(target.name);
      break;
    }
    pos++;
    if (pos + len > buf.length) break;
    parts.push(buf.subarray(pos, pos + len).toString('utf8'));
    pos += len;
    if (!jumped) endPos = pos;
  }

  return { name: parts.join('.'), nextOffset: endPos };
}

function extractPrinterNamesFromMdnsPacket(buf: Buffer): string[] {
  if (buf.length < 12) return [];
  const qdCount = buf.readUInt16BE(4);
  const anCount = buf.readUInt16BE(6);
  const nsCount = buf.readUInt16BE(8);
  const arCount = buf.readUInt16BE(10);

  let pos = 12;
  for (let i = 0; i < qdCount && pos < buf.length; i++) {
    pos = readDnsName(buf, pos).nextOffset + 4;
  }

  const found: string[] = [];
  const totalRr = anCount + nsCount + arCount;
  for (let i = 0; i < totalRr && pos + 10 <= buf.length; i++) {
    const { name, nextOffset } = readDnsName(buf, pos);
    pos = nextOffset;
    if (pos + 10 > buf.length) break;
    const type = buf.readUInt16BE(pos);
    const rdLength = buf.readUInt16BE(pos + 8);
    pos += 10;
    if (pos + rdLength > buf.length) break;

    if (type === 12 /* PTR */ && /(_ipp|_ipps|_pdl-datastream|_printer)\._tcp\.local/i.test(name)) {
      const target = readDnsName(buf, pos).name;
      const instance = target.split('._')[0]?.trim();
      if (instance) found.push(instance);
    }
    pos += rdLength;
  }
  return found;
}

/**
 * Active lightweight mDNS (DNS-SD) probe for live Wi-Fi / LAN IPP & AirPrint printers.
 */
export async function discoverLanWifiPrinters(timeoutMs = 1100): Promise<DetectedHardwarePrinter[]> {
  if (process.env.VERCEL === '1') return [];

  return new Promise((resolve) => {
    const discovered = new Map<string, DetectedHardwarePrinter>();
    let socket: dgram.Socket | null = null;
    try {
      socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    } catch {
      resolve([]);
      return;
    }

    const done = () => {
      try {
        socket?.close();
      } catch {}
      resolve(Array.from(discovered.values()));
    };

    const timer = setTimeout(done, timeoutMs);
    socket.on('error', () => {
      clearTimeout(timer);
      done();
    });

    socket.on('message', (msg, rinfo) => {
      try {
        const names = extractPrinterNamesFromMdnsPacket(msg);
        for (const name of names) {
          const key = name.toLowerCase();
          if (!discovered.has(key)) {
            discovered.set(key, {
              name,
              driverName: 'Network Wi-Fi / IPP Printer',
              portName: `ipp://${rinfo.address}`,
              connectionType: 'wifi',
              status: 'online',
              rawStatus: 'Discovered on LAN',
              source: 'mdns_lan',
              ipAddress: rinfo.address,
            });
          }
        }
      } catch {
        // Ignore malformed mDNS packets
      }
    });

    socket.bind(0, () => {
      try {
        for (const svc of ['_ipp._tcp.local', '_ipps._tcp.local', '_pdl-datastream._tcp.local']) {
          const q = encodeDnsQuestion(svc);
          socket?.send(q, 0, q.length, 5353, '224.0.0.251');
        }
      } catch {
        clearTimeout(timer);
        done();
      }
    });
  });
}

/**
 * Discovers live OS-connected USB, Wi-Fi, and paired Bluetooth printers (never returning fake/placeholder printers).
 */
export async function discoverLiveHardwarePrinters(): Promise<{
  osProbeSupported: boolean;
  platform: string;
  detected: DetectedHardwarePrinter[];
}> {
  const detected: DetectedHardwarePrinter[] = [];
  const seen = new Set<string>();
  let osProbeSupported = false;

  const pushUnique = (item: DetectedHardwarePrinter) => {
    const key = `${item.connectionType}:${item.name.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    detected.push(item);
  };

  if (process.platform === 'win32') {
    try {
      const psScript = [
        '$printers = @(Get-Printer | Select-Object Name,DriverName,PortName,PrinterStatus,WorkOffline);',
        '$btPrinters = @();',
        'try { $btPrinters = @(Get-PnpDevice -Class Bluetooth,Printer -Status OK -ErrorAction SilentlyContinue | Where-Object { $_.InstanceId -match "BTH" -and $_.FriendlyName } | Select-Object FriendlyName,InstanceId,Class) } catch {};',
        '@{ printers = $printers; btPrinters = $btPrinters } | ConvertTo-Json -Compress -Depth 3',
      ].join(' ');
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-Command', psScript],
        { timeout: 3500 }
      );
      osProbeSupported = true;
      const parsed = JSON.parse(stdout.trim() || '{}') as {
        printers?: Array<Record<string, unknown>>;
        btPrinters?: Array<Record<string, unknown>>;
      };

      const queues = Array.isArray(parsed.printers)
        ? parsed.printers
        : parsed.printers
        ? [parsed.printers]
        : [];
      for (const q of queues) {
        const name = String(q.Name || '').trim();
        if (!name || isVirtualOrIgnoredQueue(name)) continue;
        const portName = String(q.PortName || '');
        const workOffline = Boolean(q.WorkOffline);
        const statusCode = Number(q.PrinterStatus ?? 0);
        const isOnline = !workOffline && (statusCode === 0 || statusCode === 3 /* Idle */);
        pushUnique({
          name,
          driverName: String(q.DriverName || 'Printer Driver'),
          portName,
          connectionType: classifyPrinterPort(portName, name),
          status: isOnline ? 'online' : 'offline',
          rawStatus: workOffline ? 'Offline' : statusCode === 0 ? 'Ready' : `Status ${statusCode}`,
          source: 'os_spooler',
        });
      }

      const btList = Array.isArray(parsed.btPrinters)
        ? parsed.btPrinters
        : parsed.btPrinters
        ? [parsed.btPrinters]
        : [];
      for (const b of btList) {
        const name = String(b.FriendlyName || '').trim();
        const instanceId = String(b.InstanceId || '').trim();
        if (!name || !isLikelyBluetoothPrinter(name, instanceId)) continue;
        pushUnique({
          name,
          driverName: 'Bluetooth Paired Printer',
          portName: instanceId || name,
          connectionType: 'bluetooth',
          status: 'online',
          rawStatus: 'Paired & Ready',
          source: 'os_bluetooth',
        });
      }
    } catch {
      osProbeSupported = false;
    }
  } else if (process.env.VERCEL !== '1') {
    try {
      const { stdout } = await execFileAsync('lpstat', ['-p', '-v'], { timeout: 2500 });
      osProbeSupported = true;
      const uris = new Map<string, string>();
      for (const line of stdout.split('\n')) {
        const uriMatch = line.match(/^device for\s+(\S+):\s+(.+)$/i);
        if (uriMatch) {
          uris.set(uriMatch[1], uriMatch[2].trim());
        }
      }
      for (const line of stdout.split('\n')) {
        const m = line.match(/^printer\s+(\S+)\s+(.*)$/i);
        if (!m) continue;
        const name = m[1];
        const port = uris.get(name) || m[2];
        const isOffline = /disabled|paused|offline/i.test(m[2]);
        pushUnique({
          name,
          driverName: 'CUPS Printer',
          portName: port,
          connectionType: classifyPrinterPort(port, name),
          status: isOffline ? 'offline' : 'online',
          rawStatus: isOffline ? 'Offline' : 'Ready',
          source: 'os_spooler',
        });
      }
    } catch {
      osProbeSupported = false;
    }
  }

  // Also run fast LAN mDNS scan for live Wi-Fi printers when running locally/on LAN
  const lanWifi = await discoverLanWifiPrinters().catch(() => []);
  for (const w of lanWifi) {
    pushUnique(w);
  }

  return {
    osProbeSupported,
    platform: process.platform,
    detected,
  };
}
