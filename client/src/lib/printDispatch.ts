import {
  base64ToUint8Array,
  formatHardwareError,
  renderPdfToEscPosPages,
  reportPrinterErrorToServer,
  tryPrintViaLocalAgentBridge,
  writeBytesToBle,
  writeBytesToUsb,
} from './liveHardwarePrinters';

export interface DirectPrintRequest {
  pdfUrl?: string | null;
  shopId?: string;
  printerName?: string | null;
  systemPrinterName?: string | null;
  connectionType?: string;
  copies?: number;
  duplex?: boolean;
  jobNumber?: string;
  deliveredByServer?: boolean;
  escPosTicketBase64?: string | null;
}

/**
 * Dispatches print data directly to the connected hardware printer WITHOUT opening
 * the browser print dialog. Throws an explicit hardware error if no live hardware channel
 * can accept the job, and logs all failures to console and backend log file.
 */
export async function triggerDirectPrint(
  pdfUrl: string,
  options?: DirectPrintRequest
): Promise<{ channel: string }> {
  const connType = options?.connectionType || '';
  const printerName = options?.printerName || 'Connected Printer';
  const systemName = options?.systemPrinterName || printerName;

  if (options?.deliveredByServer) {
    return { channel: 'network_tcp' };
  }

  try {
    if (connType === 'bluetooth') {
      // 1. Try direct Web Bluetooth BLE GATT ESC/POS thermal stream (ticket + raster pages)
      if (pdfUrl) {
        const pageChunks = await renderPdfToEscPosPages(pdfUrl).catch(() => []);
        if (pageChunks.length > 0) {
          let bleOk = false;
          for (const chunk of pageChunks) {
            bleOk = await writeBytesToBle(chunk, systemName);
            if (!bleOk) break;
          }
          if (bleOk) {
            if (options?.escPosTicketBase64) {
              await writeBytesToBle(base64ToUint8Array(options.escPosTicketBase64), systemName).catch(() => false);
            }
            return { channel: 'web_bluetooth_gatt' };
          }
        }
      }
      if (options?.escPosTicketBase64) {
        const bleTicketOk = await writeBytesToBle(base64ToUint8Array(options.escPosTicketBase64), systemName);
        if (bleTicketOk) return { channel: 'web_bluetooth_gatt' };
      }

      // 2. Fallback to Local Print Agent OS spooler for Classic OS-paired Bluetooth printers
      if (pdfUrl && systemName) {
        const agentOk = await tryPrintViaLocalAgentBridge({
          pdfUrl,
          printerName: systemName,
          copies: options?.copies,
          duplex: options?.duplex,
          jobNumber: options?.jobNumber,
        });
        if (agentOk) return { channel: 'local_agent_bluetooth' };
      }

      throw new Error(
        `Bluetooth printer "${printerName}" is not currently paired in this browser tab and Local Print Agent is offline.`
      );
    }

    if (connType === 'usb') {
      // 1. Try direct WebUSB claimed interface transferOut
      if (pdfUrl) {
        const pageChunks = await renderPdfToEscPosPages(pdfUrl).catch(() => []);
        if (pageChunks.length > 0) {
          let usbOk = false;
          for (const chunk of pageChunks) {
            usbOk = await writeBytesToUsb(chunk, systemName);
            if (!usbOk) break;
          }
          if (usbOk) return { channel: 'web_usb' };
        }
      }
      if (options?.escPosTicketBase64) {
        const usbTicketOk = await writeBytesToUsb(base64ToUint8Array(options.escPosTicketBase64), systemName);
        if (usbTicketOk) return { channel: 'web_usb' };
      }

      // 2. Fallback to Local Print Agent OS USB spooler
      if (pdfUrl && systemName) {
        const agentOk = await tryPrintViaLocalAgentBridge({
          pdfUrl,
          printerName: systemName,
          copies: options?.copies,
          duplex: options?.duplex,
          jobNumber: options?.jobNumber,
        });
        if (agentOk) return { channel: 'local_agent_usb' };
      }

      throw new Error(
        `USB printer "${printerName}" is disconnected or unclaimed. Reconnect USB in Printers or start Local Print Agent.`
      );
    }

    if (connType === 'wifi' || connType === 'network_ipp' || connType === 'wifi_direct') {
      if (pdfUrl && systemName) {
        const agentOk = await tryPrintViaLocalAgentBridge({
          pdfUrl,
          printerName: systemName,
          copies: options?.copies,
          duplex: options?.duplex,
          jobNumber: options?.jobNumber,
        });
        if (agentOk) return { channel: 'local_agent_wifi' };
      }
      throw new Error(
        `Network printer "${printerName}" could not be reached directly on TCP 9100/631 or Local Print Agent.`
      );
    }

    if (connType === 'local_agent') {
      if (pdfUrl && systemName) {
        const agentOk = await tryPrintViaLocalAgentBridge({
          pdfUrl,
          printerName: systemName,
          copies: options?.copies,
          duplex: options?.duplex,
          jobNumber: options?.jobNumber,
        });
        if (agentOk) return { channel: 'local_agent_bridge' };
      }
      return { channel: 'queued_for_agent' };
    }

    throw new Error('No physical printer connected. Connect a Bluetooth, Wi-Fi, or USB printer first.');
  } catch (err) {
    const cleanMsg = formatHardwareError(err, connType ? connType.toUpperCase() : 'Printer');
    await reportPrinterErrorToServer({
      shopId: options?.shopId,
      context: 'direct-print',
      message: cleanMsg,
      connectionType: connType,
      printerName,
    });
    throw new Error(cleanMsg);
  }
}
