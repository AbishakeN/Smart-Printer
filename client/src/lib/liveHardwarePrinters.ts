import { EscPosBuilder, buildTestPrintEscPos } from '@smartprint/shared';
import { apiFetch } from './api';
import { renderPdfPages } from './pdfClient';

export const BLUETOOTH_PRINTER_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb', // Common BLE thermal/POS service
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // Transparent UART / SPP-over-BLE
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // ESC/POS / Star BLE service
  '0000ffe0-0000-1000-8000-00805f9b34fb', // HM-10 / thermal serial BLE service
  'generic_access',
  'device_information',
];

export interface LiveBleDevice {
  id: string;
  name: string;
  connected: boolean;
  hasWritableChannel: boolean;
}

export interface LiveUsbDevice {
  id: string;
  name: string;
  manufacturerName: string;
  vendorId: number;
  productId: number;
  connected: boolean;
  claimed: boolean;
}

export interface LocalAgentBridgePrinter {
  name: string;
  driverName: string;
  portName: string;
  connectionType: 'usb' | 'wifi' | 'bluetooth';
  status: 'online' | 'offline';
  rawStatus: string;
  source: 'local_agent';
  ipAddress?: string;
}

export interface LiveAvailabilityPayload {
  bluetoothAdapterOnline?: boolean;
  bluetoothAdapterName?: string | null;
  wifiConnected?: boolean;
  wifiSsid?: string | null;
  wifiSignal?: string | null;
  pairedBluetoothDevices?: Array<{ name: string; address: string; likelyPrinter: boolean }>;
}

interface GattCharacteristicLike {
  properties?: { write?: boolean; writeWithoutResponse?: boolean };
  writeValueWithResponse?: (data: BufferSource) => Promise<void>;
  writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
  writeValue?: (data: BufferSource) => Promise<void>;
}

interface GattServiceLike {
  getCharacteristics: () => Promise<GattCharacteristicLike[]>;
}

interface GattServerLike {
  connected?: boolean;
  connect: () => Promise<GattServerLike>;
  disconnect?: () => void;
  getPrimaryServices: () => Promise<GattServiceLike[]>;
}

export interface WebBluetoothDeviceLike {
  id: string;
  name?: string;
  gatt?: GattServerLike;
  addEventListener?: (event: string, cb: () => void) => void;
  removeEventListener?: (event: string, cb: () => void) => void;
}

interface UsbEndpointLike {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: 'bulk' | 'interrupt' | 'isochronous';
}

interface UsbAlternateLike {
  interfaceClass: number;
  endpoints: UsbEndpointLike[];
}

interface UsbInterfaceLike {
  interfaceNumber: number;
  claimed: boolean;
  alternates: UsbAlternateLike[];
}

interface UsbConfigurationLike {
  configurationValue: number;
  interfaces: UsbInterfaceLike[];
}

export interface WebUsbDeviceLike {
  vendorId: number;
  productId: number;
  productName?: string;
  manufacturerName?: string;
  serialNumber?: string;
  opened: boolean;
  configuration?: UsbConfigurationLike | null;
  open: () => Promise<void>;
  close: () => Promise<void>;
  selectConfiguration: (configurationValue: number) => Promise<void>;
  claimInterface: (interfaceNumber: number) => Promise<void>;
  releaseInterface: (interfaceNumber: number) => Promise<void>;
  transferOut: (endpointNumber: number, data: BufferSource) => Promise<{ status: string; bytesWritten: number }>;
}

const bleDevices = new Map<
  string,
  {
    device: WebBluetoothDeviceLike;
    characteristic: GattCharacteristicLike | null;
    manualDisconnect: boolean;
    listenerAttached: boolean;
  }
>();

const usbDevices = new Map<
  string,
  {
    device: WebUsbDeviceLike;
    interfaceNumber: number | null;
    endpointOut: number | null;
  }
>();

const stateListeners = new Set<() => void>();

export function subscribeHardwareConnectionState(cb: () => void): () => void {
  stateListeners.add(cb);
  return () => stateListeners.delete(cb);
}

function notifyHardwareChange(): void {
  for (const cb of stateListeners) cb();
}

