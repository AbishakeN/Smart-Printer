import { execFile } from 'node:child_process';
import dgram from 'node:dgram';
import net from 'node:net';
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

export interface HardwareAvailabilitySummary {
  bluetoothAdapterOnline: boolean;
  bluetoothAdapterName: string | null;
  wifiConnected: boolean;
  wifiSsid: string | null;
  wifiSignal: string | null;
  pairedBluetoothCount: number;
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

function isBluetoothSystemNode(name: string, instanceId: string): boolean {
  const combined = `${name} ${instanceId}`.toLowerCase();
  return /enumerator|adapter|radio|transport|avrcp|a2dp|hands-free|headset|avctp|rfcomm protocol tdi|ms_bth|ms_rfcomm/i.test(
    combined
  ) || /^usb\\/i.test(instanceId);
}

function isBluetoothAudioOrInput(name: string, instanceId: string): boolean {
  const combined = `${name} ${instanceId}`.toLowerCase();
  if (/earbud|airpod|airdopes|buds|tws|headphone|headset|speaker|soundbar|mouse|keyboard|gamepad/i.test(combined)) {
    return true;
  }
  return /0000110[abcdel]|0000111e|00001124|00001200/i.test(instanceId);
}

function isLikelyBluetoothPrinter(name: string, instanceId: string): boolean {
  if (isBluetoothSystemNode(name, instanceId) || isBluetoothAudioOrInput(name, instanceId)) {
    return false;
  }
  const combined = `${name} ${instanceId}`.toLowerCase();
  // Match known printer/HCRP/SPP profiles or any paired non-audio DEV_ device
  if (
    /bthprint|00001126|00001127|00001101|printer|print|thermal|pos-|pos58|pos80|xprinter|epson|canon|hp |brother|zebra|tsc|bixolon|star|rongta|munbyn|phomemo|niimbot|peripage|mfp|mpt-|rpp/i.test(
      combined
    )
  ) {
    return true;
  }
  return false;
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

    if (type === 12 && /(_ipp|_ipps|_pdl-datastream|_printer)\._tcp\.local/i.test(name)) {
      const target = readDnsName(buf, pos).name;
      const instance = target.split('._')[0]?.trim();
      if (instance) found.push(instance);
    }
    pos += rdLength;
  }
  return found;
}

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

function checkTcpPort(host: string, port: number, timeoutMs = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = net.connect({ host, port });
    const done = (ok: boolean) => {
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.on('connect', () => done(true));
    sock.on('timeout', () => done(false));
    sock.on('error', () => done(false));
  });
}

/**
 * Probes standard printer TCP ports (631 IPP, 9100 RAW/JetDirect, 515 LPD) on a LAN Wi-Fi IP.
 */
export async function probeNetworkPrinterIp(ip: string): Promise<{
  reachable: boolean;
  openPorts: number[];
}> {
  if (process.env.VERCEL === '1') {
    return { reachable: false, openPorts: [] };
  }
  const ports = [631, 9100, 515];
  const checks = await Promise.all(ports.map(async (p) => ((await checkTcpPort(ip, p, 900)) ? p : null)));
  const openPorts = checks.filter((p): p is number => p !== null);
  return { reachable: openPorts.length > 0, openPorts };
}

async function probeWindowsWifiInterface(): Promise<{
  connected: boolean;
  ssid: string | null;
  signal: string | null;
}> {
  try {
    const { stdout } = await execFileAsync('netsh', ['wlan', 'show', 'interfaces'], { timeout: 1500 });
    const stateMatch = stdout.match(/^\s*State\s*:\s*(.+)$/im);
    const ssidMatch = stdout.match(/^\s*SSID\s*:\s*(.+)$/im);
    const signalMatch = stdout.match(/^\s*Signal\s*:\s*(.+)$/im);
    const connected = Boolean(stateMatch && /connected/i.test(stateMatch[1]) && !/disconnected/i.test(stateMatch[1]));
    return {
      connected,
      ssid: ssidMatch ? ssidMatch[1].trim() : null,
      signal: signalMatch ? signalMatch[1].trim() : null,
    };
  } catch {
    return { connected: false, ssid: null, signal: null };
  }
}

