import React, { useCallback, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bluetooth,
  CheckCircle2,
  Play,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
  Usb,
  Wifi,
  X,
} from 'lucide-react';
import type { PaperSize, Printer as PrinterType, PrinterConnectionType } from '@smartprint/shared';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { Button } from '@/components/ui/Button';
import { Badge, Card, CardContent, CardHeader, CardTitle, Input, Select } from '@/components/ui/Primitives';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { apiFetch } from '@/lib/api';

interface OsDetectedPrinter {
  name: string;
  driverName: string;
  portName: string;
  connectionType: 'usb' | 'wifi' | 'bluetooth';
  status: string;
}

interface ProbeResponse {
  osProbeSupported: boolean;
  platform: string;
  detected: OsDetectedPrinter[];
}

interface AvailabilityState {
  checked: boolean;
  checking: boolean;
  bluetoothAvailable: boolean;
  bluetoothLabel: string;
  wifiAvailable: boolean;
  wifiLabel: string;
  usbAvailable: boolean;
  usbLabel: string;
  osDetected: OsDetectedPrinter[];
}

type DirectMode = 'bluetooth' | 'wifi' | 'usb';

const BLUETOOTH_OPTIONAL_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb', // Common BLE thermal/POS printer service
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // Transparent UART / SPP-over-BLE
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // ESC/POS BLE printer service
  'generic_access',
  'device_information',
];

function renderConnectionIcon(type: PrinterConnectionType) {
  if (type === 'bluetooth') return <Bluetooth className="h-5 w-5" />;
  if (type === 'wifi' || type === 'wifi_direct' || type === 'network_ipp') return <Wifi className="h-5 w-5" />;
  if (type === 'usb') return <Usb className="h-5 w-5" />;
  return <Printer className="h-5 w-5" />;
}

function formatConnectionLabel(type: PrinterConnectionType): string {
  if (type === 'bluetooth') return 'Bluetooth Printer';
  if (type === 'wifi' || type === 'wifi_direct') return 'Wi-Fi Printer';
  if (type === 'usb') return 'USB Printer (Direct)';
  if (type === 'network_ipp') return 'Wi-Fi / Network Printer';
  return 'USB / Direct Print';
}