export function formatHardwareError(err: unknown, contextLabel = 'Printer'): string {
  const e = err as { name?: string; message?: string };
  const msg = e?.message || 'Unknown hardware error';
  if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') {
    return `${contextLabel} permission denied by browser. Allow hardware access over HTTPS or localhost and retry.`;
  }
  if (e?.name === 'NotFoundError') {
    return `No ${contextLabel.toLowerCase()} device selected or device out of range.`;
  }
  if (e?.name === 'NetworkError' || e?.name === 'InvalidStateError') {
    return `${contextLabel} is busy, offline, or out of range.`;
  }
  if (e?.name === 'AbortError' || /timeout|timed out/i.test(msg)) {
    return `${contextLabel} connection timed out.`;
  }
  return msg;
}

export async function reportPrinterErrorToServer(params: {
  shopId?: string;
  context: string;
  message: string;
  connectionType?: string;
  printerName?: string;
}): Promise<void> {
  console.error(`[ExpressPrint:${params.context}]`, params.message, params);
  if (!params.shopId) return;
  await apiFetch(`/printers/${params.shopId}/log-error`, {
    method: 'POST',
    body: JSON.stringify({
      context: params.context,
      message: params.message,
      connectionType: params.connectionType,
      printerName: params.printerName,
    }),
  }).catch(() => {});
}

