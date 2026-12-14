import { renderPdfPages } from './pdfClient';

export const BLUETOOTH_PRINTER_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb', // Common BLE thermal printer service
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // Transparent UART / SPP-over-BLE
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // Star/ESC-POS BLE printer service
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
}

export interface LocalAgentBridgePrinter {
  name: string;
  driverName: string;
  portName: string;
  connectionType: 'usb' | 'wifi' | 'bluetooth';
  status: 'online' | 'offline';
  rawStatus: string;
  source: 'local_agent';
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
  getPrimaryServices: () => Promise<GattServiceLike[]>;
}

export interface WebBluetoothDeviceLike {
  id: string;
  name?: string;
  gatt?: GattServerLike;
  addEventListener?: (event: string, cb: () => void) => void;
}

export interface WebUsbDeviceLike {
  vendorId: number;
  productId: number;
  productName?: string;
  manufacturerName?: string;
  serialNumber?: string;
  opened: boolean;
}

const bleDevices = new Map<string, { device: WebBluetoothDeviceLike; characteristic: GattCharacteristicLike | null }>();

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
    throw new Error('Web Bluetooth is not supported on this browser. Use Chrome/Edge over HTTPS or localhost, or run Local Print Agent.');
  }

  // Must execute synchronously on click before any awaited network call
  const device = await nav.bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: BLUETOOTH_PRINTER_SERVICES,
  });

  let characteristic: GattCharacteristicLike | null = null;
  let connected = false;
  if (device.gatt?.connect) {
    try {
      await device.gatt.connect();
      connected = Boolean(device.gatt.connected);
      characteristic = await findWritableCharacteristic(device.gatt);
    } catch {
      connected = false;
    }
  }

  bleDevices.set(device.id, { device, characteristic });
  return {
    id: device.id,
    name: (device.name || `Bluetooth Device (${device.id.slice(0, 6)})`).trim(),
    connected,
    hasWritableChannel: Boolean(characteristic),
  };
}

export async function getKnownLiveBluetoothDevices(): Promise<LiveBleDevice[]> {
  const result = new Map<string, LiveBleDevice>();

  for (const [id, entry] of bleDevices.entries()) {
    result.set(id, {
      id,
      name: (entry.device.name || `Bluetooth Device (${id.slice(0, 6)})`).trim(),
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
          bleDevices.set(dev.id, { device: dev, characteristic: null });
        }
        result.set(dev.id, {
          id: dev.id,
          name: (dev.name || `Bluetooth Device (${dev.id.slice(0, 6)})`).trim(),
          connected: Boolean(dev.gatt?.connected),
          hasWritableChannel: Boolean(bleDevices.get(dev.id)?.characteristic),
        });
      }
    }
  } catch {
    // getDevices() may require chrome://flags or browser permission
  }

  return Array.from(result.values());
}

export async function requestLiveUsbPrinter(): Promise<LiveUsbDevice> {
  const nav = navigator as Navigator & {
    usb?: {
      requestDevice: (opts: { filters: Array<{ classCode?: number }> }) => Promise<WebUsbDeviceLike>;
    };
  };

  if (!nav.usb?.requestDevice) {
    throw new Error('WebUSB is not supported on this browser. Use Chrome/Edge over HTTPS or localhost, or run Local Print Agent.');
  }

  // Filter USB Printer Class (0x07) synchronously inside user click gesture
  const dev = await nav.usb.requestDevice({ filters: [{ classCode: 7 }] });
  const id = `usb-${dev.vendorId.toString(16)}-${dev.productId.toString(16)}${dev.serialNumber ? `-${dev.serialNumber}` : ''}`;
  return {
    id,
    name: (dev.productName || `USB Printer (${dev.vendorId.toString(16)}:${dev.productId.toString(16)})`).trim(),
    manufacturerName: dev.manufacturerName || 'USB Printer',
    vendorId: dev.vendorId,
    productId: dev.productId,
    connected: true,
  };
}