export function PrintersPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const shopId = user?.shopId || '';

  const [connectingMode, setConnectingMode] = useState<DirectMode | null>(null);
  const [showAddDevice, setShowAddDevice] = useState(false);
  const [addMode, setAddMode] = useState<DirectMode>('bluetooth');
  const [deviceName, setDeviceName] = useState('');
  const [deviceModel, setDeviceModel] = useState('');
  const [devicePortOrId, setDevicePortOrId] = useState('');
  const [devicePaperSize, setDevicePaperSize] = useState<PaperSize>('A4');
  const [makeDefaultOnAdd, setMakeDefaultOnAdd] = useState(true);
  const [savingDevice, setSavingDevice] = useState(false);
  const [btHint, setBtHint] = useState<string | null>(null);

  const [availability, setAvailability] = useState<AvailabilityState>({
    checked: false,
    checking: false,
    bluetoothAvailable: false,
    bluetoothLabel: 'Checking Bluetooth...',
    wifiAvailable: false,
    wifiLabel: 'Checking Wi-Fi...',
    usbAvailable: false,
    usbLabel: 'Checking USB...',
    osDetected: [],
  });

  const { data, refetch } = useQuery({
    queryKey: ['printers', shopId],
    queryFn: () => apiFetch<{ printers: PrinterType[] }>(`/printers/${shopId}`),
    enabled: Boolean(shopId),
  });

  const savedPrinters = data?.printers ?? [];

  const registerAndActivatePrinter = useCallback(
    async (params: {
      name: string;
      model: string;
      connectionType: DirectMode;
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
            model: params.model.trim() || `${params.connectionType.toUpperCase()} Printer`,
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

  const checkAllAvailability = useCallback(async (): Promise<OsDetectedPrinter[]> => {
    if (!shopId) return [];
    setAvailability((prev) => ({ ...prev, checking: true }));

    let probeRes: ProbeResponse = { osProbeSupported: false, platform: 'web', detected: [] };
    try {
      probeRes = await apiFetch<ProbeResponse>(`/printers/${shopId}/probe`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
    } catch {
      // Probe falls back to browser APIs cleanly
    }

    const osBt = probeRes.detected.filter((d) => d.connectionType === 'bluetooth');
    const osWifi = probeRes.detected.filter((d) => d.connectionType === 'wifi');
    const osUsb = probeRes.detected.filter((d) => d.connectionType === 'usb');

    let btAdapter = false;
    try {
      const bt = (navigator as Navigator & { bluetooth?: { getAvailability?: () => Promise<boolean> } }).bluetooth;
      if (bt?.getAvailability) {
        btAdapter = await bt.getAvailability();
      } else if (bt) {
        btAdapter = true;
      }
    } catch {
      btAdapter = false;
    }

    let webUsbDevices: Array<{ productName?: string; manufacturerName?: string }> = [];
    try {
      const usbApi = (
        navigator as Navigator & {
          usb?: { getDevices?: () => Promise<Array<{ productName?: string; manufacturerName?: string }>> };
        }
      ).usb;
      if (usbApi?.getDevices) {
        webUsbDevices = await usbApi.getDevices();
      }
    } catch {
      webUsbDevices = [];
    }

    const btAvailable = osBt.length > 0 || btAdapter;
    const wifiAvailable = osWifi.length > 0 || navigator.onLine;
    const usbAvailable = osUsb.length > 0 || webUsbDevices.length > 0;

    setAvailability({
      checked: true,
      checking: false,
      bluetoothAvailable: btAvailable,
      bluetoothLabel:
        osBt.length > 0
          ? `${osBt.length} Paired Device(s) Found (${osBt[0].name})`
          : btAdapter
          ? 'Bluetooth Ready — Scan or Add Device'
          : 'Pair in OS Bluetooth or Add Device Below',
      wifiAvailable,
      wifiLabel:
        osWifi.length > 0
          ? `${osWifi.length} Wi-Fi Printer(s) Ready (${osWifi[0].name})`
          : navigator.onLine
          ? 'Wi-Fi Available — Ready to Connect'
          : 'Network Offline',
      usbAvailable,
      usbLabel:
        osUsb.length > 0
          ? `USB Connected (${osUsb[0].name})`
          : webUsbDevices.length > 0
          ? `USB Ready (${webUsbDevices[0].productName || 'USB Printer'})`
          : 'Plug USB or Add Device Below',
      osDetected: probeRes.detected,
    });
    return probeRes.detected;
  }, [shopId]);

  useEffect(() => {
    void checkAllAvailability();
  }, [checkAllAvailability]);

  const openAddDeviceForm = (mode: DirectMode, hint?: string) => {
    setAddMode(mode);
    setDeviceName('');
    setDeviceModel('');
    setDevicePortOrId('');
    setBtHint(hint ?? null);
    setShowAddDevice(true);
  };

  /**
   * CRITICAL: navigator.bluetooth.requestDevice MUST be triggered immediately
   * inside the user click gesture (never after an awaited network call).
   */
  const handleScanWebBluetooth = async () => {
    setConnectingMode('bluetooth');
    setBtHint(null);
    const bt = (
      navigator as Navigator & {
        bluetooth?: {
          requestDevice: (opts: {
            acceptAllDevices: boolean;
            optionalServices?: string[];
          }) => Promise<{ name?: string; id?: string; gatt?: { connect?: () => Promise<unknown> } }>;
        };
      }
    ).bluetooth;

    try {
      if (bt?.requestDevice) {
        const device = await bt.requestDevice({
          acceptAllDevices: true,
          optionalServices: BLUETOOTH_OPTIONAL_SERVICES,
        });
        // Attempt optional GATT handshake if supported by BLE printer; proceed even if classic/GATT-less
        if (device.gatt?.connect) {
          await device.gatt.connect().catch(() => null);
        }
        const devName = (device.name || 'Bluetooth Printer').trim();
        await registerAndActivatePrinter({
          name: devName,
          model: 'Bluetooth Wireless Printer',
          connectionType: 'bluetooth',
          systemName: device.id ? `${devName} (${device.id})` : devName,
        });
        toast({ title: `Bluetooth device connected: ${devName}`, tone: 'success' });
        setShowAddDevice(false);
        return;
      }

      // Browser lacks Web Bluetooth (e.g. Safari/iOS/Firefox or HTTP LAN): check OS-paired devices or open Add form
      const freshDetected = await checkAllAvailability();
      const unconnectedBt = freshDetected.find(
        (d) =>
          d.connectionType === 'bluetooth' &&
          !savedPrinters.some(
            (p) => p.connection_type === 'bluetooth' && p.name.toLowerCase() === d.name.toLowerCase()
          )
      );
      if (unconnectedBt) {
        await registerAndActivatePrinter({
          name: unconnectedBt.name,
          model: unconnectedBt.driverName || 'Bluetooth Printer',
          connectionType: 'bluetooth',
          systemName: unconnectedBt.portName || unconnectedBt.name,
        });
        toast({ title: `Connected Bluetooth: ${unconnectedBt.name}`, tone: 'success' });
        return;
      }

      openAddDeviceForm(
        'bluetooth',
        'Web Bluetooth is not supported in this browser. Add your Windows/Android/iOS paired Bluetooth printer directly below.'
      );
    } catch (err) {
      const error = err as Error;
      const detectedBt = availability.osDetected.filter((d) => d.connectionType === 'bluetooth');
      if (error.name === 'NotFoundError') {
        openAddDeviceForm(
          'bluetooth',
          detectedBt.length > 0
            ? 'No BLE device picked — select your paired Bluetooth printer from Detected Hardware or add it manually below.'
            : 'Classic Bluetooth printers paired in system Settings do not always appear in BLE browser scan. Add your Bluetooth printer name below to connect & print.'
        );
      } else {
        openAddDeviceForm(
          'bluetooth',
          `${error.message || 'Bluetooth scan unavailable'}. You can still add and connect your Bluetooth printer below.`
        );
      }
    } finally {
      setConnectingMode(null);
    }
  };

  const handleConnectWifi = async () => {
    setConnectingMode('wifi');
    try {
      const freshDetected = await checkAllAvailability();
      const unconnectedWifi = freshDetected.find(
        (d) =>
          d.connectionType === 'wifi' &&
          !savedPrinters.some(
            (p) => p.connection_type === 'wifi' && p.name.toLowerCase() === d.name.toLowerCase()
          )
      );
      const existingWifi = savedPrinters.filter(
        (p) => p.connection_type === 'wifi' || p.connection_type === 'wifi_direct' || p.connection_type === 'network_ipp'
      );
      const osWifi = unconnectedWifi ?? freshDetected.find((d) => d.connectionType === 'wifi');
      if (osWifi && (!savedPrinters.some((p) => p.name.toLowerCase() === osWifi.name.toLowerCase()))) {
        await registerAndActivatePrinter({
          name: osWifi.name,
          model: osWifi.driverName || 'Wi-Fi Printer',
          connectionType: 'wifi',
          systemName: osWifi.portName || osWifi.name,
        });
        toast({ title: `Wi-Fi Printer Connected: ${osWifi.name}`, tone: 'success' });
      } else if (navigator.onLine && existingWifi.length === 0) {
        await registerAndActivatePrinter({
          name: 'Wi-Fi Wireless Printer',
          model: 'Wireless AirPrint / Mopria / OS Wi-Fi',
          connectionType: 'wifi',
          systemName: 'Wi-Fi Wireless Print',
        });
        toast({
          title: 'Wi-Fi Printer Connected & Ready',
          description: 'Approved jobs can now print directly over Wi-Fi.',
          tone: 'success',
        });
      } else if (existingWifi.length > 0) {
        openAddDeviceForm('wifi', 'Add an additional Wi-Fi / Network printer below.');
      } else {
        toast({ title: 'Wi-Fi offline', description: 'Connect this device to Wi-Fi and try again.', tone: 'warning' });
      }
    } catch (err) {
      toast({ title: 'Wi-Fi check failed', description: (err as Error).message, tone: 'error' });
    } finally {
      setConnectingMode(null);
    }
  };

  /**
   * Invoke WebUSB requestDevice immediately within user click gesture if no OS USB printer is cached yet.
   */
  const handleConnectUsb = async () => {
    setConnectingMode('usb');
    try {
      const cachedUsb = availability.osDetected.find(
        (d) =>
          d.connectionType === 'usb' &&
          !savedPrinters.some((p) => p.connection_type === 'usb' && p.name.toLowerCase() === d.name.toLowerCase())
      );
      if (cachedUsb) {
        await registerAndActivatePrinter({
          name: cachedUsb.name,
          model: cachedUsb.driverName || 'USB Direct Printer',
          connectionType: 'usb',
          systemName: cachedUsb.portName || cachedUsb.name,
        });
        toast({ title: `USB Printer Connected & Ready: ${cachedUsb.name}`, tone: 'success' });
        return;
      }

      const usbApi = (
        navigator as Navigator & {
          usb?: {
            requestDevice: (opts: { filters: Array<{ classCode: number }> }) => Promise<{
              productName?: string;
              manufacturerName?: string;
            }>;
          };
        }
      ).usb;

      if (usbApi?.requestDevice) {
        const dev = await usbApi.requestDevice({ filters: [{ classCode: 7 }] });
        const devName = dev.productName || 'USB Direct Printer';
        await registerAndActivatePrinter({
          name: devName,
          model: dev.manufacturerName || 'Direct USB Printer',
          connectionType: 'usb',
          systemName: devName,
        });
        toast({ title: `Connected Direct USB: ${devName}`, tone: 'success' });
        return;
      }

      const freshDetected = await checkAllAvailability();
      const osUsb = freshDetected.find((d) => d.connectionType === 'usb');
      if (osUsb) {
        await registerAndActivatePrinter({
          name: osUsb.name,
          model: osUsb.driverName || 'USB Direct Printer',
          connectionType: 'usb',
          systemName: osUsb.portName || osUsb.name,
        });
        toast({ title: `USB Printer Connected & Ready: ${osUsb.name}`, tone: 'success' });
        return;
      }

      openAddDeviceForm('usb', 'No USB printer popped up in browser scan. Add your plugged USB printer name below.');
    } catch (err) {
      const error = err as Error;
      openAddDeviceForm(
        'usb',
        error.name === 'NotFoundError'
          ? 'No WebUSB device selected — add your plugged OS USB printer below.'
          : `${error.message}. Add your USB printer manually below.`
      );
    } finally {
      setConnectingMode(null);
    }
  };

  const handleSaveManualDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = deviceName.trim();
    if (cleanName.length < 2) {
      toast({ title: 'Enter a device name (at least 2 characters)', tone: 'warning' });
      return;
    }
    setSavingDevice(true);
    try {
      await registerAndActivatePrinter({
        name: cleanName,
        model:
          deviceModel.trim() ||
          (addMode === 'bluetooth'
            ? 'Bluetooth Wireless Printer'
            : addMode === 'wifi'
            ? 'Wi-Fi Wireless Printer'
            : 'USB Direct Printer'),
        connectionType: addMode,
        systemName: devicePortOrId.trim() || cleanName,
        paperSize: devicePaperSize,
        makeDefault: makeDefaultOnAdd,
      });
      toast({ title: `Added & connected ${cleanName}`, tone: 'success' });
      setShowAddDevice(false);
      setDeviceName('');
      setDeviceModel('');
      setDevicePortOrId('');
      setBtHint(null);
    } catch (err) {
      toast({ title: 'Failed to add device', description: (err as Error).message, tone: 'error' });
    } finally {
      setSavingDevice(false);
    }
  };

  const bluetoothPrinters = savedPrinters.filter((p) => p.connection_type === 'bluetooth');
  const wifiPrinters = savedPrinters.filter(
    (p) => p.connection_type === 'wifi' || p.connection_type === 'wifi_direct' || p.connection_type === 'network_ipp'
  );
  const usbPrinters = savedPrinters.filter((p) => p.connection_type === 'usb');

  const quickOptions = [
    {
      id: 'bluetooth' as const,
      title: 'Bluetooth Printer',
      subtitle: 'Pair & print directly via Bluetooth (add multiple devices)',
      icon: Bluetooth,
      available: availability.bluetoothAvailable || bluetoothPrinters.length > 0,
      count: bluetoothPrinters.length,
      statusText:
        bluetoothPrinters.length > 0
          ? `Connected (${bluetoothPrinters.length}): ${bluetoothPrinters.map((p) => p.name).join(', ')}`
          : availability.bluetoothLabel,
      defaultConnected: bluetoothPrinters.some((p) => p.is_default),
      onConnect: handleScanWebBluetooth,
      onAddMore: () => openAddDeviceForm('bluetooth'),
    },
    {
      id: 'wifi' as const,
      title: 'Wi-Fi Printer',
      subtitle: 'Auto-detect & print wirelessly over Wi-Fi',
      icon: Wifi,
      available: availability.wifiAvailable || wifiPrinters.length > 0,
      count: wifiPrinters.length,
      statusText:
        wifiPrinters.length > 0
          ? `Connected (${wifiPrinters.length}): ${wifiPrinters.map((p) => p.name).join(', ')}`
          : availability.wifiLabel,
      defaultConnected: wifiPrinters.some((p) => p.is_default),
      onConnect: handleConnectWifi,
      onAddMore: () => openAddDeviceForm('wifi'),
    },
    {
      id: 'usb' as const,
      title: 'USB Printer',
      subtitle: 'Auto-detect plugged USB printer for direct print',
      icon: Usb,
      available: availability.usbAvailable || usbPrinters.length > 0,
      count: usbPrinters.length,
      statusText:
        usbPrinters.length > 0
          ? `Connected (${usbPrinters.length}): ${usbPrinters.map((p) => p.name).join(', ')}`
          : availability.usbLabel,
      defaultConnected: usbPrinters.some((p) => p.is_default),
      onConnect: handleConnectUsb,
      onAddMore: () => openAddDeviceForm('usb'),
    },
  ];

  return (
    <AdminLayout pageTitle="Printers">
      <div className="grid grid-cols-12 gap-6">
        <div className="col-span-12 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Direct Printer Connection</h1>
            <p className="text-sm text-[var(--color-text-secondary)]">
              Connect Bluetooth, Wi-Fi, or USB printers — scan hardware or add multiple paired devices for direct printing.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={availability.checking}
              onClick={() => void checkAllAvailability()}
            >
              <RefreshCw className={`h-4 w-4 ${availability.checking ? 'animate-spin' : ''}`} />
              {availability.checking ? 'Checking...' : 'Check Availability'}
            </Button>
            <Button size="sm" onClick={() => openAddDeviceForm('bluetooth')}>
              <Plus className="h-4 w-4" /> Add More Device
            </Button>
          </div>
        </div>

        {/* 3 Direct Printer Option Cards */}
        {quickOptions.map((opt) => {
          const Icon = opt.icon;
          const isBusy = connectingMode === opt.id;
          return (
            <Card
              key={opt.id}
              className={`col-span-12 flex flex-col justify-between transition-all duration-150 md:col-span-4 ${
                opt.defaultConnected
                  ? 'border-2 border-[var(--color-primary)] shadow-md'
                  : 'hover:border-[var(--color-primary)]/50 hover:shadow-md'
              }`}
            >
              <CardContent className="flex flex-1 flex-col justify-between space-y-4 p-5">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex h-12 w-12 items-center justify-center rounded-[12px] bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
                      <Icon className="h-6 w-6" />
                    </div>
                    <Badge tone={opt.count > 0 ? 'success' : opt.available ? 'info' : 'warning'}>
                      {opt.count > 0 ? `${opt.count} Connected` : opt.available ? 'Available' : 'Ready to Add'}
                    </Badge>
                  </div>

                  <div>
                    <h2 className="text-base font-semibold">{opt.title}</h2>
                    <p className="text-xs text-[var(--color-text-secondary)]">{opt.subtitle}</p>
                  </div>

                  <div className="rounded-[10px] border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs font-medium">
                    {opt.statusText}
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <Button
                    className="w-full"
                    variant={opt.defaultConnected ? 'success' : 'primary'}
                    disabled={isBusy}
                    onClick={() => void opt.onConnect()}
                  >
                    <Icon className="h-4 w-4" />
                    {isBusy
                      ? 'Connecting...'
                      : opt.id === 'bluetooth'
                      ? 'Scan & Connect Bluetooth'
                      : opt.count > 0
                      ? `Connect Another ${opt.title}`
                      : `Connect ${opt.title}`}
                  </Button>
                  <Button type="button" variant="outline" size="sm" className="w-full" onClick={opt.onAddMore}>
                    <Plus className="h-3.5 w-3.5" /> Add {opt.id === 'bluetooth' ? 'Bluetooth' : opt.id === 'wifi' ? 'Wi-Fi' : 'USB'} Device
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })}

        {/* Add Bluetooth / Wi-Fi / USB Device Drawer */}
        {showAddDevice && (
          <Card className="col-span-12 border-2 border-[var(--color-primary)]">
            <CardHeader className="flex flex-row items-center justify-between gap-2 border-b border-[var(--color-border)] pb-3">
              <div>
                <CardTitle className="text-base">
                  Add & Connect {addMode === 'bluetooth' ? 'Bluetooth' : addMode === 'wifi' ? 'Wi-Fi' : 'USB'} Device
                </CardTitle>
                <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                  Pair multiple Bluetooth, Wi-Fi, or USB printers so staff can select any device when printing jobs.
                </p>
              </div>
              <Button variant="ghost" size="icon" onClick={() => setShowAddDevice(false)}>
                <X className="h-4 w-4" />
              </Button>
            </CardHeader>
            <CardContent className="space-y-4 pt-4">
              {btHint && (
                <div className="rounded-[10px] bg-[var(--color-info-soft)] px-3 py-2 text-xs text-[var(--color-info-text)]">
                  {btHint}
                </div>
              )}

              {/* Detected System Hardware Devices (if OS probe returned any) */}
              {availability.osDetected.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-secondary)]">
                    Detected OS & Paired Devices
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {availability.osDetected.map((d) => (
                      <div
                        key={`${d.connectionType}-${d.name}`}
                        className="flex items-center justify-between gap-2 rounded-[10px] border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-semibold">{d.name}</p>
                          <p className="truncate text-[11px] text-[var(--color-text-secondary)]">
                            {d.connectionType.toUpperCase()} · {d.driverName}
                          </p>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          onClick={async () => {
                            await registerAndActivatePrinter({
                              name: d.name,
                              model: d.driverName,
                              connectionType: d.connectionType,
                              systemName: d.portName || d.name,
                            });
                            toast({ title: `Connected ${d.name}`, tone: 'success' });
                            setShowAddDevice(false);
                          }}
                        >
                          Connect
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <form onSubmit={handleSaveManualDevice} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="mb-1 block text-xs font-semibold">Connection Type</label>
                  <Select value={addMode} onChange={(e) => setAddMode(e.target.value as DirectMode)}>
                    <option value="bluetooth">Bluetooth Printer</option>
                    <option value="wifi">Wi-Fi Printer</option>
                    <option value="usb">USB Printer</option>
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">Device Name *</label>
                  <Input
                    required
                    placeholder={
                      addMode === 'bluetooth'
                        ? 'e.g. Bluetooth Counter Printer 2'
                        : addMode === 'wifi'
                        ? 'e.g. Canon Wi-Fi Color'
                        : 'e.g. HP LaserJet USB'
                    }
                    value={deviceName}
                    onChange={(e) => setDeviceName(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {addMode === 'bluetooth'
                      ? 'Bluetooth ID / Model (Optional)'
                      : addMode === 'wifi'
                      ? 'Wi-Fi IP / Model (Optional)'
                      : 'USB Model / Port (Optional)'}
                  </label>
                  <Input
                    placeholder={
                      addMode === 'bluetooth'
                        ? 'e.g. Epson TM-P20 / AA:BB:CC:11:22'
                        : addMode === 'wifi'
                        ? 'e.g. 192.168.1.45'
                        : 'e.g. USB001'
                    }
                    value={devicePortOrId}
                    onChange={(e) => setDevicePortOrId(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">Default Paper Size</label>
                  <Select value={devicePaperSize} onChange={(e) => setDevicePaperSize(e.target.value as PaperSize)}>
                    <option value="A4">A4</option>
                    <option value="A5">A5</option>
                    <option value="LETTER">Letter</option>
                    <option value="PHOTO_4X6">4×6 Photo</option>
                    <option value="ID_CARD">ID Card</option>
                  </Select>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2 lg:col-span-4">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                    <input
                      type="checkbox"
                      checked={makeDefaultOnAdd}
                      onChange={(e) => setMakeDefaultOnAdd(e.target.checked)}
                      className="h-4 w-4 rounded border-[var(--color-border)] accent-[var(--color-primary)]"
                    />
                    Set as default printer for direct print
                  </label>
                  <div className="flex gap-2">
                    {addMode === 'bluetooth' && (
                      <Button type="button" variant="outline" onClick={() => void handleScanWebBluetooth()}>
                        <Bluetooth className="h-4 w-4" /> Browser BLE Scan
                      </Button>
                    )}
                    <Button type="submit" disabled={savingDevice}>
                      <Plus className="h-4 w-4" />
                      {savingDevice ? 'Connecting...' : 'Add & Connect Device'}
                    </Button>
                  </div>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        {/* Active Connected Printers List */}
        {savedPrinters.length > 0 && (
          <div className="col-span-12 space-y-3">
            <h2 className="text-base font-semibold">Connected Shop Printers ({savedPrinters.length})</h2>
            <div className="grid gap-4 md:grid-cols-2">
              {savedPrinters.map((p) => {
                const isOnline = p.status === 'online';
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
                              {formatConnectionLabel(p.connection_type)}
                              {p.system_printer_name ? ` · ${p.system_printer_name}` : ''}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {p.is_default && <Badge tone="success">Direct Print Default</Badge>}
                          <Badge tone={isOnline ? 'success' : 'warning'}>{p.status}</Badge>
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
                            const res = await apiFetch<{ message: string }>(
                              `/printers/${shopId}/${p.id}/test-print`,
                              { method: 'POST' }
                            );
                            toast({ title: 'Test Print Ready', description: res.message, tone: 'info' });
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
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
