import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bluetooth,
  CheckCircle2,
  Monitor,
  Play,
  Plus,
  Printer,
  Radio,
  RefreshCw,
  Trash2,
  Usb,
  Wifi,
} from 'lucide-react';
import type { PaperSize, Printer as PrinterType, PrinterConnectionType } from '@smartprint/shared';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { Button } from '@/components/ui/Button';
import { Badge, Card, CardContent, CardHeader, CardTitle, Input, Select } from '@/components/ui/Primitives';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { apiFetch } from '@/lib/api';
import {
  getKnownLiveBluetoothDevices,
  getLiveUsbDevices,
  probeLocalPrintAgent,
  requestLiveBluetoothPrinter,
  requestLiveUsbPrinter,
} from '@/lib/liveHardwarePrinters';

interface LiveDiscoveredDevice {
  key: string;
  name: string;
  driverName: string;
  portName: string;
  connectionType: 'usb' | 'wifi' | 'bluetooth';
  status: 'online' | 'offline';
  rawStatus: string;
  source: 'os_spooler' | 'os_bluetooth' | 'mdns_lan' | 'local_agent' | 'web_bluetooth' | 'web_usb';
}

interface ProbeResponse {
  osProbeSupported: boolean;
  platform: string;
  detected: Array<{
    name: string;
    driverName: string;
    portName: string;
    connectionType: 'usb' | 'wifi' | 'bluetooth';
    status: 'online' | 'offline';
    rawStatus: string;
    source: 'os_spooler' | 'os_bluetooth' | 'mdns_lan';
  }>;
}

function renderConnectionIcon(type: PrinterConnectionType) {
  if (type === 'bluetooth') return <Bluetooth className="h-5 w-5" />;
  if (type === 'wifi' || type === 'wifi_direct' || type === 'network_ipp') return <Wifi className="h-5 w-5" />;
  if (type === 'usb') return <Usb className="h-5 w-5" />;
  if (type === 'virtual_pdf') return <Monitor className="h-5 w-5" />;
  return <Printer className="h-5 w-5" />;
}

function formatConnectionLabel(type: PrinterConnectionType): string {
  if (type === 'bluetooth') return 'Bluetooth Printer';
  if (type === 'wifi' || type === 'wifi_direct' || type === 'network_ipp') return 'Wi-Fi / Network Printer';
  if (type === 'usb') return 'USB Printer';
  if (type === 'virtual_pdf') return 'Browser / OS Print Dialog';
  return 'Local Agent Printer';
}

function formatSourceLabel(source: LiveDiscoveredDevice['source']): string {
  switch (source) {
    case 'web_bluetooth':
      return 'Live Browser Bluetooth';
    case 'web_usb':
      return 'Live USB Port';
    case 'local_agent':
      return 'Live Counter Print Agent';
    case 'os_bluetooth':
      return 'OS Paired Bluetooth';
    case 'mdns_lan':
      return 'Live LAN Wi-Fi (mDNS)';
    default:
      return 'OS Installed Printer';
  }
}