export async function discoverLiveHardwarePrinters(): Promise<{
  osProbeSupported: boolean;
  platform: string;
  availability: HardwareAvailabilitySummary;
  detected: DetectedHardwarePrinter[];
}> {
  const detected: DetectedHardwarePrinter[] = [];
  const seen = new Set<string>();
  let osProbeSupported = false;

  const availability: HardwareAvailabilitySummary = {
    bluetoothAdapterOnline: false,
    bluetoothAdapterName: null,
    wifiConnected: false,
    wifiSsid: null,
    wifiSignal: null,
    pairedBluetoothCount: 0,
  };

  const pushUnique = (item: DetectedHardwarePrinter) => {
    const key = `${item.connectionType}:${item.name.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    detected.push(item);
  };

  const lanWifiPromise = discoverLanWifiPrinters(750).catch(() => []);

  if (process.platform === 'win32') {
    const [wifiInfo, psResult] = await Promise.all([
      probeWindowsWifiInterface(),
      (async () => {
        const psScript = [
          '$printers = @(Get-Printer | Select-Object Name,DriverName,PortName,PrinterStatus,WorkOffline);',
          '$btAll = @();',
          'try { $btAll = @(Get-PnpDevice -Class Bluetooth -Status OK -ErrorAction SilentlyContinue | Select-Object FriendlyName,InstanceId) } catch {};',
          '@{ printers = $printers; btAll = $btAll } | ConvertTo-Json -Compress -Depth 3',
        ].join(' ');
        try {
          const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psScript], {
            timeout: 3500,
          });
          return JSON.parse(stdout.trim() || '{}') as {
            printers?: Array<Record<string, unknown>>;
            btAll?: Array<Record<string, unknown>>;
          };
        } catch {
          return null;
        }
      })(),
    ]);

    availability.wifiConnected = wifiInfo.connected;
    availability.wifiSsid = wifiInfo.ssid;
    availability.wifiSignal = wifiInfo.signal;

    if (psResult) {
      osProbeSupported = true;
      const queues = Array.isArray(psResult.printers)
        ? psResult.printers
        : psResult.printers
        ? [psResult.printers]
        : [];
      for (const q of queues) {
        const name = String(q.Name || '').trim();
        if (!name || isVirtualOrIgnoredQueue(name)) continue;
        const portName = String(q.PortName || '');
        const workOffline = Boolean(q.WorkOffline);
        const statusCode = Number(q.PrinterStatus ?? 0);
        const isOnline = !workOffline && (statusCode === 0 || statusCode === 3);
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

      const btList = Array.isArray(psResult.btAll)
        ? psResult.btAll
        : psResult.btAll
        ? [psResult.btAll]
        : [];

      const pairedDevs = new Set<string>();
      for (const b of btList) {
        const name = String(b.FriendlyName || '').trim();
        const instanceId = String(b.InstanceId || '').trim();
        if (!name) continue;
        if (/^usb\\/i.test(instanceId) || /bluetooth/i.test(name) && /intel|realtek|qualcomm|mediatek|broadcom|wireless|adapter|radio/i.test(name)) {
          availability.bluetoothAdapterOnline = true;
          if (!availability.bluetoothAdapterName) availability.bluetoothAdapterName = name;
          continue;
        }
        if (/bth\\ms_bthbrb|bth\\ms_bthle/i.test(instanceId)) {
          availability.bluetoothAdapterOnline = true;
          continue;
        }
        if (!isBluetoothSystemNode(name, instanceId) && !isBluetoothAudioOrInput(name, instanceId)) {
          pairedDevs.add(name.toLowerCase());
        }
        if (isLikelyBluetoothPrinter(name, instanceId)) {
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
      }
      availability.pairedBluetoothCount = pairedDevs.size;
    }
  } else if (process.env.VERCEL !== '1') {
    try {
      const { stdout } = await execFileAsync('lpstat', ['-p', '-v'], { timeout: 2500 });
      osProbeSupported = true;
      const uris = new Map<string, string>();
      for (const line of stdout.split('\n')) {
        const uriMatch = line.match(/^device for\s+(\S+):\s+(.+)$/i);
        if (uriMatch) uris.set(uriMatch[1], uriMatch[2].trim());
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

  const lanWifi = await lanWifiPromise;
  for (const w of lanWifi) {
    pushUnique(w);
  }

  return {
    osProbeSupported,
    platform: process.platform,
    availability,
    detected,
  };
}
