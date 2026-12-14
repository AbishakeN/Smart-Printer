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
  getBrowserBluetoothAvailability,
  getKnownLiveBluetoothDevices,
  getLiveUsbDevices,
  probeLocalPrintAgent,
  requestLiveBluetoothPrinter,
  requestLiveUsbPrinter,
  type LiveAvailabilityPayload,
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
  availability?: LiveAvailabilityPayload;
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

  const [hardwareAvail, setHardwareAvail] = useState<{
    btAdapterOn: boolean;
    btAdapterName: string | null;
    btBrowserSupported: boolean;
    wifiConnected: boolean;
    wifiSsid: string | null;
    wifiSignal: string | null;
    usbBrowserSupported: boolean;
  }>({
    btAdapterOn: false,
    btAdapterName: null,
    btBrowserSupported: false,
    wifiConnected: typeof navigator !== 'undefined' ? navigator.onLine : true,
    wifiSsid: null,
    wifiSignal: null,
    usbBrowserSupported: typeof navigator !== 'undefined' && Boolean((navigator as Navigator & { usb?: unknown }).usb),
  });

  // Wi-Fi IP / Port connection drawer (with live TCP port check)
  const [showNetworkIpForm, setShowNetworkIpForm] = useState(false);
  const [ipName, setIpName] = useState('');
  const [ipAddress, setIpAddress] = useState('');
  const [ipPaperSize, setIpPaperSize] = useState<PaperSize>('A4');
  const [savingIp, setSavingIp] = useState(false);
  const [ipVerifyMsg, setIpVerifyMsg] = useState<string | null>(null);

  const { data, refetch } = useQuery({
    queryKey: ['printers', shopId],
    queryFn: () => apiFetch<{ printers: PrinterType[] }>(`/printers/${shopId}`),
    enabled: Boolean(shopId),
  });

  const savedPrinters = data?.printers ?? [];

  const scanLivePrinters = useCallback(async (): Promise<LiveDiscoveredDevice[]> => {
    if (!shopId) return [];
    setScanning(true);
    try {
      const mergeResults = (
        agentRes: Awaited<ReturnType<typeof probeLocalPrintAgent>>,
        serverRes: ProbeResponse,
        bleAvail: { supported: boolean; available: boolean },
        bleList: Awaited<ReturnType<typeof getKnownLiveBluetoothDevices>>,
        usbList: Awaited<ReturnType<typeof getLiveUsbDevices>>
      ): LiveDiscoveredDevice[] => {
        setAgentOnline(agentRes.running);
        setOsProbeSupported(Boolean(serverRes.osProbeSupported || agentRes.running));

        const osAvail = agentRes.availability || serverRes.availability;
        const btAdapterOn = Boolean(osAvail?.bluetoothAdapterOnline || bleAvail.available);
        const wifiConnected = Boolean(osAvail?.wifiConnected || navigator.onLine);

        setHardwareAvail({
          btAdapterOn,
          btAdapterName: osAvail?.bluetoothAdapterName || null,
          btBrowserSupported: bleAvail.supported,
          wifiConnected,
          wifiSsid: osAvail?.wifiSsid || null,
          wifiSignal: osAvail?.wifiSignal || null,
          usbBrowserSupported: Boolean((navigator as Navigator & { usb?: unknown }).usb),
        });

        const map = new Map<string, LiveDiscoveredDevice>();
        const push = (d: LiveDiscoveredDevice) => {
          const k = `${d.connectionType}:${d.name.toLowerCase()}`;
          if (!map.has(k)) map.set(k, d);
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
        return Array.from(map.values());
      };

      const bleAvailWithTimeout = Promise.race([
        getBrowserBluetoothAvailability(),
        new Promise<{ supported: boolean; available: boolean }>((resolve) =>
          setTimeout(() => resolve({ supported: Boolean((navigator as Navigator & { bluetooth?: unknown }).bluetooth), available: false }), 700)
        ),
      ]);

      const serverProbePromise = apiFetch<ProbeResponse>(`/printers/${shopId}/probe`, {
        method: 'POST',
        body: JSON.stringify({}),
      }).catch(() => ({ osProbeSupported: false, platform: 'web', availability: undefined, detected: [] }));

      // Fast local/browser check renders immediate live availability in <900ms
      const [agentRes, bleAvail, bleList, usbList] = await Promise.all([
        probeLocalPrintAgent(),
        bleAvailWithTimeout,
        getKnownLiveBluetoothDevices(),
        getLiveUsbDevices(),
      ]);
      const fastList = mergeResults(
        agentRes,
        { osProbeSupported: false, platform: 'web', availability: undefined, detected: [] },
        bleAvail,
        bleList,
        usbList
      );
      setLiveDevices(fastList);

      // Merge slower server OS/mDNS scan when it resolves
      const serverRes = await serverProbePromise;
      const fullList = mergeResults(agentRes, serverRes, bleAvail, bleList, usbList);
      setLiveDevices(fullList);
      setLastScannedAt(new Date().toLocaleTimeString());
      return fullList;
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
          'Bluetooth pairing cancelled or no BLE printer selected. Keep your Bluetooth printer turned ON and in pairing mode, or run Local Print Agent if it is paired in OS Bluetooth settings.'
        );
      } else {
        setScanNote(e.message);
        toast({ title: 'Bluetooth scan', description: e.message, tone: 'warning' });
      }
    } finally {
      setPairingMode(null);
    }
  };

  // Scans live LAN Wi-Fi printers; if none responded to mDNS, opens the Wi-Fi IP connection panel
  const handleConnectWifi = async () => {
    setPairingMode('wifi');
    setScanNote(null);
    try {
      const fresh = await scanLivePrinters();
      const wifiList = fresh.filter((d) => d.connectionType === 'wifi');
      if (wifiList.length === 1 && !savedPrinters.some((p) => p.name.toLowerCase() === wifiList[0].name.toLowerCase())) {
        await registerRealPrinter({
          name: wifiList[0].name,
          model: wifiList[0].driverName,
          connectionType: 'wifi',
          systemName: wifiList[0].portName || wifiList[0].name,
        });
        toast({ title: `Connected Wi-Fi Printer: ${wifiList[0].name}`, tone: 'success' });
      } else if (wifiList.length > 0) {
        toast({
          title: `Found ${wifiList.length} live Wi-Fi printer(s)`,
          description: 'Select any printer in Live Detected Hardware Devices below to connect.',
          tone: 'success',
        });
      } else {
        setShowNetworkIpForm(true);
        setScanNote(
          hardwareAvail.wifiConnected
            ? `Wi-Fi is connected${hardwareAvail.wifiSsid ? ` (${hardwareAvail.wifiSsid})` : ''}, but no printer advertised via mDNS/OS spooler yet. Enter your Wi-Fi printer's IP address below to verify live port 631/9100 and connect.`
            : 'Device is offline. Connect to Wi-Fi first, then scan or enter your printer IP.'
        );
      }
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

  const handleVerifyAndSaveNetworkIp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = ipName.trim();
    const cleanIp = ipAddress.trim();
    if (cleanName.length < 2 || cleanIp.length < 7) {
      toast({ title: 'Enter valid printer name and Wi-Fi IP address', tone: 'warning' });
      return;
    }
    setSavingIp(true);
    setIpVerifyMsg(null);
    try {
      const probe = await apiFetch<{ reachable: boolean; openPorts: number[] }>(
        `/printers/${shopId}/verify-wifi-ip`,
        {
          method: 'POST',
          body: JSON.stringify({ ip: cleanIp }),
        }
      ).catch(() => ({ reachable: false, openPorts: [] }));

      if (osProbeSupported && !probe.reachable) {
        setIpVerifyMsg(
          `No printer port (631/9100/515) responded at ${cleanIp}. Check printer power/IP on your Wi-Fi router and try again.`
        );
        toast({ title: `Printer unreachable at ${cleanIp}`, tone: 'warning' });
        return;
      }

      await registerRealPrinter({
        name: cleanName,
        model:
          probe.openPorts.length > 0
            ? `Wi-Fi IP (${cleanIp} · Port ${probe.openPorts.join('/')})`
            : `Wi-Fi IP (${cleanIp})`,
        connectionType: 'wifi',
        systemName: cleanIp,
        paperSize: ipPaperSize,
        makeDefault: true,
      });
      toast({
        title: `Connected Wi-Fi printer: ${cleanName}`,
        description: probe.openPorts.length > 0 ? `Verified live on port ${probe.openPorts.join(', ')}` : undefined,
        tone: 'success',
      });
      setIpName('');
      setIpAddress('');
      setIpVerifyMsg(null);
      setShowNetworkIpForm(false);
    } catch (err) {
      toast({ title: 'Failed to connect network printer', description: (err as Error).message, tone: 'error' });
    } finally {
      setSavingIp(false);
    }
  };

  const liveBt = liveDevices.filter((d) => d.connectionType === 'bluetooth');
  const liveWifi = liveDevices.filter((d) => d.connectionType === 'wifi');
  const liveUsb = liveDevices.filter((d) => d.connectionType === 'usb');

  const liveNameSet = useMemo(
    () => new Set(liveDevices.filter((d) => d.status === 'online').map((d) => `${d.connectionType}:${d.name.toLowerCase()}`)),
    [liveDevices]
  );

  const physicalPrinters = savedPrinters.filter((p) => p.connection_type !== 'virtual_pdf');
  const browserDialogPrinters = savedPrinters.filter((p) => p.connection_type === 'virtual_pdf');

  const scanCards = [
    {
      id: 'bluetooth' as const,
      title: 'Bluetooth Printer',
      subtitle: 'Live Bluetooth availability & wireless BLE / OS printer pairing',
      icon: Bluetooth,
      badgeText:
        liveBt.length > 0
          ? `${liveBt.length} Live Printer(s)`
          : hardwareAvail.btAdapterOn
          ? 'Available (Bluetooth On)'
          : 'Bluetooth Off / Unsupported',
      badgeTone: (liveBt.length > 0 ? 'success' : hardwareAvail.btAdapterOn ? 'info' : 'warning') as
        | 'success'
        | 'info'
        | 'warning',
      statusLine: hardwareAvail.btAdapterOn
        ? `Bluetooth Available${hardwareAvail.btAdapterName ? ` · ${hardwareAvail.btAdapterName}` : ''}${
            liveBt.length > 0 ? ` · ${liveBt.length} printer(s) detected` : ' · Ready to scan & pair'
          }`
        : hardwareAvail.btBrowserSupported
        ? 'Bluetooth adapter off or blocked — turn on device Bluetooth'
        : 'Use Chrome/Edge to scan Bluetooth, or run Local Print Agent',
      savedCount: physicalPrinters.filter((p) => p.connection_type === 'bluetooth').length,
      buttonLabel: 'Connect Bluetooth Printer',
      onAction: handlePairLiveBluetooth,
    },
    {
      id: 'wifi' as const,
      title: 'Wi-Fi Printer',
      subtitle: 'Live Wi-Fi network availability, LAN scan & IP printer connect',
      icon: Wifi,
      badgeText:
        liveWifi.length > 0
          ? `${liveWifi.length} Live Printer(s)`
          : hardwareAvail.wifiConnected
          ? 'Available (Wi-Fi On)'
          : 'Wi-Fi Offline',
      badgeTone: (liveWifi.length > 0 ? 'success' : hardwareAvail.wifiConnected ? 'info' : 'warning') as
        | 'success'
        | 'info'
        | 'warning',
      statusLine: hardwareAvail.wifiConnected
        ? `Wi-Fi Available${hardwareAvail.wifiSsid ? ` · ${hardwareAvail.wifiSsid}` : ''}${
            hardwareAvail.wifiSignal ? ` (${hardwareAvail.wifiSignal})` : ''
          }${liveWifi.length > 0 ? ` · ${liveWifi.length} printer(s) live` : ''}`
        : 'Wi-Fi disconnected — connect to shop Wi-Fi network',
      savedCount: physicalPrinters.filter((p) => ['wifi', 'wifi_direct', 'network_ipp'].includes(p.connection_type)).length,
      buttonLabel: 'Connect Wi-Fi Printer',
      onAction: handleConnectWifi,
    },
    {
      id: 'usb' as const,
      title: 'USB Printer',
      subtitle: 'Live WebUSB port availability & OS plugged USB printers',
      icon: Usb,
      badgeText:
        liveUsb.length > 0
          ? `${liveUsb.length} Live Plugged`
          : hardwareAvail.usbBrowserSupported || osProbeSupported
          ? 'Available (0 Plugged)'
          : 'Run Local Agent',
      badgeTone: (liveUsb.length > 0 ? 'success' : hardwareAvail.usbBrowserSupported || osProbeSupported ? 'info' : 'neutral') as
        | 'success'
        | 'info'
        | 'neutral',
      statusLine:
        liveUsb.length > 0
          ? `USB Connected: ${liveUsb.map((u) => u.name).join(', ')}`
          : 'USB Ready — plug USB printer cable & click Connect',
      savedCount: physicalPrinters.filter((p) => p.connection_type === 'usb').length,
      buttonLabel: 'Connect USB Printer',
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
              Live Bluetooth, Wi-Fi, and USB availability with direct real-time printer connection.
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
              {scanning ? 'Checking...' : 'Check Availability'}
            </Button>
          </div>
        </div>

        {/* 3 Live Availability & Direct Connection Cards */}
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
                    <Badge tone={card.badgeTone}>{card.badgeText}</Badge>
                  </div>
                  <div>
                    <h2 className="text-base font-semibold">{card.title}</h2>
                    <p className="text-xs text-[var(--color-text-secondary)]">{card.subtitle}</p>
                  </div>
                  <div className="rounded-[10px] border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs font-medium">
                    <span>{card.statusLine}</span>
                    {card.savedCount > 0 && (
                      <span className="ml-1.5 text-[var(--color-text-secondary)]">· {card.savedCount} connected</span>
                    )}
                  </div>
                </div>

                <Button className="w-full" disabled={isBusy} onClick={() => void card.onAction()}>
                  <Icon className="h-4 w-4" />
                  {isBusy ? 'Connecting...' : card.buttonLabel}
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

        {/* Live Detected Hardware Devices & Wi-Fi IP Verify */}
        <Card className="col-span-12">
          <CardHeader className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] pb-3 sm:flex-row">
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-[var(--color-primary)]" />
              <CardTitle className="text-base">
                Live Detected Hardware Devices ({liveDevices.length})
              </CardTitle>
            </div>
            <div className="flex items-center gap-3 text-xs text-[var(--color-text-secondary)]">
              {lastScannedAt && <span>Last checked: {lastScannedAt}</span>}
              <Button type="button" size="sm" variant="outline" onClick={() => setShowNetworkIpForm((v) => !v)}>
                <Plus className="h-3.5 w-3.5" /> Connect Wi-Fi Printer by IP
              </Button>
            </div>
          </CardHeader>

          <CardContent className="space-y-4 pt-4">
            {showNetworkIpForm && (
              <form
                onSubmit={handleVerifyAndSaveNetworkIp}
                className="space-y-3 rounded-[12px] border border-[var(--color-border)] bg-[var(--color-bg)] p-4"
              >
                <div className="grid gap-3 sm:grid-cols-4 sm:items-end">
                  <div>
                    <label className="mb-1 block text-xs font-semibold">Wi-Fi Printer Name *</label>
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
                    {savingIp ? 'Verifying Live...' : 'Verify & Connect IP'}
                  </Button>
                </div>
                {ipVerifyMsg && (
                  <p className="text-xs font-medium text-[var(--color-error-text)]">{ipVerifyMsg}</p>
                )}
              </form>
            )}

            {liveDevices.length === 0 ? (
              <div className="rounded-[12px] border border-dashed border-[var(--color-border)] bg-[var(--color-bg)] p-6 text-center text-xs text-[var(--color-text-secondary)]">
                <p className="font-semibold text-[var(--color-text-primary)]">
                  No live physical printer detected yet.
                </p>
                <p className="mx-auto mt-1 max-w-xl">
                  Click <strong>Connect Bluetooth Printer</strong> or <strong>Connect USB Printer</strong> above to pair
                  a live device in Chrome/Edge, click <strong>Connect Wi-Fi Printer</strong> to scan/verify by IP, or run{' '}
                  <code className="rounded bg-slate-200/70 px-1 py-0.5">npm run dev --workspace=print-agent</code> on the
                  shop PC to detect OS-installed Bluetooth, Wi-Fi, and USB printers in real time.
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
                No physical Bluetooth, Wi-Fi, or USB printer connected yet. Connect a live printer above, or use Browser
                Print Dialog below to print through your OS system dialog.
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

        {/* Browser / OS Print Dialog Fallback */}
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
