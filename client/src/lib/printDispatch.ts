import {
  tryPrintViaLiveBleGatt,
  tryPrintViaLocalAgentBridge,
} from './liveHardwarePrinters';

/**
 * Dispatches a print-ready PDF cleanly:
 * 1) Direct BLE GATT thermal print if a live paired BLE printer with GATT write channel matches,
 * 2) Local Print Agent HTTP bridge (http://127.0.0.1:4199) for direct OS Bluetooth/Wi-Fi/USB printing,
 * 3) Same-origin Blob iframe OS/Browser Print Dialog fallback (bypassing popup blockers).
 */
export async function triggerDirectPrint(
  pdfUrl: string,
  options?: {
    printerName?: string | null;
    systemPrinterName?: string | null;
    connectionType?: string;
    copies?: number;
    duplex?: boolean;
    jobNumber?: string;
  }
): Promise<void> {
  if (!pdfUrl) return;

  if (options?.connectionType === 'bluetooth') {
    const bleSent = await tryPrintViaLiveBleGatt(
      pdfUrl,
      options.systemPrinterName || options.printerName
    ).catch(() => false);
    if (bleSent) return;
  }

  const osTargetName = options?.systemPrinterName || options?.printerName;
  if (
    osTargetName &&
    osTargetName !== 'Browser Print Dialog' &&
    options?.connectionType !== 'virtual_pdf'
  ) {
    const bridgeSent = await tryPrintViaLocalAgentBridge({
      pdfUrl,
      printerName: osTargetName,
      copies: options?.copies,
      duplex: options?.duplex,
      jobNumber: options?.jobNumber,
    }).catch(() => false);
    if (bridgeSent) return;
  }

  try {
    const res = await fetch(pdfUrl);
    if (!res.ok) throw new Error('Failed to fetch printable PDF');
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '1px';
    iframe.style.height = '1px';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.src = blobUrl;

    await new Promise<void>((resolve) => {
      const cleanup = () => {
        setTimeout(() => {
          try {
            iframe.remove();
          } catch {}
          URL.revokeObjectURL(blobUrl);
        }, 60_000);
      };

      const timer = setTimeout(() => {
        resolve();
        cleanup();
      }, 4000);

      iframe.onload = () => {
        clearTimeout(timer);
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
          resolve();
          cleanup();
        } catch {
          window.open(pdfUrl, '_blank', 'noopener');
          resolve();
          cleanup();
        }
      };

      document.body.appendChild(iframe);
    });
  } catch {
    window.open(pdfUrl, '_blank', 'noopener');
  }
}
