import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bluetooth,
  CheckCircle2,
  Loader2,
  Play,
  Plus,
  Power,
  Printer,
  Radio,
  RefreshCw,
  Search,
  Trash2,
  Usb,
  Wifi,
} from 'lucide-react';
import type { PaperSize, Printer as PrinterType, PrinterConnectionType } from '@smartprint/shared';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { Button } from '@/components/ui/Button';
import { Badge, Card, CardContent, CardHeader, CardTitle, Input, Select } from '@/components/ui/Primitives';
import { useActivePrinter } from '@/hooks/useActivePrinter';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { apiFetch } from '@/lib/api';
import {
  base64ToUint8Array,
  formatHardwareError,
  getBrowserBluetoothAvailability,
  getKnownLiveBluetoothDevices,
  getLiveUsbDevices,
  openAndClaimUsbPrinter,
  probeLocalPrintAgent,
  reconnectKnownBluetoothDevice,
  reportPrinterErrorToServer,
  requestLiveBluetoothPrinter,
  requestLiveUsbPrinter,
  sendEscPosTestToLiveHardware,
  subscribeHardwareConnectionState,
  tryPrintViaLocalAgentBridge,
  type LiveAvailabilityPayload,
  type WebUsbDeviceLike,
} from '@/lib/liveHardwarePrinters';

type HardwareTab = 'bluetooth' | 'wifi' | 'usb';

interface DiscoveredDeviceRow {
  key: string;
  name: string;
  type: HardwareTab;
  identifier: string;
  model: string;
  status: 'Connected' | 'Available' | 'Offline';
  sourceLabel: string;
  rawUsbDevice?: WebUsbDeviceLike;
}

interface ProbeResponse {
  osProbeSupported: boolean;
  platform: string;
  availability?: LiveAvailabilityPayload;
  detected: Array<{
    name: string;
    driverName: string;
    portName: string;
    connectionType: 'usb' | 'wifi' | 'bluetooth';
    status: 'online' | 'offline';
    rawStatus: string;
    source: 'os_spooler' | 'os_bluetooth' | 'mdns_lan' | 'subnet_scan';
    ipAddress?: string;
  }>;
}

function renderConnectionIcon(type: PrinterConnectionType | HardwareTab) {
  if (type === 'bluetooth') return <Bluetooth className="h-5 w-5" />;
  if (type === 'wifi' || type === 'wifi_direct' || type === 'network_ipp') return <Wifi className="h-5 w-5" />;
  if (type === 'usb') return <Usb className="h-5 w-5" />;
  return <Printer className="h-5 w-5" />;
}

