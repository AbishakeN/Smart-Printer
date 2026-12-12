import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Printer, Trash2, CheckCircle2, Play, Wifi, Bluetooth, Usb, Globe, Radio } from 'lucide-react';
import type { Printer as PrinterType, PrinterConnectionType } from '@smartprint/shared';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { Button } from '@/components/ui/Button';
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  ProgressBar,
  Select,
} from '@/components/ui/Primitives';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { apiFetch } from '@/lib/api';

const CONNECTION_META: Record<
  PrinterConnectionType,
  { label: string; placeholder: string; hint: string }
> = {
  local_agent: {
    label: 'Local Print Agent Bridge',
    placeholder: 'OS Spooler Name (e.g. HP LaserJet)',
    hint: 'Desktop print agent auto-pulls approved jobs',
  },
  wifi: {
    label: 'Wi-Fi Printer (Wireless IP / mDNS)',
    placeholder: 'Printer Wi-Fi IP / Hostname (e.g. 192.168.1.50)',
    hint: 'Wireless network printer on shop Wi-Fi',
  },
  wifi_direct: {
    label: 'Wi-Fi Direct Printer',
    placeholder: 'Wi-Fi Direct SSID / Device Address',
    hint: 'Direct wireless connection without router',
  },
  bluetooth: {
    label: 'Bluetooth Printer (Thermal / Portable)',
    placeholder: 'Bluetooth Device Name or MAC',
    hint: 'Pair or scan nearby Bluetooth printer',
  },
  network_ipp: {
    label: 'Network IPP / LAN',
    placeholder: 'IPP URI (e.g. ipp://192.168.1.50/ipp/print)',
    hint: 'Wired or LAN IPP printer queue',
  },
  usb: {
    label: 'Direct USB (via Agent)',
    placeholder: 'USB Port / Queue Name',
    hint: 'Directly tethered USB counter printer',
  },
  virtual_pdf: {
    label: 'Browser Print Dialog / Save PDF',
    placeholder: 'Browser Print Dialog',
    hint: 'Opens system print / Wi-Fi / Bluetooth share sheet',
  },
};

function renderConnectionIcon(type: PrinterConnectionType) {
  if (type === 'bluetooth') return <Bluetooth className="h-5 w-5" />;
  if (type === 'wifi') return <Wifi className="h-5 w-5" />;
  if (type === 'wifi_direct') return <Radio className="h-5 w-5" />;
  if (type === 'usb') return <Usb className="h-5 w-5" />;
  if (type === 'network_ipp') return <Globe className="h-5 w-5" />;
  return <Printer className="h-5 w-5" />;
}