export function PrintersPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const shopId = user?.shopId || '';

  const [scanning, setScanning] = useState(false);
  const [pairingMode, setPairingMode] = useState<'bluetooth' | 'wifi' | 'usb' | null>(null);
  const [agentOnline, setAgentOnline] = useState(false);
  const [osProbeSupported, setOsProbeSupported] = useState(false);
  const [liveDevices, setLiveDevices] = useState<LiveDiscoveredDevice[]>([]);
  const [lastScannedAt, setLastScannedAt] = useState<string | null>(null);
  const [scanNote, setScanNote] = useState<string | null>(null);

  // Optional static LAN IP printer connection drawer (only when user explicitly opens it)
  const [showNetworkIpForm, setShowNetworkIpForm] = useState(false);
  const [ipName, setIpName] = useState('');
  const [ipAddress, setIpAddress] = useState('');
  const [ipPaperSize, setIpPaperSize] = useState<PaperSize>('A4');
  const [savingIp, setSavingIp] = useState(false);

  const { data, refetch } = useQuery({
    queryKey: ['printers', shopId],
    queryFn: () => apiFetch<{ printers: PrinterType[] }>(`/printers/${shopId}`),
    enabled: Boolean(shopId),
  });

  const savedPrinters = data?.printers ?? [];

  const scanLivePrinters = useCallback(async () => {
    if (!shopId) return;
    setScanning(true);
    try {
      const [agentRes, serverRes, bleList, usbList] = await Promise.all([
        probeLocalPrintAgent(),
        apiFetch<ProbeResponse>(`/printers/${shopId}/probe`, {
          method: 'POST',
          body: JSON.stringify({}),
        }).catch(() => ({ osProbeSupported: false, platform: 'web', detected: [] })),
        getKnownLiveBluetoothDevices(),
        getLiveUsbDevices(),
      ]);

      setAgentOnline(agentRes.running);
      setOsProbeSupported(Boolean(serverRes.osProbeSupported || agentRes.running));

      const map = new Map<string, LiveDiscoveredDevice>();
      const push = (d: LiveDiscoveredDevice) => {
        const k = `${d.connectionType}:${d.name.toLowerCase()}`;
        if (!map.has(k)) {
          map.set(k, d);
        }
      };

      for (const d of agentRes.detected) {
        push({ key: `agent-${d.connectionType}-${d.name}`, ...d });
      }
      for (const d of serverRes.detected) {
        push({ key: `srv-${d.connectionType}-${d.name}`, ...d });
      }
      for (const b of bleList) {
        push({
          key: `ble-${b.id}`,
          name: b.name,
          driverName: b.hasWritableChannel ? 'BLE Printer (Direct Print Ready)' : 'Bluetooth Device',
          portName: b.id,
          connectionType: 'bluetooth',
          status: b.connected ? 'online' : 'offline',
          rawStatus: b.connected ? 'GATT Connected' : 'Paired (Reconnect on print)',
          source: 'web_bluetooth',
        });
      }
      for (const u of usbList) {
        push({
          key: `usb-${u.id}`,
          name: u.name,
          driverName: u.manufacturerName,
          portName: u.id,
          connectionType: 'usb',
          status: u.connected ? 'online' : 'offline',
          rawStatus: 'Plugged via USB',
          source: 'web_usb',
        });
      }

      setLiveDevices(Array.from(map.values()));
      setLastScannedAt(new Date().toLocaleTimeString());
    } finally {
      setScanning(false);
    }
  }, [shopId]);

  useEffect(() => {
    void scanLivePrinters();
    const timer = window.setInterval(() => {
      void scanLivePrinters();
    }, 10000);

    const navUsb = (
      navigator as Navigator & {
        usb?: {
          addEventListener?: (evt: string, cb: () => void) => void;
          removeEventListener?: (evt: string, cb: () => void) => void;
        };
      }
    ).usb;
    const onUsbChange = () => {
      void scanLivePrinters();
    };
    navUsb?.addEventListener?.('connect', onUsbChange);
    navUsb?.addEventListener?.('disconnect', onUsbChange);

    return () => {
      window.clearInterval(timer);
      navUsb?.removeEventListener?.('connect', onUsbChange);
      navUsb?.removeEventListener?.('disconnect', onUsbChange);
    };
  }, [scanLivePrinters]);

  const registerRealPrinter = useCallback(
    async (params: {
      name: string;
      model: string;
      connectionType: 'bluetooth' | 'wifi' | 'usb' | 'virtual_pdf';
      systemName: string;
      paperSize?: PaperSize;
      makeDefault?: boolean;
    }) => {
      const existing = savedPrinters.find(
        (p) =>
          p.connection_type === params.connectionType &&
          p.name.toLowerCase() === params.name.trim().toLowerCase() &&
          (!params.systemName ||
            !p.system_printer_name ||
            p.system_printer_name.toLowerCase() === params.systemName.trim().toLowerCase())
      );

      if (existing) {
        await apiFetch(`/printers/${shopId}/${existing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: 'online',
            is_default: params.makeDefault ?? true,
            system_printer_name: params.systemName || existing.system_printer_name,
          }),
        });
      } else {
        await apiFetch(`/printers/${shopId}`, {
          method: 'POST',
          body: JSON.stringify({
            name: params.name.trim(),
            model: params.model.trim() || 'Live Hardware Printer',
            connection_type: params.connectionType,
            system_printer_name: params.systemName.trim() || params.name.trim(),
            default_paper_size: params.paperSize || 'A4',
            is_default: params.makeDefault ?? true,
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
      }
      await refetch();
    },
    [refetch, savedPrinters, shopId]
  );

  // Synchronously triggers Web Bluetooth live hardware pairing inside click gesture
  const handlePairLiveBluetooth = async () => {
    setPairingMode('bluetooth');
    setScanNote(null);
    try {
      const ble = await requestLiveBluetoothPrinter();
      await registerRealPrinter({
        name: ble.name,
        model: ble.hasWritableChannel ? 'Bluetooth BLE Direct Printer' : 'Bluetooth Hardware Printer',
        connectionType: 'bluetooth',
        systemName: `${ble.name} [${ble.id}]`,
      });
      toast({
        title: `Live Bluetooth connected: ${ble.name}`,
        description: ble.connected ? 'Active GATT connection established.' : 'Paired via Bluetooth.',
        tone: 'success',
      });
      await scanLivePrinters();
    } catch (err) {
      const e = err as Error;
      if (e.name === 'NotFoundError') {
        setScanNote(
          'Bluetooth pairing cancelled or no nearby BLE printer selected. If your printer uses Classic OS Bluetooth (not BLE), pair it in Windows/Android Settings and run the Local Print Agent so it appears in Live Detected Devices.'
        );
      } else {
        setScanNote(e.message);
        toast({ title: 'Bluetooth scan', description: e.message, tone: 'warning' });
      }
    } finally {
      setPairingMode(null);
    }
  };

  // Live LAN mDNS + OS/Agent Wi-Fi scan (never creates a fake Wi-Fi printer)
  const handleScanLiveWifi = async () => {
    setPairingMode('wifi');
    setScanNote(null);
    try {
      await scanLivePrinters();
      toast({
        title: 'Live Wi-Fi printer scan complete',
        description: 'Only live printers responding on your LAN or OS spooler are listed.',
        tone: 'info',
      });
    } finally {
      setPairingMode(null);
    }
  };

  // Synchronously triggers WebUSB live hardware pairing inside click gesture
  const handlePairLiveUsb = async () => {
    setPairingMode('usb');
    setScanNote(null);
    try {
      const usb = await requestLiveUsbPrinter();
      await registerRealPrinter({
        name: usb.name,
        model: usb.manufacturerName,
        connectionType: 'usb',
        systemName: usb.name,
      });
      toast({ title: `Live USB printer paired: ${usb.name}`, tone: 'success' });
      await scanLivePrinters();
    } catch (err) {
      const e = err as Error;
      if (e.name === 'NotFoundError') {
        setScanNote(
          'No USB Printer-Class device selected. Plug in your USB printer cable and power it on, or run the Local Print Agent to see OS-installed USB printers.'
        );
      } else {
        setScanNote(e.message);
        toast({ title: 'USB pairing', description: e.message, tone: 'warning' });
      }
    } finally {
      setPairingMode(null);
    }
  };

  const handleSaveStaticNetworkIp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ipName.trim().length < 2 || ipAddress.trim().length < 7) {
      toast({ title: 'Enter valid printer name and IP address', tone: 'warning' });
      return;
    }
    setSavingIp(true);
    try {
      await registerRealPrinter({
        name: ipName.trim(),
        model: `Network IP (${ipAddress.trim()})`,
        connectionType: 'wifi',
        systemName: ipAddress.trim(),
        paperSize: ipPaperSize,
        makeDefault: true,
      });
      toast({ title: `Added network printer ${ipName.trim()}`, tone: 'success' });
      setIpName('');
      setIpAddress('');
      setShowNetworkIpForm(false);
    } catch (err) {
      toast({ title: 'Failed to save network printer', description: (err as Error).message, tone: 'error' });
    } finally {
      setSavingIp(false);
    }
  };

  const liveBt = liveDevices.filter((d) => d.connectionType === 'bluetooth');
  const liveWifi = liveDevices.filter((d) => d.connectionType === 'wifi');
  const liveUsb = liveDevices.filter((d) => d.connectionType === 'usb');

  // Check if saved printers are currently live in detected hardware
  const liveNameSet = useMemo(
    () => new Set(liveDevices.filter((d) => d.status === 'online').map((d) => `${d.connectionType}:${d.name.toLowerCase()}`)),
    [liveDevices]
  );

  const physicalPrinters = savedPrinters.filter((p) => p.connection_type !== 'virtual_pdf');
  const browserDialogPrinters = savedPrinters.filter((p) => p.connection_type === 'virtual_pdf');

  const scanCards = [
    {
      id: 'bluetooth' as const,
      title: 'Bluetooth Printers',
      subtitle: 'Live Web Bluetooth (BLE) scan + OS-paired Bluetooth printers',
      icon: Bluetooth,
      liveCount: liveBt.length,
      savedCount: physicalPrinters.filter((p) => p.connection_type === 'bluetooth').length,
      buttonLabel: 'Pair Live Bluetooth Device',
      onAction: handlePairLiveBluetooth,
    },
    {
      id: 'wifi' as const,
      title: 'Wi-Fi / Network Printers',
      subtitle: 'Live LAN mDNS (AirPrint / IPP) + OS network printers',
      icon: Wifi,
      liveCount: liveWifi.length,
      savedCount: physicalPrinters.filter((p) => ['wifi', 'wifi_direct', 'network_ipp'].includes(p.connection_type)).length,
      buttonLabel: 'Scan Live Wi-Fi Printers',
      onAction: handleScanLiveWifi,
    },
    {
      id: 'usb' as const,
      title: 'USB Printers',
      subtitle: 'Live WebUSB hardware scan + plugged OS USB printers',
      icon: Usb,
      liveCount: liveUsb.length,
      savedCount: physicalPrinters.filter((p) => p.connection_type === 'usb').length,
      buttonLabel: 'Pair Live USB Printer',
      onAction: handlePairLiveUsb,
    },
  ];

  return (
    <AdminLayout pageTitle="Printers">
      <div className="grid grid-cols-12 gap-6">
        {/* Header & Real-Time Probe Status */}
        <div className="col-span-12 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Direct Printer Connection</h1>
            <p className="text-sm text-[var(--color-text-secondary)]">
              Real-time Bluetooth, Wi-Fi, and USB printer discovery — only live detected devices are shown.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={agentOnline ? 'success' : osProbeSupported ? 'info' : 'neutral'}>
              {agentOnline
                ? 'Local Print Agent Online (127.0.0.1:4199)'
                : osProbeSupported
                ? 'OS Hardware Probe Active'
                : 'Browser Hardware Mode (Web Bluetooth / WebUSB)'}
            </Badge>
            <Button variant="outline" size="sm" disabled={scanning} onClick={() => void scanLivePrinters()}>
              <RefreshCw className={`h-4 w-4 ${scanning ? 'animate-spin' : ''}`} />
              {scanning ? 'Scanning...' : 'Refresh Live Scan'}
            </Button>
          </div>
        </div>

        {/* 3 Real-Time Scan Cards */}
        {scanCards.map((card) => {
          const Icon = card.icon;
          const isBusy = pairingMode === card.id;
          return (
            <Card key={card.id} className="col-span-12 flex flex-col justify-between md:col-span-4">
              <CardContent className="flex flex-1 flex-col justify-between space-y-4 p-5">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex h-11 w-11 items-center justify-center rounded-[12px] bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
                      <Icon className="h-5 w-5" />
                    </div>
                    <Badge tone={card.liveCount > 0 ? 'success' : 'neutral'}>
                      {card.liveCount > 0 ? `${card.liveCount} Live Found` : '0 Live Found'}
                    </Badge>
                  </div>
                  <div>
                    <h2 className="text-base font-semibold">{card.title}</h2>
                    <p className="text-xs text-[var(--color-text-secondary)]">{card.subtitle}</p>
                  </div>
                  <div className="rounded-[10px] border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs">
                    {card.liveCount > 0 ? (
                      <span className="font-semibold text-[var(--color-success-text)]">
                        {card.liveCount} live device(s) available right now
                      </span>
                    ) : (
                      <span className="text-[var(--color-text-secondary)]">
                        No live {card.id.toUpperCase()} printer detected yet
                      </span>
                    )}
                    {card.savedCount > 0 && (
                      <span className="ml-1.5 text-[var(--color-text-secondary)]">· {card.savedCount} saved</span>
                    )}
                  </div>
                </div>

                <Button className="w-full" disabled={isBusy} onClick={() => void card.onAction()}>
                  <Icon className="h-4 w-4" />
                  {isBusy ? 'Scanning...' : card.buttonLabel}
                </Button>
              </CardContent>
            </Card>
          );
        })}

        {scanNote && (
          <div className="col-span-12 rounded-[14px] border border-[var(--color-info-text)]/20 bg-[var(--color-info-soft)] px-4 py-3 text-xs text-[var(--color-info-text)]">
            {scanNote}
          </div>
        )}

        {/* Live Detected Hardware Devices Right Now */}
        <Card className="col-span-12">
          <CardHeader className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] pb-3 sm:flex-row">
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-[var(--color-primary)]" />
              <CardTitle className="text-base">
                Live Detected Hardware Devices ({liveDevices.length})
              </CardTitle>
            </div>
            <div className="flex items-center gap-3 text-xs text-[var(--color-text-secondary)]">
              {lastScannedAt && <span>Last scanned: {lastScannedAt}</span>}
              <Button type="button" size="sm" variant="ghost" onClick={() => setShowNetworkIpForm((v) => !v)}>
                <Plus className="h-3.5 w-3.5" /> Add Static LAN IP
              </Button>
            </div>
          </CardHeader>

          <CardContent className="space-y-4 pt-4">
            {showNetworkIpForm && (
              <form
                onSubmit={handleSaveStaticNetworkIp}
                className="grid gap-3 rounded-[12px] border border-[var(--color-border)] bg-[var(--color-bg)] p-4 sm:grid-cols-4 sm:items-end"
              >
                <div>
                  <label className="mb-1 block text-xs font-semibold">Printer Name *</label>
                  <Input
                    required
                    placeholder="e.g. Epson L3250 Wi-Fi"
                    value={ipName}
                    onChange={(e) => setIpName(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">Printer LAN IP *</label>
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
                  </Select>
                </div>
                <Button type="submit" disabled={savingIp}>
                  {savingIp ? 'Saving...' : 'Save Network Printer'}
                </Button>
              </form>
            )}

            {liveDevices.length === 0 ? (
              <div className="rounded-[12px] border border-dashed border-[var(--color-border)] bg-[var(--color-bg)] p-6 text-center text-xs text-[var(--color-text-secondary)]">
                <p className="font-semibold text-[var(--color-text-primary)]">
                  No live Bluetooth, Wi-Fi, or USB printer detected right now.
                </p>
                <p className="mx-auto mt-1 max-w-xl">
                  To connect real hardware: click <strong>Pair Live Bluetooth Device</strong> or{' '}
                  <strong>Pair Live USB Printer</strong> above in Chrome/Edge, ensure your Wi-Fi printer is powered on
                  the same network, or run <code className="rounded bg-slate-200/70 px-1 py-0.5">npm run dev --workspace=print-agent</code>{' '}
                  on the counter computer to stream OS-installed Bluetooth, Wi-Fi, and USB printers in real time.
                </p>
              </div>
            ) : (
              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                {liveDevices.map((d) => {
                  const alreadyConnected = savedPrinters.some(
                    (p) => p.connection_type === d.connectionType && p.name.toLowerCase() === d.name.toLowerCase()
                  );
                  return (
                    <div
                      key={d.key}
                      className="flex flex-col justify-between gap-3 rounded-[12px] border border-[var(--color-border)] bg-[var(--color-bg)] p-4"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-[var(--color-primary)]">{renderConnectionIcon(d.connectionType)}</span>
                            <p className="text-sm font-semibold">{d.name}</p>
                          </div>
                          <Badge tone={d.status === 'online' ? 'success' : 'warning'}>{d.rawStatus}</Badge>
                        </div>
                        <p className="text-xs text-[var(--color-text-secondary)]">
                          {formatSourceLabel(d.source)} · {d.driverName}
                        </p>
                        {d.portName && (
                          <p className="truncate font-mono text-[11px] text-[var(--color-text-secondary)]">
                            {d.portName}
                          </p>
                        )}
                      </div>

                      <Button
                        size="sm"
                        variant={alreadyConnected ? 'secondary' : 'primary'}
                        onClick={async () => {
                          await registerRealPrinter({
                            name: d.name,
                            model: d.driverName,
                            connectionType: d.connectionType,
                            systemName: d.portName || d.name,
                          });
                          toast({ title: `Connected live printer: ${d.name}`, tone: 'success' });
                        }}
                      >
                        {alreadyConnected ? 'Set Active Default' : 'Connect Printer'}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Saved Physical Hardware Printers */}
        <div className="col-span-12 space-y-3">
          <h2 className="text-base font-semibold">Connected Hardware Printers ({physicalPrinters.length})</h2>
          {physicalPrinters.length === 0 ? (
            <Card>
              <CardContent className="p-6 text-center text-xs text-[var(--color-text-secondary)]">
                No physical Bluetooth, Wi-Fi, or USB printer paired yet. Pair a live device above, or use Browser Print
                Dialog below to print via your OS system dialog.
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {physicalPrinters.map((p) => {
                const isLiveNow = liveNameSet.has(`${p.connection_type}:${p.name.toLowerCase()}`);
                return (
                  <Card key={p.id}>
                    <CardContent className="space-y-4 p-5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <div className="flex h-11 w-11 items-center justify-center rounded-[12px] bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
                            {renderConnectionIcon(p.connection_type)}
                          </div>
                          <div>
                            <p className="text-base font-semibold">{p.name}</p>
                            <p className="text-xs text-[var(--color-text-secondary)]">
                              {formatConnectionLabel(p.connection_type)} · {p.model}
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {p.is_default && <Badge tone="success">Active Default</Badge>}
                          <Badge tone={isLiveNow ? 'success' : 'neutral'}>
                            {isLiveNow ? 'Live Connected' : 'Not Detected Now'}
                          </Badge>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {!p.is_default && (
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={async () => {
                              await apiFetch(`/printers/${shopId}/${p.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ is_default: true, status: 'online' }),
                              });
                              toast({ title: `${p.name} set for direct printing`, tone: 'success' });
                              refetch();
                            }}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Use for Direct Print
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={async () => {
                            const res = await apiFetch<{ message: string }>(`/printers/${shopId}/${p.id}/test-print`, {
                              method: 'POST',
                            });
                            toast({ title: 'Test Print Verified', description: res.message, tone: 'info' });
                          }}
                        >
                          <Play className="h-3.5 w-3.5" /> Test Print
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-[var(--color-error-text)] hover:bg-[var(--color-error-soft)]"
                          onClick={async () => {
                            await apiFetch(`/printers/${shopId}/${p.id}`, { method: 'DELETE' });
                            toast({ title: `Removed ${p.name}`, tone: 'info' });
                            refetch();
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

        {/* Browser / OS Print Dialog Option (when using device AirPrint / OS Bluetooth / USB dialog directly) */}
        <div className="col-span-12 space-y-3">
          <h2 className="text-sm font-semibold text-[var(--color-text-secondary)]">
            System / Browser Print Dialog Fallback
          </h2>
          {browserDialogPrinters.length === 0 ? (
            <Card>
              <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs">
                <span className="text-[var(--color-text-secondary)]">
                  Want to print using your computer or phone&apos;s built-in AirPrint / OS Bluetooth / USB dialog?
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void registerRealPrinter({
                      name: 'Browser Print Dialog',
                      model: 'System / AirPrint / OS Printer Dialog',
                      connectionType: 'virtual_pdf',
                      systemName: 'Browser Print Dialog',
                    })
                  }
                >
                  Enable Browser Print Dialog
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {browserDialogPrinters.map((p) => (
                <Card key={p.id}>
                  <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-[var(--color-surface-subtle)] text-[var(--color-text-secondary)]">
                        <Monitor className="h-5 w-5" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold">{p.name}</p>
                        <p className="text-xs text-[var(--color-text-secondary)]">{p.model}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {p.is_default ? (
                        <Badge tone="info">Active Default</Badge>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            await apiFetch(`/printers/${shopId}/${p.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ is_default: true }),
                            });
                            refetch();
                          }}
                        >
                          Use as Default
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      </div>
    </AdminLayout>
  );
}
