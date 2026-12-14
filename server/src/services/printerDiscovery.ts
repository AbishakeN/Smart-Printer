import { execFile } from 'node:child_process';
import dgram from 'node:dgram';
import net from 'node:net';
import os from 'node:os';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface DetectedHardwarePrinter {
  name: string;
  driverName: string;
  portName: string;
  connectionType: 'usb' | 'wifi' | 'bluetooth';
  status: 'online' | 'offline';
  rawStatus: string;
  source: 'os_spooler' | 'os_bluetooth' | 'mdns_lan' | 'subnet_scan';
  ipAddress?: string;
}

export interface PairedBluetoothCandidate {
  name: string;
  address: string;
  likelyPrinter: boolean;
}

export interface HardwareAvailabilitySummary {
  bluetoothAdapterOnline: boolean;
  bluetoothAdapterName: string | null;
  wifiConnected: boolean;
  wifiSsid: string | null;
  wifiSignal: string | null;
  pairedBluetoothCount: number;
  pairedBluetoothDevices: PairedBluetoothCandidate[];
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

function isLikelyBluetoothPrinterName(name: string): boolean {
  return /printer|print|thermal|pos-|pos58|pos80|xprinter|epson|canon|hp |brother|zebra|tsc|bixolon|star|rongta|munbyn|phomemo|niimbot|peripage|mfp|mpt-|rpp|zj-|hprt|godex/i.test(
    name
  );
}

function isObviousEarbudOrAudio(name: string): boolean {
  return /airdopes|airpod|buds|tws|earbud|headphone|headset|speaker|soundbar|hands-free|avrcp/i.test(name);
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

export async function discoverLanWifiPrinters(timeoutMs = 800): Promise<DetectedHardwarePrinter[]> {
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

export async function probeNetworkPrinterIp(ip: string): Promise<{
  reachable: boolean;
  openPorts: number[];
}> {
  if (process.env.VERCEL === '1') {
    return { reachable: false, openPorts: [] };
  }
  const ports = [9100, 631, 515];
  const checks = await Promise.all(ports.map(async (p) => ((await checkTcpPort(ip, p, 900)) ? p : null)));
  const openPorts = checks.filter((p): p is number => p !== null);
  return { reachable: openPorts.length > 0, openPorts };
}

/**
 * Scans active private IPv4 /24 LAN subnets concurrently for printers on ports 9100 (RAW) and 631 (IPP).
 */
export async function scanLocalSubnetPrinters(timeoutMs = 240): Promise<DetectedHardwarePrinter[]> {
  if (process.env.VERCEL === '1') return [];
  const ifaces = os.networkInterfaces();
  const prefixes = new Set<string>();
  const localIps = new Set<string>();

  for (const entries of Object.values(ifaces)) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        localIps.add(entry.address);
        const parts = entry.address.split('.');
        if (parts.length === 4) {
          prefixes.add(`${parts[0]}.${parts[1]}.${parts[2]}`);
        }
      }
    }
  }

  if (prefixes.size === 0) return [];
  const found: DetectedHardwarePrinter[] = [];
  const targets: string[] = [];
  for (const prefix of Array.from(prefixes).slice(0, 2)) {
    for (let host = 1; host <= 254; host++) {
      const ip = `${prefix}.${host}`;
      if (!localIps.has(ip)) targets.push(ip);
    }
  }

  const batchSize = 64;
  for (let i = 0; i < targets.length; i += batchSize) {
    const batch = targets.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (ip) => {
        const [p9100, p631] = await Promise.all([
          checkTcpPort(ip, 9100, timeoutMs),
          checkTcpPort(ip, 631, timeoutMs),
        ]);
        if (!p9100 && !p631) return null;
        const port = p9100 ? 9100 : 631;
        return {
          name: `Network Printer (${ip})`,
          driverName: p9100 ? 'RAW TCP Printer (Port 9100)' : 'IPP Network Printer (Port 631)',
          portName: `${ip}:${port}`,
          connectionType: 'wifi' as const,
          status: 'online' as const,
          rawStatus: `Live on ${ip}:${port}`,
          source: 'subnet_scan' as const,
          ipAddress: ip,
        };
      })
    );
    for (const item of results) {
      if (item) found.push(item);
    }
  }
  return found;
}