export async function getLiveUsbDevices(): Promise<LiveUsbDevice[]> {
  try {
    const nav = navigator as Navigator & {
      usb?: { getDevices?: () => Promise<WebUsbDeviceLike[]> };
    };
    if (!nav.usb?.getDevices) return [];
    const list = await nav.usb.getDevices();
    return list.map((dev) => ({
      id: `usb-${dev.vendorId.toString(16)}-${dev.productId.toString(16)}${dev.serialNumber ? `-${dev.serialNumber}` : ''}`,
      name: (dev.productName || `USB Printer (${dev.vendorId.toString(16)}:${dev.productId.toString(16)})`).trim(),
      manufacturerName: dev.manufacturerName || 'USB Printer',
      vendorId: dev.vendorId,
      productId: dev.productId,
      connected: true,
    }));
  } catch {
    return [];
  }
}

export interface LiveAvailabilityPayload {
  bluetoothAdapterOnline?: boolean;
  bluetoothAdapterName?: string | null;
  wifiConnected?: boolean;
  wifiSsid?: string | null;
  wifiSignal?: string | null;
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

/**
 * Converts a canvas image to ESC/POS monochrome raster command (GS v 0) for thermal BLE printers.
 */
function encodeEscPosRaster(canvas: HTMLCanvasElement, maxWidthPx = 384): Uint8Array {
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
  const header = [0x1b, 0x40, 0x1d, 0x76, 0x30, 0x00, bytesPerRow & 0xff, (bytesPerRow >> 8) & 0xff, h & 0xff, (h >> 8) & 0xff];
  const raster = new Uint8Array(new ArrayBuffer(header.length + bytesPerRow * h + 4));
  raster.set(header, 0);

  let offset = header.length;
  for (let y = 0; y < h; y++) {
    for (let xb = 0; xb < bytesPerRow; xb++) {
      let byte = 0;
      for (let bit = 0; bit < 8; bit++) {
        const px = (y * w + xb * 8 + bit) * 4;
        const lum = 0.299 * imgData[px] + 0.587 * imgData[px + 1] + 0.114 * imgData[px + 2];
        if (lum < 145) {
          byte |= 1 << (7 - bit);
        }
      }
      raster[offset++] = byte;
    }
  }
  // Feed paper & cut
  raster.set([0x1b, 0x64, 0x04, 0x0a], offset);
  return raster;
}

export async function tryPrintViaLiveBleGatt(
  pdfUrl: string,
  systemPrinterName?: string | null
): Promise<boolean> {
  if (bleDevices.size === 0) return false;
  let targetEntry = Array.from(bleDevices.values()).find((e) =>
    systemPrinterName ? systemPrinterName.includes(e.device.id) || (e.device.name && systemPrinterName.includes(e.device.name)) : true
  );
  if (!targetEntry) return false;

  if (!targetEntry.characteristic && targetEntry.device.gatt) {
    targetEntry.characteristic = await findWritableCharacteristic(targetEntry.device.gatt);
  }
  const ch = targetEntry.characteristic;
  if (!ch) return false;

  const { previews } = await renderPdfPages(pdfUrl, 4, 1.0);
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
    const bytes = encodeEscPosRaster(canvas);
    const chunkSize = 180;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const slice = new Uint8Array(bytes.subarray(i, i + chunkSize));
      const payload = slice.buffer;
      if (ch.properties?.writeWithoutResponse && ch.writeValueWithoutResponse) {
        await ch.writeValueWithoutResponse(payload);
      } else if (ch.writeValueWithResponse) {
        await ch.writeValueWithResponse(payload);
      } else if (ch.writeValue) {
        await ch.writeValue(payload);
      }
    }
  }
  return true;
}

export async function tryPrintViaLocalAgentBridge(params: {
  pdfUrl: string;
  printerName: string;
  copies?: number;
  duplex?: boolean;
  jobNumber?: string;
}): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1200);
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