async function findWritableCharacteristic(gatt?: GattServerLike): Promise<GattCharacteristicLike | null> {
  if (!gatt) return null;
  try {
    const server = gatt.connected ? gatt : await gatt.connect();
    const services = await server.getPrimaryServices();
    for (const svc of services) {
      const chars = await svc.getCharacteristics();
      for (const ch of chars) {
        if (ch.properties?.writeWithoutResponse || ch.properties?.write) {
          return ch;
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

function attachBleAutoReconnect(device: WebBluetoothDeviceLike): void {
  const existing = bleDevices.get(device.id);
  if (existing?.listenerAttached) return;

  device.addEventListener?.('gattserverdisconnected', () => {
    const entry = bleDevices.get(device.id);
    if (!entry || entry.manualDisconnect) {
      notifyHardwareChange();
      return;
    }
    notifyHardwareChange();
    void (async () => {
      for (let attempt = 1; attempt <= 3; attempt++) {
        await new Promise((r) => setTimeout(r, attempt * 1200));
        const cur = bleDevices.get(device.id);
        if (!cur || cur.manualDisconnect) return;
        try {
          if (cur.device.gatt?.connect) {
            await cur.device.gatt.connect();
            cur.characteristic = await findWritableCharacteristic(cur.device.gatt);
            notifyHardwareChange();
            return;
          }
        } catch {
          // Retry next backoff
        }
      }
    })();
  });

  if (existing) existing.listenerAttached = true;
}

export async function requestLiveBluetoothPrinter(): Promise<LiveBleDevice> {
  const nav = navigator as Navigator & {
    bluetooth?: {
      requestDevice: (opts: {
        acceptAllDevices: boolean;
        optionalServices?: string[];
      }) => Promise<WebBluetoothDeviceLike>;
    };
  };

  if (!nav.bluetooth?.requestDevice) {
    throw new Error('Web Bluetooth requires Chrome or Edge over HTTPS (or localhost).');
  }

  // Executed synchronously within user gesture before any await fetch
  const device = await nav.bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: BLUETOOTH_PRINTER_SERVICES,
  });

  if (device.gatt?.connect) {
    await device.gatt.connect();
  }
  const characteristic = await findWritableCharacteristic(device.gatt);
  bleDevices.set(device.id, {
    device,
    characteristic,
    manualDisconnect: false,
    listenerAttached: false,
  });
  attachBleAutoReconnect(device);
  notifyHardwareChange();

  return {
    id: device.id,
    name: (device.name || `Bluetooth Printer (${device.id.slice(0, 6)})`).trim(),
    connected: Boolean(device.gatt?.connected),
    hasWritableChannel: Boolean(characteristic),
  };
}

export async function reconnectKnownBluetoothDevice(idOrName: string): Promise<LiveBleDevice | null> {
  const match = Array.from(bleDevices.values()).find(
    (e) => e.device.id === idOrName || e.device.name === idOrName || idOrName.includes(e.device.id)
  );
  if (!match) return null;
  match.manualDisconnect = false;
  if (match.device.gatt?.connect) {
    await match.device.gatt.connect();
    match.characteristic = await findWritableCharacteristic(match.device.gatt);
  }
  notifyHardwareChange();
  return {
    id: match.device.id,
    name: (match.device.name || 'Bluetooth Printer').trim(),
    connected: Boolean(match.device.gatt?.connected),
    hasWritableChannel: Boolean(match.characteristic),
  };
}

export function disconnectBluetoothDevice(idOrName: string): void {
  for (const [, entry] of bleDevices.entries()) {
    if (
      !idOrName ||
      entry.device.id === idOrName ||
      entry.device.name === idOrName ||
      idOrName.includes(entry.device.id)
    ) {
      entry.manualDisconnect = true;
      try {
        entry.device.gatt?.disconnect?.();
      } catch {}
    }
  }
  notifyHardwareChange();
}

export async function getKnownLiveBluetoothDevices(): Promise<LiveBleDevice[]> {
  const result = new Map<string, LiveBleDevice>();

  for (const [id, entry] of bleDevices.entries()) {
    result.set(id, {
      id,
      name: (entry.device.name || `Bluetooth Printer (${id.slice(0, 6)})`).trim(),
      connected: Boolean(entry.device.gatt?.connected),
      hasWritableChannel: Boolean(entry.characteristic),
    });
  }

  try {
    const nav = navigator as Navigator & {
      bluetooth?: { getDevices?: () => Promise<WebBluetoothDeviceLike[]> };
    };
    if (nav.bluetooth?.getDevices) {
      const paired = await nav.bluetooth.getDevices();
      for (const dev of paired) {
        if (!bleDevices.has(dev.id)) {
          bleDevices.set(dev.id, {
            device: dev,
            characteristic: null,
            manualDisconnect: false,
            listenerAttached: false,
          });
          attachBleAutoReconnect(dev);
        }
        result.set(dev.id, {
          id: dev.id,
          name: (dev.name || `Bluetooth Printer (${dev.id.slice(0, 6)})`).trim(),
          connected: Boolean(dev.gatt?.connected),
          hasWritableChannel: Boolean(bleDevices.get(dev.id)?.characteristic),
        });
      }
    }
  } catch {
    // getDevices() may not be enabled in all browsers
  }

  return Array.from(result.values());
}

export function formatUsbDeviceId(dev: WebUsbDeviceLike): string {
  const vid = dev.vendorId.toString(16).padStart(4, '0');
  const pid = dev.productId.toString(16).padStart(4, '0');
  return `usb-${vid}:${pid}${dev.serialNumber ? `-${dev.serialNumber}` : ''}`;
}

export async function openAndClaimUsbPrinter(dev: WebUsbDeviceLike): Promise<LiveUsbDevice> {
  if (!dev.opened) {
    await dev.open();
  }
  if (!dev.configuration) {
    await dev.selectConfiguration(1);
  }
  let chosenIface: number | null = null;
  let chosenEndpoint: number | null = null;
  const interfaces = dev.configuration?.interfaces ?? [];

  // Prefer Printer Class (7), else first interface with an OUT endpoint
  for (const pass of [0, 1]) {
    for (const iface of interfaces) {
      for (const alt of iface.alternates) {
        if (pass === 0 && alt.interfaceClass !== 7) continue;
        const outEp = alt.endpoints.find((ep) => ep.direction === 'out');
        if (outEp) {
          chosenIface = iface.interfaceNumber;
          chosenEndpoint = outEp.endpointNumber;
          break;
        }
      }
      if (chosenIface !== null) break;
    }
    if (chosenIface !== null) break;
  }

  if (chosenIface !== null) {
    await dev.claimInterface(chosenIface);
  }

  const id = formatUsbDeviceId(dev);
  usbDevices.set(id, {
    device: dev,
    interfaceNumber: chosenIface,
    endpointOut: chosenEndpoint,
  });
  notifyHardwareChange();

  return {
    id,
    name: (dev.productName || `USB Printer (${dev.vendorId.toString(16)}:${dev.productId.toString(16)})`).trim(),
    manufacturerName: dev.manufacturerName || 'USB Printer',
    vendorId: dev.vendorId,
    productId: dev.productId,
    connected: Boolean(dev.opened),
    claimed: chosenIface !== null,
  };
}

export async function requestLiveUsbPrinter(): Promise<LiveUsbDevice> {
  const nav = navigator as Navigator & {
    usb?: {
      requestDevice: (opts: { filters: Array<{ classCode?: number }> }) => Promise<WebUsbDeviceLike>;
    };
  };

  if (!nav.usb?.requestDevice) {
    throw new Error('WebUSB requires Chrome or Edge over HTTPS (or localhost).');
  }

  // Filter USB Printer Class (0x07) synchronously inside user click gesture
  const dev = await nav.usb.requestDevice({ filters: [{ classCode: 7 }] });
  return openAndClaimUsbPrinter(dev);
}

export async function disconnectUsbDevice(idOrName: string): Promise<void> {
  for (const [id, entry] of usbDevices.entries()) {
    if (
      !idOrName ||
      id === idOrName ||
      entry.device.productName === idOrName ||
      idOrName.includes(id)
    ) {
      try {
        if (entry.interfaceNumber !== null) {
          await entry.device.releaseInterface(entry.interfaceNumber);
        }
        if (entry.device.opened) {
          await entry.device.close();
        }
      } catch {}
      usbDevices.delete(id);
    }
  }
  notifyHardwareChange();
}

export async function getLiveUsbDevices(): Promise<LiveUsbDevice[]> {
  try {
    const nav = navigator as Navigator & {
      usb?: { getDevices?: () => Promise<WebUsbDeviceLike[]> };
    };
    if (!nav.usb?.getDevices) return [];
    const list = await nav.usb.getDevices();
    return list.map((dev) => {
      const id = formatUsbDeviceId(dev);
      const cached = usbDevices.get(id);
      return {
        id,
        name: (dev.productName || `USB Printer (${dev.vendorId.toString(16)}:${dev.productId.toString(16)})`).trim(),
        manufacturerName: dev.manufacturerName || 'USB Printer',
        vendorId: dev.vendorId,
        productId: dev.productId,
        connected: Boolean(dev.opened || cached?.device.opened),
        claimed: Boolean(cached?.interfaceNumber !== null && cached?.interfaceNumber !== undefined),
      };
    });
  } catch {
    return [];
  }
}

export async function getBrowserBluetoothAvailability(): Promise<{
  supported: boolean;
  available: boolean;
}> {
  const nav = navigator as Navigator & {
    bluetooth?: { getAvailability?: () => Promise<boolean>; requestDevice?: unknown };
  };
  if (!nav.bluetooth) return { supported: false, available: false };
  try {
    if (nav.bluetooth.getAvailability) {
      return { supported: true, available: await nav.bluetooth.getAvailability() };
    }
    return { supported: true, available: true };
  } catch {
    return { supported: true, available: false };
  }
}

export async function probeLocalPrintAgent(): Promise<{
  running: boolean;
  hostname?: string;
  platform?: string;
  availability?: LiveAvailabilityPayload;
  detected: LocalAgentBridgePrinter[];
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 900);
  try {
    const res = await fetch('http://127.0.0.1:4199/status', { signal: controller.signal });
    if (!res.ok) return { running: false, detected: [] };
    const data = (await res.json()) as {
      ok?: boolean;
      hostname?: string;
      platform?: string;
      availability?: LiveAvailabilityPayload;
      detected?: LocalAgentBridgePrinter[];
    };
    return {
      running: Boolean(data.ok),
      hostname: data.hostname,
      platform: data.platform,
      availability: data.availability,
      detected: Array.isArray(data.detected) ? data.detected : [],
    };
  } catch {
    return { running: false, detected: [] };
  } finally {
    clearTimeout(timer);
  }
}

function encodeCanvasToEscPosBytes(canvas: HTMLCanvasElement, maxWidthPx = 384): Uint8Array<ArrayBuffer> {
  const scale = Math.min(1, maxWidthPx / canvas.width);
  const w = Math.max(8, Math.floor((canvas.width * scale) / 8) * 8);
  const h = Math.max(1, Math.round(canvas.height * scale));
  const scaled = document.createElement('canvas');
  scaled.width = w;
  scaled.height = h;
  const ctx = scaled.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(canvas, 0, 0, w, h);

  const imgData = ctx.getImageData(0, 0, w, h).data;
  const bytesPerRow = w / 8;
  const bitmap = new Uint8Array(bytesPerRow * h);
  let idx = 0;
  for (let y = 0; y < h; y++) {
    for (let xb = 0; xb < bytesPerRow; xb++) {
      let byte = 0;
      for (let bit = 0; bit < 8; bit++) {
        const px = (y * w + xb * 8 + bit) * 4;
        const lum = 0.299 * imgData[px] + 0.587 * imgData[px + 1] + 0.114 * imgData[px + 2];
        if (lum < 145) byte |= 1 << (7 - bit);
      }
      bitmap[idx++] = byte;
    }
  }

  return new EscPosBuilder().init().align('center').raster(w, h, bitmap).cut().build();
}

export function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(base64);
  const buf = new ArrayBuffer(bin.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function writeBytesToBle(bytes: Uint8Array<ArrayBuffer>, printerHint?: string | null): Promise<boolean> {
  if (bleDevices.size === 0) return false;
  const targetEntry =
    Array.from(bleDevices.values()).find(
      (e) => printerHint && (printerHint.includes(e.device.id) || (e.device.name && printerHint.includes(e.device.name)))
    ) ?? Array.from(bleDevices.values())[0];
  if (!targetEntry) return false;

  targetEntry.manualDisconnect = false;
  if (!targetEntry.device.gatt?.connected && targetEntry.device.gatt?.connect) {
    await targetEntry.device.gatt.connect();
  }
  if (!targetEntry.characteristic && targetEntry.device.gatt) {
    targetEntry.characteristic = await findWritableCharacteristic(targetEntry.device.gatt);
  }
  const ch = targetEntry.characteristic;
  if (!ch) return false;

  const chunkSize = 180;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = new Uint8Array(bytes.subarray(i, i + chunkSize));
    if (ch.properties?.writeWithoutResponse && ch.writeValueWithoutResponse) {
      await ch.writeValueWithoutResponse(slice.buffer);
    } else if (ch.writeValueWithResponse) {
      await ch.writeValueWithResponse(slice.buffer);
    } else if (ch.writeValue) {
      await ch.writeValue(slice.buffer);
    }
  }
  return true;
}

export async function writeBytesToUsb(bytes: Uint8Array<ArrayBuffer>, printerHint?: string | null): Promise<boolean> {
  if (usbDevices.size === 0) {
    const known = await (navigator as Navigator & { usb?: { getDevices?: () => Promise<WebUsbDeviceLike[]> } }).usb
      ?.getDevices?.()
      .catch(() => []);
    if (known && known.length > 0) {
      await openAndClaimUsbPrinter(known[0]).catch(() => null);
    }
  }
  if (usbDevices.size === 0) return false;

  const targetEntry =
    Array.from(usbDevices.entries()).find(
      ([id, e]) => printerHint && (printerHint.includes(id) || (e.device.productName && printerHint.includes(e.device.productName)))
    )?.[1] ?? Array.from(usbDevices.values())[0];

  if (!targetEntry || targetEntry.endpointOut === null) return false;
  if (!targetEntry.device.opened) {
    await openAndClaimUsbPrinter(targetEntry.device);
  }
  await targetEntry.device.transferOut(targetEntry.endpointOut, bytes.buffer);
  return true;
}

export async function renderPdfToEscPosPages(pdfUrl: string): Promise<Uint8Array<ArrayBuffer>[]> {
  const { previews } = await renderPdfPages(pdfUrl, 6, 1.0);
  const outputs: Uint8Array<ArrayBuffer>[] = [];
  for (const pg of previews) {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = pg.dataUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d')!.drawImage(img, 0, 0);
    outputs.push(encodeCanvasToEscPosBytes(canvas));
  }
  return outputs;
}

export async function sendEscPosTestToLiveHardware(params: {
  connectionType: string;
  printerName: string;
  systemPrinterName?: string | null;
  escPosBytes?: Uint8Array<ArrayBuffer>;
}): Promise<boolean> {
  const bytes =
    params.escPosBytes ??
    buildTestPrintEscPos({
      shopName: 'Express Print',
      printerName: params.printerName,
      connectionType: params.connectionType,
    });

  if (params.connectionType === 'bluetooth') {
    return writeBytesToBle(bytes, params.systemPrinterName || params.printerName);
  }
  if (params.connectionType === 'usb') {
    return writeBytesToUsb(bytes, params.systemPrinterName || params.printerName);
  }
  return false;
}

export async function tryPrintViaLocalAgentBridge(params: {
  pdfUrl: string;
  printerName: string;
  copies?: number;
  duplex?: boolean;
  jobNumber?: string;
}): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch('http://127.0.0.1:4199/print', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