export function parseNetworkPrinterTarget(systemName?: string | null, model?: string | null): { host: string; port: number } | null {
  const combined = `${systemName || ''} ${model || ''}`;
  const ipMatch = combined.match(/(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{2,5}))?/);
  if (!ipMatch) return null;
  const host = ipMatch[1];
  const explicitPort = ipMatch[2] ? Number(ipMatch[2]) : undefined;
  const port = explicitPort || (/631|ipp/i.test(combined) ? 631 : 9100);
  return { host, port };
}

export async function sendRawToNetworkPrinter(host: string, port: number, payload: Buffer): Promise<void> {
  if (port === 631) {
    const uri = `ipp://${host}:631/ipp/print`;
    const attrBuf = Buffer.concat([
      Buffer.from([0x01, 0x01, 0x00, 0x02, 0x00, 0x00, 0x00, 0x01, 0x01]),
      Buffer.from([0x47, 0x00, 0x12]),
      Buffer.from('attributes-charset', 'ascii'),
      Buffer.from([0x00, 0x05]),
      Buffer.from('utf-8', 'ascii'),
      Buffer.from([0x48, 0x00, 0x1b]),
      Buffer.from('attributes-natural-language', 'ascii'),
      Buffer.from([0x00, 0x05]),
      Buffer.from('en-us', 'ascii'),
      Buffer.from([0x45, 0x00, 0x0b]),
      Buffer.from('printer-uri', 'ascii'),
      Buffer.from([0x00, uri.length]),
      Buffer.from(uri, 'ascii'),
      Buffer.from([0x03]),
    ]);
    const body = Buffer.concat([attrBuf, payload]);
    const res = await fetch(`http://${host}:631/ipp/print`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/ipp' },
      body,
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(`IPP printer rejected job (${res.status})`);
    }
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const sock = net.connect({ host, port });
    sock.setTimeout(6000);
    sock.on('connect', () => {
      sock.write(payload, (err) => {
        if (err) {
          sock.destroy();
          reject(err);
        } else {
          sock.end(() => resolve());
        }
      });
    });
    sock.on('timeout', () => {
      sock.destroy();
      reject(new Error(`Printer connection timed out (${host}:${port})`));
    });
    sock.on('error', (err) => {
      sock.destroy();
      reject(err);
    });
  });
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

async function probeWindowsBluetoothRegistry(): Promise<{
  adapterOnline: boolean;
  adapterName: string | null;
  devices: PairedBluetoothCandidate[];
}> {
  const [enumOut, devsOut] = await Promise.all([
    execFileAsync('reg', ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Enum\\BTH', '/s', '/f', 'MS_BTHBRB'], {
      timeout: 1200,
    })
      .then((r) => r.stdout)
      .catch(() => ''),
    execFileAsync('reg', ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\BTHPORT\\Parameters\\Devices', '/v', 'Name', '/s'], {
      timeout: 1200,
    })
      .then((r) => r.stdout)
      .catch(() => ''),
  ]);

  const adapterOnline = /MS_BTHBRB/i.test(enumOut);
  const descMatch = enumOut.match(/DeviceDesc\s+REG_SZ\s+([^\r\n]+)/i);
  const adapterName = descMatch ? descMatch[1].split(';').pop()?.trim() || 'Windows Bluetooth Radio' : null;

  const devices: PairedBluetoothCandidate[] = [];
  const blocks = devsOut.split(/\r?\n\r?\n/);
  for (const blk of blocks) {
    const macMatch = blk.match(/Devices\\([0-9a-fA-F]{12})/i);
    const hexMatch = blk.match(/Name\s+REG_BINARY\s+([0-9a-fA-F]+)/i);
    if (!macMatch || !hexMatch) continue;
    const rawName = Buffer.from(hexMatch[1], 'hex').toString('utf8').replace(/\0+$/, '').trim();
    if (!rawName) continue;
    const addr = macMatch[1].toUpperCase().match(/.{2}/g)?.join(':') || macMatch[1];
    devices.push({
      name: rawName,
      address: addr,
      likelyPrinter: isLikelyBluetoothPrinterName(rawName) && !isObviousEarbudOrAudio(rawName),
    });
  }

  return { adapterOnline, adapterName, devices };
}