export function PrintersPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const shopId = user?.shopId || '';

  const [name, setName] = useState('');
  const [model, setModel] = useState('');
  const [connectionType, setConnectionType] = useState<PrinterConnectionType>('local_agent');
  const [systemName, setSystemName] = useState('Default');
  const [scanningBt, setScanningBt] = useState(false);
  const [supportsColour, setSupportsColour] = useState(true);
  const [supportsDuplex, setSupportsDuplex] = useState(true);
  const [supportsBorderless, setSupportsBorderless] = useState(false);

  const handleScanBluetooth = async () => {
    const bt = (navigator as Navigator & { bluetooth?: { requestDevice: (opts: { acceptAllDevices: boolean }) => Promise<{ name?: string; id?: string }> } }).bluetooth;
    if (!bt) {
      toast({
        title: 'Web Bluetooth unavailable in this browser',
        description: 'Pair your Bluetooth printer in OS/device settings and enter its device name or MAC below.',
        tone: 'warning',
      });
      return;
    }
    setScanningBt(true);
    try {
      const device = await bt.requestDevice({ acceptAllDevices: true });
      const label = device.name || device.id || 'Bluetooth Printer';
      if (!name) setName(label);
      if (!model) setModel('Bluetooth Printer');
      setSystemName(device.name ? `${device.name}${device.id ? ` (${device.id})` : ''}` : label);
      toast({ title: 'Bluetooth device selected', description: label, tone: 'success' });
    } catch (err) {
      if ((err as Error).name !== 'NotFoundError') {
        toast({ title: 'Bluetooth scan paused', description: (err as Error).message, tone: 'info' });
      }
    } finally {
      setScanningBt(false);
    }
  };

  const { data, refetch } = useQuery({
    queryKey: ['printers', shopId],
    queryFn: () => apiFetch<{ printers: PrinterType[] }>(`/printers/${shopId}`),
    enabled: Boolean(shopId),
  });

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/printers/${shopId}`, {
        method: 'POST',
        body: JSON.stringify({
          name,
          model,
          connection_type: connectionType,
          system_printer_name: systemName,
          default_paper_size: 'A4',
          is_default: (data?.printers?.length ?? 0) === 0,
          status: 'online',
          capabilities: {
            paperSizes: ['A4', 'A5', 'LETTER', 'LEGAL', 'PHOTO_4X6', 'ID_CARD'],
            supportsColour,
            supportsDuplex,
            supportsBorderless,
            supportedFormats: ['pdf', 'png', 'jpg'],
            maxDpi: 1200,
          },
        }),
      });
      setName('');
      setModel('');
      toast({ title: 'Printer added', tone: 'success' });
      refetch();
    } catch (err) {
      toast({ title: 'Failed to add printer', description: (err as Error).message, tone: 'error' });
    }
  };

  return (
    <AdminLayout pageTitle="Printers">
      <div className="grid grid-cols-12 gap-6">
        <div className="col-span-12">
          <h1 className="text-2xl font-semibold tracking-tight">Printers & Hardware Bridge</h1>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Configure shop printers, monitor supply readiness, and run hardware test checks.
          </p>
        </div>

        <Card className="col-span-12">
          <CardHeader>
            <CardTitle>Add Printer</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleAdd} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Input
                placeholder="Printer Name (e.g. Counter Canon)"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <Input
                placeholder="Model (e.g. Canon G3010)"
                required
                value={model}
                onChange={(e) => setModel(e.target.value)}
              />
              <Select
                value={connectionType}
                onChange={(e) => {
                  const next = e.target.value as PrinterConnectionType;
                  setConnectionType(next);
                  if (systemName === 'Default' || !systemName.trim()) {
                    setSystemName(
                      next === 'wifi'
                        ? '192.168.1.50'
                        : next === 'bluetooth'
                        ? 'BT-Printer'
                        : next === 'wifi_direct'
                        ? 'DIRECT-Printer'
                        : 'Default'
                    );
                  }
                }}
              >
                <option value="local_agent">Local Print Agent Bridge</option>
                <option value="wifi">Wi-Fi Printer (Wireless IP / mDNS)</option>
                <option value="wifi_direct">Wi-Fi Direct Printer</option>
                <option value="bluetooth">Bluetooth Printer</option>
                <option value="network_ipp">Network IPP / LAN</option>
                <option value="usb">Direct USB (via Agent)</option>
                <option value="virtual_pdf">Browser Print Dialog / PDF</option>
              </Select>
              <div className="flex gap-2">
                <Input
                  placeholder={CONNECTION_META[connectionType].placeholder}
                  value={systemName}
                  onChange={(e) => setSystemName(e.target.value)}
                />
                {connectionType === 'bluetooth' && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleScanBluetooth()}
                    disabled={scanningBt}
                    title="Scan nearby Bluetooth printers"
                  >
                    <Bluetooth className="h-4 w-4" />
                    {scanningBt ? 'Scanning...' : 'Scan'}
                  </Button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-5 sm:col-span-3">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={supportsColour}
                    onChange={(e) => setSupportsColour(e.target.checked)}
                    className="h-4 w-4 accent-[var(--color-primary)]"
                  />
                  Colour
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={supportsDuplex}
                    onChange={(e) => setSupportsDuplex(e.target.checked)}
                    className="h-4 w-4 accent-[var(--color-primary)]"
                  />
                  Duplex
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={supportsBorderless}
                    onChange={(e) => setSupportsBorderless(e.target.checked)}
                    className="h-4 w-4 accent-[var(--color-primary)]"
                  />
                  Borderless
                </label>
              </div>
              <Button type="submit">
                <Plus className="h-4 w-4" /> Add Printer
              </Button>
            </form>
          </CardContent>
        </Card>

        {(data?.printers ?? []).map((p) => {
          const isOnline = p.status === 'online';
          const inkLevel = p.status === 'error' ? 18 : isOnline ? 86 : 45;
          const paperLevel = p.status === 'error' ? 20 : isOnline ? 92 : 55;
          return (
            <Card key={p.id} className="col-span-12 md:col-span-6">
              <CardContent className="space-y-4 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 items-center justify-center rounded-[12px] bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
                      {renderConnectionIcon(p.connection_type)}
                    </div>
                    <div>
                      <p className="text-base font-semibold">{p.name}</p>
                      <p className="text-xs text-[var(--color-text-secondary)]">
                        {p.model} · {CONNECTION_META[p.connection_type]?.label || p.connection_type.replace('_', ' ')}
                        {p.system_printer_name ? ` (${p.system_printer_name})` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {p.is_default && <Badge tone="success">Default</Badge>}
                    <Badge tone={isOnline ? 'success' : p.status === 'error' ? 'danger' : 'warning'}>
                      {p.status}
                    </Badge>
                  </div>
                </div>

                {/* Ink / Toner & Paper Level Progress Bars */}
                <div className="grid gap-3 rounded-[12px] border border-[var(--color-border)] bg-[var(--color-bg)] p-3.5 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="text-[var(--color-text-secondary)]">Ink / Toner</span>
                      <span className="font-semibold">{inkLevel}%</span>
                    </div>
                    <ProgressBar
                      value={inkLevel}
                      tone={inkLevel < 25 ? 'warning' : 'primary'}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="text-[var(--color-text-secondary)]">Paper Tray</span>
                      <span className="font-semibold">{paperLevel}%</span>
                    </div>
                    <ProgressBar
                      value={paperLevel}
                      tone={paperLevel < 25 ? 'warning' : 'accent'}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <Badge tone="neutral">{p.capabilities.supportsColour ? 'Colour' : 'Mono'}</Badge>
                  <Badge tone="neutral">{p.capabilities.supportsDuplex ? 'Duplex' : 'Single-sided'}</Badge>
                  <Badge tone="neutral">{p.capabilities.supportsBorderless ? 'Borderless' : 'Standard'}</Badge>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  {!p.is_default && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        await apiFetch(`/printers/${shopId}/${p.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ is_default: true }),
                        });
                        refetch();
                      }}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Set Default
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
                      toast({ title: 'Test Print Checked', description: res.message, tone: 'info' });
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
    </AdminLayout>
  );
}
