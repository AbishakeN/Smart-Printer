/**
 * Pure TypeScript ESC/POS command builder for 58mm / 80mm thermal and POS printers.
 * Generates ArrayBuffer-backed Uint8Array suitable for Web Bluetooth GATT, WebUSB, and raw TCP port 9100.
 */
export class EscPosBuilder {
  private chunks: number[] = [];

  private pushBytes(...bytes: number[]): this {
    for (const b of bytes) this.chunks.push(b & 0xff);
    return this;
  }

  private pushAscii(text: string): this {
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      this.chunks.push(code <= 0x7f ? code : 0x3f);
    }
    return this;
  }

  init(): this {
    return this.pushBytes(0x1b, 0x40); // ESC @
  }

  align(mode: 'left' | 'center' | 'right'): this {
    const n = mode === 'left' ? 0 : mode === 'center' ? 1 : 2;
    return this.pushBytes(0x1b, 0x61, n); // ESC a n
  }

  bold(enabled: boolean): this {
    return this.pushBytes(0x1b, 0x45, enabled ? 1 : 0); // ESC E n
  }

  doubleSize(enabled: boolean): this {
    return this.pushBytes(0x1d, 0x21, enabled ? 0x11 : 0x00); // GS ! n
  }

  text(value: string): this {
    return this.pushAscii(value);
  }

  line(value = ''): this {
    return this.pushAscii(value).pushBytes(0x0a);
  }

  hr(width = 32): this {
    return this.line('-'.repeat(Math.max(8, width)));
  }

  feed(lines = 2): this {
    return this.pushBytes(0x1b, 0x64, Math.max(0, Math.min(255, lines))); // ESC d n
  }

  /**
   * Code128 barcode (GS k 73 n ...)
   */
  barcode(code: string): this {
    const clean = code.replace(/[^\x20-\x7e]/g, '').slice(0, 24);
    if (!clean) return this;
    const payload = `{B${clean}`;
    this.pushBytes(0x1d, 0x68, 56); // Height = 56 dots
    this.pushBytes(0x1d, 0x77, 2); // Width = 2
    this.pushBytes(0x1d, 0x48, 2); // HRI below barcode
    this.pushBytes(0x1d, 0x6b, 73, payload.length);
    return this.pushAscii(payload).pushBytes(0x0a);
  }

  /**
   * Native ESC/POS 2D QR Code (GS ( k)
   */
  qrCode(data: string, moduleSize = 5): this {
    const clean = data.slice(0, 240);
    if (!clean) return this;
    const len = clean.length + 3;
    const pL = len & 0xff;
    const pH = (len >> 8) & 0xff;

    // Model 2
    this.pushBytes(0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00);
    // Module size
    this.pushBytes(0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, Math.max(2, Math.min(10, moduleSize)));
    // Error correction level M (49)
    this.pushBytes(0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31);
    // Store data
    this.pushBytes(0x1d, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30);
    this.pushAscii(clean);
    // Print stored QR
    this.pushBytes(0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30);
    return this.pushBytes(0x0a);
  }

  /**
   * Monochrome raster graphics (GS v 0)
   */
  raster(widthPx: number, heightPx: number, bitmapBytes: Uint8Array): this {
    const bytesPerRow = Math.ceil(widthPx / 8);
    this.pushBytes(
      0x1d,
      0x76,
      0x30,
      0x00,
      bytesPerRow & 0xff,
      (bytesPerRow >> 8) & 0xff,
      heightPx & 0xff,
      (heightPx >> 8) & 0xff
    );
    for (let i = 0; i < bitmapBytes.length; i++) {
      this.chunks.push(bitmapBytes[i] & 0xff);
    }
    return this.pushBytes(0x0a);
  }

  cut(): this {
    return this.feed(3).pushBytes(0x1d, 0x56, 0x42, 0x00); // GS V 66 0 (partial cut with feed)
  }

  build(): Uint8Array<ArrayBuffer> {
    const buf = new ArrayBuffer(this.chunks.length);
    const out = new Uint8Array(buf);
    out.set(this.chunks);
    return out;
  }
}

export function buildTestPrintEscPos(params: {
  shopName: string;
  printerName: string;
  connectionType: string;
  qrUrl?: string;
}): Uint8Array<ArrayBuffer> {
  const b = new EscPosBuilder()
    .init()
    .align('center')
    .doubleSize(true)
    .bold(true)
    .line(params.shopName.toUpperCase())
    .doubleSize(false)
    .bold(false)
    .line('Direct Hardware Test Print')
    .hr(32)
    .align('left')
    .bold(true)
    .text('Printer: ')
    .bold(false)
    .line(params.printerName)
    .bold(true)
    .text('Type:    ')
    .bold(false)
    .line(params.connectionType.toUpperCase())
    .bold(true)
    .text('Time:    ')
    .bold(false)
    .line(new Date().toLocaleString())
    .hr(32)
    .align('center');

  if (params.qrUrl) {
    b.line('Scan to Verify Shop').qrCode(params.qrUrl, 4);
  }
  return b.bold(true).line('STATUS: CONNECTION VERIFIED').bold(false).cut().build();
}

export function buildJobTicketEscPos(params: {
  shopName: string;
  jobNumber: string;
  customerName?: string | null;
  fileName: string;
  paperSize: string;
  copies: number;
  colourMode: string;
  trackingUrl?: string;
}): Uint8Array<ArrayBuffer> {
  const b = new EscPosBuilder()
    .init()
    .align('center')
    .doubleSize(true)
    .bold(true)
    .line(params.shopName.toUpperCase())
    .doubleSize(false)
    .line(`JOB ${params.jobNumber}`)
    .bold(false)
    .hr(32)
    .align('left')
    .bold(true)
    .text('Customer: ')
    .bold(false)
    .line(params.customerName || 'QR Guest')
    .bold(true)
    .text('Document: ')
    .bold(false)
    .line(params.fileName.slice(0, 32))
    .bold(true)
    .text('Spec:     ')
    .bold(false)
    .line(`${params.paperSize} | ${params.copies}x | ${params.colourMode.toUpperCase()}`)
    .hr(32)
    .align('center')
    .barcode(params.jobNumber);

  if (params.trackingUrl) {
    b.qrCode(params.trackingUrl, 4);
  }
  return b.cut().build();
}
