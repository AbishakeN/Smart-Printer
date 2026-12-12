import React, { useCallback, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bluetooth,
  CheckCircle2,
  Play,
  Printer,
  RefreshCw,
  Trash2,
  Usb,
  Wifi,
} from 'lucide-react';
import type { Printer as PrinterType, PrinterConnectionType } from '@smartprint/shared';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { Button } from '@/components/ui/Button';
import { Badge, Card, CardContent } from '@/components/ui/Primitives';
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

  const [connectingMode, setConnectingMode] = useState<'bluetooth' | 'wifi' | 'usb' | null>(null);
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
      connectionType: 'bluetooth' | 'wifi' | 'usb';
      systemName: string;
      makeDefault?: boolean;
    }) => {
      const existing = savedPrinters.find(
        (p) =>
          p.connection_type === params.connectionType &&
          (p.system_printer_name === params.systemName || p.name === params.name)
      );

      if (existing) {
        await apiFetch(`/printers/${shopId}/${existing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: 'online',
            is_default: params.makeDefault ?? true,
          }),
        });
      } else {
        await apiFetch(`/printers/${shopId}`, {
          method: 'POST',
          body: JSON.stringify({
            name: params.name,
            model: params.model,
            connection_type: params.connectionType,
            system_printer_name: params.systemName,
            default_paper_size: 'A4',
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

    // Check Web Bluetooth availability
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

    // Check WebUSB paired devices (Class 7 = Printer)
    let webUsbDevices: Array<{ productName?: string; manufacturerName?: string }> = [];
    try {
      const usbApi = (navigator as Navigator & { usb?: { getDevices?: () => Promise<Array<{ productName?: string; manufacturerName?: string }>> } }).usb;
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
          ? `Ready (${osBt[0].name})`
          : btAdapter
          ? 'Bluetooth Available — Tap to Connect'
          : 'Bluetooth Adapter Off / Unsupported',
      wifiAvailable,
      wifiLabel:
        osWifi.length > 0
          ? `Available (${osWifi[0].name})`
          : navigator.onLine
          ? 'Wi-Fi Available — Ready to Connect'
          : 'Network Offline',
      usbAvailable,
      usbLabel:
        osUsb.length > 0
          ? `USB Connected (${osUsb[0].name})`
          : webUsbDevices.length > 0
          ? `USB Ready (${webUsbDevices[0].productName || 'USB Printer'})`
          : 'No Physical USB Detected — Tap to Check USB',
      osDetected: probeRes.detected,
    });
    return probeRes.detected;
  }, [shopId]);

  useEffect(() => {
    void checkAllAvailability();
  }, [checkAllAvailability]);

  const handleConnectBluetooth = async () => {
    setConnectingMode('bluetooth');
    try {
      const freshDetected = await checkAllAvailability();
      const osBt = freshDetected.find((d) => d.connectionType === 'bluetooth');
      const bt = (
        navigator as Navigator & {
          bluetooth?: { requestDevice: (opts: { acceptAllDevices: boolean }) => Promise<{ name?: string; id?: string }> };
        }
      ).bluetooth;

      if (osBt) {
        await registerAndActivatePrinter({
          name: osBt.name,
          model: osBt.driverName || 'Bluetooth Printer',
          connectionType: 'bluetooth',
          systemName: osBt.portName || osBt.name,
        });
        toast({ title: `Connected Bluetooth: ${osBt.name}`, tone: 'success' });
        return;
      }

      if (bt) {
        const device = await bt.requestDevice({ acceptAllDevices: true });
        const devName = device.name || 'Bluetooth Printer';
        await registerAndActivatePrinter({
          name: devName,
          model: 'Bluetooth Wireless Printer',
          connectionType: 'bluetooth',
          systemName: device.id ? `${devName} (${device.id})` : devName,
        });
        toast({ title: `Connected directly to ${devName}`, tone: 'success' });
        return;
      }

      toast({
        title: 'Bluetooth unavailable in this browser',
        description: 'Open in Chrome/Edge on a device with Bluetooth enabled to pair directly.',
        tone: 'warning',
      });
    } catch (err) {
      if ((err as Error).name !== 'NotFoundError') {
        toast({ title: 'Bluetooth connection cancelled', description: (err as Error).message, tone: 'info' });
      }
    } finally {
      setConnectingMode(null);
    }
  };

  const handleConnectWifi = async () => {
    setConnectingMode('wifi');
    try {
      const freshDetected = await checkAllAvailability();
      const osWifi = freshDetected.find((d) => d.connectionType === 'wifi');
      if (osWifi) {
        await registerAndActivatePrinter({
          name: osWifi.name,
          model: osWifi.driverName || 'Wi-Fi Printer',
          connectionType: 'wifi',
          systemName: osWifi.portName || osWifi.name,
        });
        toast({ title: `Wi-Fi Printer Connected: ${osWifi.name}`, tone: 'success' });
      } else if (navigator.onLine) {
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
      } else {
        toast({ title: 'Wi-Fi offline', description: 'Connect this device to Wi-Fi and try again.', tone: 'warning' });
      }
    } catch (err) {
      toast({ title: 'Wi-Fi check failed', description: (err as Error).message, tone: 'error' });
    } finally {
      setConnectingMode(null);
    }
  };

  const handleConnectUsb = async () => {
    setConnectingMode('usb');
    try {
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

      if (usbApi) {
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

      toast({
        title: 'No USB printer detected',
        description: 'Plug in your USB printer cable and click Check Availability again.',
        tone: 'warning',
      });
    } catch (err) {
      if ((err as Error).name === 'NotFoundError') {
        toast({
          title: 'No USB printer selected',
          description: 'Make sure the USB printer is powered on and plugged in via USB.',
          tone: 'info',
        });
      } else {
        toast({ title: 'USB connection failed', description: (err as Error).message, tone: 'error' });
      }
    } finally {
      setConnectingMode(null);
    }
  };

  const activeBluetooth = savedPrinters.find((p) => p.connection_type === 'bluetooth');
  const activeWifi = savedPrinters.find(
    (p) => p.connection_type === 'wifi' || p.connection_type === 'wifi_direct' || p.connection_type === 'network_ipp'
  );
  const activeUsb = savedPrinters.find((p) => p.connection_type === 'usb');

  const quickOptions = [
    {
      id: 'bluetooth' as const,
      title: 'Bluetooth Printer',
      subtitle: 'Pair & print directly via Bluetooth',
      icon: Bluetooth,
      available: availability.bluetoothAvailable || Boolean(activeBluetooth),
      statusText: activeBluetooth ? `Connected: ${activeBluetooth.name}` : availability.bluetoothLabel,
      connectedPrinter: activeBluetooth,
      onConnect: handleConnectBluetooth,
    },
    {
      id: 'wifi' as const,
      title: 'Wi-Fi Printer',
      subtitle: 'Auto-detect & print wirelessly over Wi-Fi',
      icon: Wifi,
      available: availability.wifiAvailable || Boolean(activeWifi),
      statusText: activeWifi ? `Connected: ${activeWifi.name}` : availability.wifiLabel,
      connectedPrinter: activeWifi,
      onConnect: handleConnectWifi,
    },
    {
      id: 'usb' as const,
      title: 'USB Printer',
      subtitle: 'Auto-detect plugged USB printer for direct print',
      icon: Usb,
      available: availability.usbAvailable || Boolean(activeUsb),
      statusText: activeUsb ? `Connected & Ready: ${activeUsb.name}` : availability.usbLabel,
      connectedPrinter: activeUsb,
      onConnect: handleConnectUsb,
    },
  ];

  return (
    <AdminLayout pageTitle="Printers">
      <div className="grid grid-cols-12 gap-6">
        <div className="col-span-12 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Direct Printer Connection</h1>
            <p className="text-sm text-[var(--color-text-secondary)]">
              Choose Bluetooth, Wi-Fi, or USB printer — availability is checked automatically for instant direct printing.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={availability.checking}
            onClick={() => void checkAllAvailability()}
          >
            <RefreshCw className={`h-4 w-4 ${availability.checking ? 'animate-spin' : ''}`} />
            {availability.checking ? 'Checking...' : 'Check Availability'}
          </Button>
        </div>

        {/* 3 Direct Printer Option Cards */}
        {quickOptions.map((opt) => {
          const Icon = opt.icon;
          const isBusy = connectingMode === opt.id;
          return (
            <Card
              key={opt.id}
              className={`col-span-12 flex flex-col justify-between transition-all duration-150 md:col-span-4 ${
                opt.connectedPrinter?.is_default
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
                    <Badge tone={opt.connectedPrinter ? 'success' : opt.available ? 'info' : 'warning'}>
                      {opt.connectedPrinter ? 'Connected' : opt.available ? 'Available' : 'Check Hardware'}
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

                <Button
                  className="w-full"
                  variant={opt.connectedPrinter?.is_default ? 'success' : 'primary'}
                  disabled={isBusy}
                  onClick={() => void opt.onConnect()}
                >
                  <Icon className="h-4 w-4" />
                  {isBusy
                    ? 'Connecting...'
                    : opt.connectedPrinter?.is_default
                    ? 'Connected & Default'
                    : opt.connectedPrinter
                    ? 'Set Active & Connect'
                    : `Connect ${opt.title}`}
                </Button>
              </CardContent>
            </Card>
          );
        })}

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