export function PrintersPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const {
    printers: savedPrinters,
    activePrinter,
    setActivePrinter,
    disconnectActivePrinter,
    refreshPrinters,
  } = useActivePrinter();
  const shopId = user?.shopId || '';

  const [tab, setTab] = useState<HardwareTab>('bluetooth');
  const [searching, setSearching] = useState(false);
  const [connectingKey, setConnectingKey] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [discovered, setDiscovered] = useState<DiscoveredDeviceRow[]>([]);
  const [agentOnline, setAgentOnline] = useState(false);
  const [lastScannedAt, setLastScannedAt] = useState<string | null>(null);
  const [availabilityMeta, setAvailabilityMeta] = useState<{
    btAdapterOn: boolean;
    btAdapterName: string | null;
    wifiConnected: boolean;
    wifiSsid: string | null;
    wifiSignal: string | null;
  }>({
    btAdapterOn: false,
    btAdapterName: null,
    wifiConnected: typeof navigator !== 'undefined' ? navigator.onLine : true,
    wifiSsid: null,
    wifiSignal: null,
  });

  // Fallback "Add by IP" inside Wi-Fi tab
  const [ipName, setIpName] = useState('');
  const [ipAddress, setIpAddress] = useState('');
  const [ipPaperSize, setIpPaperSize] = useState<PaperSize>('A4');
  const [addingByIp, setAddingByIp] = useState(false);

  const registerAndActivatePrinter = useCallback(
    async (params: {
      name: string;
      model: string;
      connectionType: HardwareTab;
      systemName: string;
      paperSize?: PaperSize;
    }): Promise<PrinterType | null> => {
      const existing = savedPrinters.find(
        (p) =>
          p.connection_type === params.connectionType &&
          p.name.toLowerCase() === params.name.trim().toLowerCase()
      );

      if (existing) {
        const res = await apiFetch<{ printer: PrinterType }>(`/printers/${shopId}/${existing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: 'online',
            is_default: true,
            model: params.model || existing.model,
            system_printer_name: params.systemName || existing.system_printer_name,
          }),
        });
        await setActivePrinter(res.printer);
        return res.printer;
      }

      const res = await apiFetch<{ printer: PrinterType }>(`/printers/${shopId}`, {
        method: 'POST',
        body: JSON.stringify({
          name: params.name.trim(),
          model: params.model.trim() || `${params.connectionType.toUpperCase()} Printer`,
          connection_type: params.connectionType,
          system_printer_name: params.systemName.trim() || params.name.trim(),
          default_paper_size: params.paperSize || 'A4',
          is_default: true,
          status: 'online',
          capabilities: {
            paperSizes: ['A4', 'A5', 'LETTER', 'LEGAL', 'PHOTO_4X6', 'ID_CARD'],
            supportsColour: true,
            supportsDuplex: params.connectionType !== 'bluetooth',
            supportsBorderless: params.connectionType === 'wifi',
            supportedFormats: ['pdf', 'png', 'jpg'],
            maxDpi: 1200,
          },
        }),
      });
      await setActivePrinter(res.printer);
      return res.printer;
    },
    [savedPrinters, setActivePrinter, shopId]
  );

  /**
   * Scans real live devices across Web Bluetooth, WebUSB, Backend Subnet/mDNS/OS Probe, and Local Agent.
   */
  const runLiveDiscovery = useCallback(async () => {
    if (!shopId) return;
    setSearching(true);
    setScanError(null);
    try {
      const [agentRes, serverRes, bleAvail, bleList, usbList] = await Promise.all([
        probeLocalPrintAgent(),
        apiFetch<ProbeResponse>(`/printers/${shopId}/probe`, {
          method: 'POST',
          body: JSON.stringify({}),
        }).catch(() => ({ osProbeSupported: false, platform: 'web', availability: undefined, detected: [] })),
        getBrowserBluetoothAvailability(),
        getKnownLiveBluetoothDevices(),
        getLiveUsbDevices(),
      ]);

      setAgentOnline(agentRes.running);
      const osAvail = agentRes.availability || serverRes.availability;
      setAvailabilityMeta({
        btAdapterOn: Boolean(osAvail?.bluetoothAdapterOnline || bleAvail.available),
        btAdapterName: osAvail?.bluetoothAdapterName || null,
        wifiConnected: Boolean(osAvail?.wifiConnected || navigator.onLine),
        wifiSsid: osAvail?.wifiSsid || null,
        wifiSignal: osAvail?.wifiSignal || null,
      });

      const merged = new Map<string, DiscoveredDeviceRow>();
      const push = (row: DiscoveredDeviceRow) => {
        const k = `${row.type}:${row.name.toLowerCase()}:${row.identifier.toLowerCase()}`;
        if (!merged.has(k)) merged.set(k, row);
      };

      for (const b of bleList) {
        const savedConnected = Boolean(
          activePrinter &&
            activePrinter.connection_type === 'bluetooth' &&
            (activePrinter.name === b.name || (activePrinter.system_printer_name || '').includes(b.id))
        );
        push({
          key: `ble-${b.id}`,
          name: b.name,
          type: 'bluetooth',
          identifier: b.id,
          model: b.hasWritableChannel ? 'BLE ESC/POS Printer' : 'Web Bluetooth Device',
          status: b.connected || savedConnected ? 'Connected' : 'Available',
          sourceLabel: 'Web Bluetooth (GATT)',
        });
      }

      for (const u of usbList) {
        const savedConnected = Boolean(
          activePrinter &&
            activePrinter.connection_type === 'usb' &&
            (activePrinter.name === u.name || (activePrinter.system_printer_name || '').includes(u.id))
        );
        push({
          key: `usb-${u.id}`,
          name: u.name,
          type: 'usb',
          identifier: `${u.vendorId.toString(16).padStart(4, '0')}:${u.productId.toString(16).padStart(4, '0')}`,
          model: u.manufacturerName,
          status: u.connected && u.claimed ? 'Connected' : savedConnected ? 'Connected' : 'Available',
          sourceLabel: 'WebUSB Port',
        });
      }

      for (const d of [...agentRes.detected, ...serverRes.detected]) {
        const savedConnected = Boolean(
          activePrinter &&
            activePrinter.connection_type === d.connectionType &&
            activePrinter.name.toLowerCase() === d.name.toLowerCase()
        );
        push({
          key: `srv-${d.connectionType}-${d.name}-${d.portName}`,
          name: d.name,
          type: d.connectionType,
          identifier: d.ipAddress || d.portName || d.name,
          model: d.driverName,
          status: savedConnected ? 'Connected' : d.status === 'online' ? 'Available' : 'Offline',
          sourceLabel:
            d.source === 'subnet_scan'
              ? 'LAN Port 9100/631'
              : d.source === 'mdns_lan'
              ? 'mDNS / Bonjour'
              : d.source === 'os_bluetooth'
              ? 'OS Bluetooth'
              : d.source === 'local_agent'
              ? 'Local Print Agent'
              : 'OS Printer Queue',
        });
      }

      setDiscovered(Array.from(merged.values()));
      setLastScannedAt(new Date().toLocaleTimeString());
    } finally {
      setSearching(false);
    }
  }, [activePrinter, shopId]);

  useEffect(() => {
    void runLiveDiscovery();
    const unsubscribe = subscribeHardwareConnectionState(() => {
      void runLiveDiscovery();
    });
    return () => unsubscribe();
  }, [runLiveDiscovery]);

  /**
   * "Search Devices" button action for active tab:
   * - Bluetooth tab -> triggers Web Bluetooth picker synchronously on click + refreshes list
   * - USB tab -> triggers WebUSB picker (opens + claims interface) synchronously on click + refreshes list
   * - Wi-Fi tab -> runs backend subnet (9100/631) + mDNS/Bonjour + OS Wi-Fi discovery
   */
  const handleSearchDevices = async (targetTab: HardwareTab) => {
    setScanError(null);
    if (targetTab === 'bluetooth') {
      setSearching(true);
      try {
        const ble = await requestLiveBluetoothPrinter();
        await registerAndActivatePrinter({
          name: ble.name,
          model: ble.hasWritableChannel ? 'BLE ESC/POS Printer' : 'Bluetooth Hardware Printer',
          connectionType: 'bluetooth',
          systemName: `${ble.name} [${ble.id}]`,
        });
        toast({ title: `Connected Bluetooth: ${ble.name}`, tone: 'success' });
        await runLiveDiscovery();
      } catch (err) {
        const friendly = formatHardwareError(err, 'Bluetooth');
        setScanError(friendly);
        toast({ title: 'Bluetooth scan', description: friendly, tone: 'warning' });
        await reportPrinterErrorToServer({
          shopId,
          context: 'bluetooth-search',
          message: friendly,
          connectionType: 'bluetooth',
        });
        await runLiveDiscovery();
      } finally {
        setSearching(false);
      }
      return;
    }

    if (targetTab === 'usb') {
      setSearching(true);
      try {
        const usb = await requestLiveUsbPrinter();
        const vidPid = `${usb.vendorId.toString(16).padStart(4, '0')}:${usb.productId.toString(16).padStart(4, '0')}`;
        await registerAndActivatePrinter({
          name: usb.name,
          model: `${usb.manufacturerName} (${vidPid})`,
          connectionType: 'usb',
          systemName: usb.id,
        });
        toast({
          title: `Connected USB Printer: ${usb.name}`,
          description: usb.claimed ? `Interface claimed (${vidPid})` : `Opened (${vidPid})`,
          tone: 'success',
        });
        await runLiveDiscovery();
      } catch (err) {
        const friendly = formatHardwareError(err, 'USB');
        setScanError(friendly);
        toast({ title: 'USB scan', description: friendly, tone: 'warning' });
        await reportPrinterErrorToServer({
          shopId,
          context: 'usb-search',
          message: friendly,
          connectionType: 'usb',
        });
        await runLiveDiscovery();
      } finally {
        setSearching(false);
      }
      return;
    }

    await runLiveDiscovery();
  };

  const handleConnectDiscoveredRow = async (row: DiscoveredDeviceRow) => {
    setConnectingKey(row.key);
    setScanError(null);
    try {
      if (row.type === 'bluetooth' && row.sourceLabel.includes('Web Bluetooth')) {
        await reconnectKnownBluetoothDevice(row.identifier);
      } else if (row.type === 'usb' && row.rawUsbDevice) {
        await openAndClaimUsbPrinter(row.rawUsbDevice);
      }
      await registerAndActivatePrinter({
        name: row.name,
        model: row.model,
        connectionType: row.type,
        systemName: row.identifier,
      });
      toast({ title: `Connected: ${row.name}`, tone: 'success' });
      await runLiveDiscovery();
    } catch (err) {
      const friendly = formatHardwareError(err, row.type.toUpperCase());
      setScanError(friendly);
      toast({ title: 'Connection failed', description: friendly, tone: 'error' });
      await reportPrinterErrorToServer({
        shopId,
        context: 'connect-device',
        message: friendly,
        connectionType: row.type,
        printerName: row.name,
      });
    } finally {
      setConnectingKey(null);
    }
  };

  const handleAddByIp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanIp = ipAddress.trim();
    const cleanName = ipName.trim() || `Network Printer (${cleanIp})`;
    if (!/^(\d{1,3}\.){3}\d{1,3}(:\d{2,5})?$/.test(cleanIp)) {
      toast({ title: 'Enter a valid IPv4 address (e.g. 192.168.1.50 or 192.168.1.50:9100)', tone: 'warning' });
      return;
    }
    const [host, explicitPort] = cleanIp.split(':');
    setAddingByIp(true);
    setScanError(null);
    try {
      const check = await apiFetch<{ reachable: boolean; openPorts: number[] }>(
        `/printers/${shopId}/verify-wifi-ip`,
        {
          method: 'POST',
          body: JSON.stringify({ ip: host }),
        }
      ).catch(() => ({ reachable: false, openPorts: [] }));

      const chosenPort = explicitPort ? Number(explicitPort) : check.openPorts[0] || 9100;
      if (!check.reachable && agentOnline) {
        toast({
          title: `Printer offline or unreachable at ${host}`,
          description: 'Checked ports 9100, 631, and 515 with no response.',
          tone: 'warning',
        });
      }

      await registerAndActivatePrinter({
        name: cleanName,
        model: `TCP Network (${host}:${chosenPort})`,
        connectionType: 'wifi',
        systemName: `${host}:${chosenPort}`,
        paperSize: ipPaperSize,
      });
      toast({
        title: `Connected Wi-Fi Printer: ${cleanName}`,
        description: check.openPorts.length > 0 ? `Verified on port ${check.openPorts.join(', ')}` : `${host}:${chosenPort}`,
        tone: 'success',
      });
      setIpName('');
      setIpAddress('');
      await runLiveDiscovery();
    } catch (err) {
      const msg = (err as Error).message;
      toast({ title: 'Failed to add printer by IP', description: msg, tone: 'error' });
      await reportPrinterErrorToServer({
        shopId,
        context: 'add-by-ip',
        message: msg,
        connectionType: 'wifi',
        printerName: cleanName,
      });
    } finally {
      setAddingByIp(false);
    }
  };

  const handleTestPrint = async (printer: PrinterType) => {
    setTestingId(printer.id);
    try {
      const res = await apiFetch<{
        ok: boolean;
        deliveredByServer: boolean;
        escPosBase64: string;
        message: string;
      }>(`/printers/${shopId}/${printer.id}/test-print`, { method: 'POST' });

      if (res.deliveredByServer) {
        toast({ title: 'Test Print Sent', description: res.message, tone: 'success' });
        return;
      }

      const escPosBytes = base64ToUint8Array(res.escPosBase64);
      const sentLive = await sendEscPosTestToLiveHardware({
        connectionType: printer.connection_type,
        printerName: printer.name,
        systemPrinterName: printer.system_printer_name,
        escPosBytes,
      });
      if (sentLive) {
        toast({
          title: 'Test Print Sent Directly!',
          description: `ESC/POS receipt printed on ${printer.name}.`,
          tone: 'success',
        });
        return;
      }

      if (printer.system_printer_name) {
        const agentSent = await tryPrintViaLocalAgentBridge({
          pdfUrl: '',
          printerName: printer.system_printer_name,
          jobNumber: 'TEST',
        });
        if (agentSent) {
          toast({ title: `Test Print queued via Local Agent on ${printer.name}`, tone: 'success' });
          return;
        }
      }

      toast({
        title: 'Hardware channel not active in this browser session',
        description: `Reconnect "${printer.name}" using Search Devices on its tab so direct ESC/POS printing can stream to it.`,
        tone: 'warning',
      });
    } catch (err) {
      const friendly = formatHardwareError(err, printer.name);
      toast({ title: 'Test Print failed', description: friendly, tone: 'error' });
      await reportPrinterErrorToServer({
        shopId,
        context: 'test-print',
        message: friendly,
        connectionType: printer.connection_type,
        printerName: printer.name,
      });
    } finally {
      setTestingId(null);
    }
  };

  const tabDevices = discovered.filter((d) => d.type === tab);
  const hardwarePrinters = savedPrinters.filter((p) => p.connection_type !== 'virtual_pdf');

  return (
    <AdminLayout pageTitle="Printers">
      <div className="grid grid-cols-12 gap-6">
        {/* Page Header */}
        <div className="col-span-12 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Direct Printer Connection</h1>
            <p className="text-sm text-[var(--color-text-secondary)]">
              Discover real Bluetooth, Wi-Fi (port 9100/631 &amp; mDNS), and USB printers and print directly without browser popups.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={agentOnline ? 'success' : 'neutral'}>
              {agentOnline ? 'Local Agent Bridge Online (127.0.0.1:4199)' : 'Browser Hardware Mode'}
            </Badge>
            <Button variant="outline" size="sm" disabled={searching} onClick={() => void runLiveDiscovery()}>
              <RefreshCw className={`h-4 w-4 ${searching ? 'animate-spin' : ''}`} />
              Rescan / Refresh
            </Button>
          </div>
        </div>

        {/* Global Active Printer Banner */}
        <Card
          className={`col-span-12 ${
            activePrinter
              ? 'border-2 border-emerald-500/60 bg-emerald-50/40 dark:bg-emerald-950/15'
              : 'border border-amber-500/40 bg-amber-50/40 dark:bg-amber-950/15'
          }`}
        >
          <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
            <div className="flex items-center gap-3">
              <div
                className={`flex h-11 w-11 items-center justify-center rounded-[12px] ${
                  activePrinter
                    ? 'bg-emerald-500/15 text-emerald-600'
                    : 'bg-amber-500/15 text-amber-600'
                }`}
              >
                {activePrinter ? renderConnectionIcon(activePrinter.connection_type) : <Printer className="h-5 w-5" />}
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-secondary)]">
                  Active Printer
                </p>
                {activePrinter ? (
                  <p className="text-sm font-semibold">
                    {activePrinter.name}{' '}
                    <span className="font-normal text-[var(--color-text-secondary)]">
                      ({activePrinter.connection_type.toUpperCase()} · {activePrinter.system_printer_name || activePrinter.model})
                    </span>
                  </p>
                ) : (
                  <p className="text-sm font-semibold text-amber-700 dark:text-amber-300">
                    No printer connected — search and connect a device below before printing
                  </p>
                )}
              </div>
            </div>

            {activePrinter && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={testingId === activePrinter.id}
                  onClick={() => void handleTestPrint(activePrinter)}
                >
                  {testingId === activePrinter.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  Test Print
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="text-[var(--color-error-text)] hover:bg-[var(--color-error-soft)]"
                  onClick={async () => {
                    await disconnectActivePrinter();
                    toast({ title: 'Printer disconnected', tone: 'info' });
                  }}
                >
                  <Power className="h-3.5 w-3.5" /> Disconnect
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Tabbed Real Device Discovery (Bluetooth | Wi-Fi | USB) */}
        <Card className="col-span-12">
          <CardHeader className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-border)] pb-3 sm:flex-row">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  {
                    id: 'bluetooth' as const,
                    label: 'Bluetooth',
                    icon: Bluetooth,
                    avail: availabilityMeta.btAdapterOn ? 'On' : 'Check',
                  },
                  {
                    id: 'wifi' as const,
                    label: 'Wi-Fi / Network',
                    icon: Wifi,
                    avail: availabilityMeta.wifiConnected
                      ? availabilityMeta.wifiSsid || 'Connected'
                      : 'Offline',
                  },
                  {
                    id: 'usb' as const,
                    label: 'USB',
                    icon: Usb,
                    avail: 'Port',
                  },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                const active = tab === t.id;
                const count = discovered.filter((d) => d.type === t.id).length;
                return (
                  <Button
                    key={t.id}
                    type="button"
                    size="sm"
                    variant={active ? 'primary' : 'ghost'}
                    onClick={() => {
                      setTab(t.id);
                      setScanError(null);
                    }}
                  >
                    <Icon className="h-4 w-4" />
                    {t.label}
                    <span className="ml-1 rounded-full bg-black/10 px-1.5 py-0.5 text-[10px] font-bold">
                      {count}
                    </span>
                  </Button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                disabled={searching}
                onClick={() => void handleSearchDevices(tab)}
              >
                {searching ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Search className="h-4 w-4" />
                )}
                {searching ? 'Scanning Devices...' : 'Search Devices'}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={searching}
                onClick={() => void runLiveDiscovery()}
              >
                <RefreshCw className={`h-4 w-4 ${searching ? 'animate-spin' : ''}`} />
                Refresh
              </Button>
            </div>
          </CardHeader>

          <CardContent className="space-y-4 pt-4">
            {/* Live Interface Status Line */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs">
              <div className="flex items-center gap-2">
                <Radio className="h-3.5 w-3.5 text-[var(--color-primary)]" />
                {tab === 'bluetooth' && (
                  <span>
                    {availabilityMeta.btAdapterOn
                      ? `Bluetooth Adapter Online${availabilityMeta.btAdapterName ? ` (${availabilityMeta.btAdapterName})` : ''} — click Search Devices to pick a live Bluetooth printer via Web Bluetooth.`
                      : 'Use Chrome or Edge on localhost/HTTPS with Bluetooth turned ON to search nearby BLE printers.'}
                  </span>
                )}
                {tab === 'wifi' && (
                  <span>
                    {availabilityMeta.wifiConnected
                      ? `Wi-Fi Connected${availabilityMeta.wifiSsid ? ` · ${availabilityMeta.wifiSsid}` : ''}${
                          availabilityMeta.wifiSignal ? ` (${availabilityMeta.wifiSignal})` : ''
                        } — scans local subnet (port 9100 RAW, 631 IPP) & mDNS/Bonjour.`
                      : 'Wi-Fi disconnected. Connect to your shop Wi-Fi router first.'}
                  </span>
                )}
                {tab === 'usb' && (
                  <span>
                    Plug in your USB printer cable and click <strong>Search Devices</strong> to open WebUSB and claim the printer interface.
                  </span>
                )}
              </div>
              {lastScannedAt && (
                <span className="text-[11px] text-[var(--color-text-secondary)]">
                  Scanned: {lastScannedAt}
                </span>
              )}
            </div>

            {scanError && (
              <div className="flex items-start gap-2 rounded-[10px] bg-[var(--color-warning-soft)] px-3 py-2.5 text-xs text-[var(--color-warning-text)]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{scanError}</span>
              </div>
            )}

            {/* Add by IP Fallback (Wi-Fi Tab) */}
            {tab === 'wifi' && (
              <form
                onSubmit={handleAddByIp}
                className="grid gap-3 rounded-[12px] border border-[var(--color-border)] bg-[var(--color-bg)] p-3.5 sm:grid-cols-4 sm:items-end"
              >
                <div>
                  <label className="mb-1 block text-xs font-semibold">Printer Name (Optional)</label>
                  <Input
                    placeholder="e.g. Counter 80mm Wi-Fi"
                    value={ipName}
                    onChange={(e) => setIpName(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">Add by IP (Port 9100 / 631) *</label>
                  <Input
                    required
                    placeholder="e.g. 192.168.1.50"
                    value={ipAddress}
                    onChange={(e) => setIpAddress(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">Paper Size</label>
                  <Select value={ipPaperSize} onChange={(e) => setIpPaperSize(e.target.value as PaperSize)}>
                    <option value="A4">A4</option>
                    <option value="A5">A5</option>
                    <option value="LETTER">Letter</option>
                    <option value="PHOTO_4X6">4×6 Photo</option>
                    <option value="ID_CARD">ID Card</option>
                  </Select>
                </div>
                <Button type="submit" disabled={addingByIp}>
                  <Plus className="h-4 w-4" />
                  {addingByIp ? 'Connecting...' : 'Add by IP'}
                </Button>
              </form>
            )}

            {/* Discovered Device List */}
            {searching && tabDevices.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-8 text-xs text-[var(--color-text-secondary)]">
                <Loader2 className="h-6 w-6 animate-spin text-[var(--color-primary)]" />
                <span>Scanning for real {tab.toUpperCase()} printers...</span>
              </div>
            ) : tabDevices.length === 0 ? (
              <div className="rounded-[12px] border border-dashed border-[var(--color-border)] bg-[var(--color-bg)] p-6 text-center text-xs text-[var(--color-text-secondary)]">
                <p className="font-semibold text-[var(--color-text-primary)]">
                  No real {tab.toUpperCase()} printers found right now.
                </p>
                <p className="mt-1">
                  {tab === 'bluetooth'
                    ? 'Make sure your Bluetooth printer is powered on in pairing mode, then click Search Devices above (requires Chrome/Edge over HTTPS or localhost).'
                    : tab === 'wifi'
                    ? 'Ensure your Wi-Fi printer is powered on the same subnet (port 9100/631 or mDNS) or connect it directly using Add by IP above.'
                    : 'Connect your USB printer via cable, power it on, and click Search Devices above to claim its WebUSB interface.'}
                </p>
              </div>
            ) : (
              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                {tabDevices.map((d) => (
                  <div
                    key={d.key}
                    className="flex flex-col justify-between gap-3 rounded-[12px] border border-[var(--color-border)] bg-[var(--color-bg)] p-4"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-[var(--color-primary)]">{renderConnectionIcon(d.type)}</span>
                          <p className="text-sm font-semibold">{d.name}</p>
                        </div>
                        <Badge
                          tone={
                            d.status === 'Connected'
                              ? 'success'
                              : d.status === 'Available'
                              ? 'info'
                              : 'warning'
                          }
                        >
                          {d.status}
                        </Badge>
                      </div>
                      <p className="text-xs text-[var(--color-text-secondary)]">
                        {d.type.toUpperCase()} · {d.model}
                      </p>
                      <p className="truncate font-mono text-[11px] text-[var(--color-text-secondary)]">
                        ID/IP: {d.identifier} ({d.sourceLabel})
                      </p>
                    </div>

                    <div className="flex gap-2">
                      {d.status === 'Connected' && activePrinter?.name === d.name ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="w-full text-[var(--color-error-text)]"
                          onClick={() => void disconnectActivePrinter(activePrinter)}
                        >
                          <Power className="h-3.5 w-3.5" /> Disconnect
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          className="w-full"
                          disabled={connectingKey === d.key}
                          onClick={() => void handleConnectDiscoveredRow(d)}
                        >
                          {connectingKey === d.key ? 'Connecting...' : 'Connect'}
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <p className="text-[11px] text-[var(--color-text-secondary)]">
              Browser note: Web Bluetooth and WebUSB require <strong>HTTPS</strong> (or <strong>localhost</strong>) in{' '}
              <strong>Chrome or Edge</strong>. Network port 9100/631 subnet scanning runs on the shop backend or{' '}
              <code className="rounded bg-slate-200/60 px-1">print-agent</code> when the web app is hosted remotely.
            </p>
          </CardContent>
        </Card>

        {/* Saved Hardware Printers */}
        <div className="col-span-12 space-y-3">
          <h2 className="text-base font-semibold">Saved Shop Printers ({hardwarePrinters.length})</h2>
          {hardwarePrinters.length === 0 ? (
            <Card>
              <CardContent className="p-6 text-center text-xs text-[var(--color-text-secondary)]">
                No printers saved yet. Use Search Devices or Add by IP above to connect a printer.
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {hardwarePrinters.map((p) => {
                const isActive = activePrinter?.id === p.id;
                return (
                  <Card key={p.id} className={isActive ? 'border-2 border-[var(--color-primary)]' : ''}>
                    <CardContent className="space-y-4 p-5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <div className="flex h-11 w-11 items-center justify-center rounded-[12px] bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
                            {renderConnectionIcon(p.connection_type)}
                          </div>
                          <div>
                            <p className="text-base font-semibold">{p.name}</p>
                            <p className="text-xs text-[var(--color-text-secondary)]">
                              {p.connection_type.toUpperCase()} · {p.model}
                            </p>
                            {p.system_printer_name && (
                              <p className="font-mono text-[11px] text-[var(--color-text-secondary)]">
                                {p.system_printer_name}
                              </p>
                            )}
                          </div>
                        </div>
                        <Badge tone={isActive ? 'success' : p.status === 'online' ? 'info' : 'neutral'}>
                          {isActive ? 'Connected (Active)' : p.status === 'online' ? 'Available' : 'Disconnected'}
                        </Badge>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {isActive ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-[var(--color-error-text)] hover:bg-[var(--color-error-soft)]"
                            onClick={async () => {
                              await disconnectActivePrinter(p);
                              toast({ title: `Disconnected ${p.name}`, tone: 'info' });
                            }}
                          >
                            <Power className="h-3.5 w-3.5" /> Disconnect
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={async () => {
                              await setActivePrinter(p);
                              toast({ title: `${p.name} set as Active Printer`, tone: 'success' });
                            }}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Connect
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={testingId === p.id}
                          onClick={() => void handleTestPrint(p)}
                        >
                          {testingId === p.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Play className="h-3.5 w-3.5" />
                          )}
                          Test Print
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-[var(--color-error-text)] hover:bg-[var(--color-error-soft)]"
                          onClick={async () => {
                            await apiFetch(`/printers/${shopId}/${p.id}`, { method: 'DELETE' });
                            toast({ title: `Removed ${p.name}`, tone: 'info' });
                            await refreshPrinters();
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </AdminLayout>
  );
}