async function probeWindowsInstalledPrintersViaRegistry(): Promise<DetectedHardwarePrinter[]> {
  try {
    const { stdout } = await execFileAsync(
      'reg',
      ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Print\\Printers', '/s'],
      { timeout: 1500 }
    );
    const results: DetectedHardwarePrinter[] = [];
    const sections = stdout.split(/HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\Print\\Printers\\/i);
    for (const sec of sections.slice(1)) {
      const firstLineEnd = sec.indexOf('\n');
      const keyName = (firstLineEnd >= 0 ? sec.slice(0, firstLineEnd) : sec).trim();
      if (!keyName || keyName.includes('\\')) continue;
      const nameMatch = sec.match(/^\s*Name\s+REG_SZ\s+(.+)$/im);
      const portMatch = sec.match(/^\s*Port\s+REG_SZ\s+(.+)$/im);
      const driverMatch = sec.match(/^\s*Printer Driver\s+REG_SZ\s+(.+)$/im);
      const name = (nameMatch ? nameMatch[1] : keyName).trim();
      if (!name || isVirtualOrIgnoredQueue(name)) continue;
      const port = portMatch ? portMatch[1].trim() : '';
      const driver = driverMatch ? driverMatch[1].trim() : 'Windows Printer Driver';
      results.push({
        name,
        driverName: driver,
        portName: port,
        connectionType: classifyPrinterPort(port, name),
        status: 'online',
        rawStatus: 'Installed',
        source: 'os_spooler',
      });
    }
    return results;
  } catch {
    return [];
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
    pairedBluetoothDevices: [],
  };

  const pushUnique = (item: DetectedHardwarePrinter) => {
    const key = `${item.connectionType}:${item.name.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    detected.push(item);
  };

  const lanWifiPromise = discoverLanWifiPrinters(800).catch(() => []);
  const subnetScanPromise = scanLocalSubnetPrinters(240).catch(() => []);

  if (process.platform === 'win32') {
    const [wifiInfo, btReg, regPrinters] = await Promise.all([
      probeWindowsWifiInterface(),
      probeWindowsBluetoothRegistry(),
      probeWindowsInstalledPrintersViaRegistry(),
    ]);

    osProbeSupported = true;
    availability.wifiConnected = wifiInfo.connected;
    availability.wifiSsid = wifiInfo.ssid;
    availability.wifiSignal = wifiInfo.signal;
    availability.bluetoothAdapterOnline = btReg.adapterOnline || btReg.devices.length > 0;
    availability.bluetoothAdapterName = btReg.adapterName;
    availability.pairedBluetoothDevices = btReg.devices;
    availability.pairedBluetoothCount = btReg.devices.length;

    for (const q of regPrinters) {
      pushUnique(q);
    }
    for (const btDev of btReg.devices) {
      if (btDev.likelyPrinter) {
        pushUnique({
          name: btDev.name,
          driverName: 'Bluetooth Paired Printer',
          portName: btDev.address,
          connectionType: 'bluetooth',
          status: 'online',
          rawStatus: 'Paired & Ready',
          source: 'os_bluetooth',
        });
      }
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

  const [lanWifi, subnetPrinters] = await Promise.all([lanWifiPromise, subnetScanPromise]);
  for (const w of [...lanWifi, ...subnetPrinters]) {
    pushUnique(w);
  }

  return {
    osProbeSupported,
    platform: process.platform,
    availability,
    detected,
  };
}
