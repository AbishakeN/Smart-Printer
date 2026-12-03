import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Download, Printer, RefreshCw, Plus, QrCode, UserCheck } from 'lucide-react';
import type { Printer as PrinterType, Shop, ShopQrCode } from '@smartprint/shared';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { Button } from '@/components/ui/Button';
import { Badge, Card, CardContent, CardHeader, CardTitle, Input, Select } from '@/components/ui/Primitives';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { apiFetch, getAccessToken, getApiBaseUrl } from '@/lib/api';

interface QrItem extends ShopQrCode {
  pngDataUrl: string;
  svgString: string;
}

export function QrManagementPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const isSuperAdmin = user?.role === 'super_admin';
  const [selectedShopId, setSelectedShopId] = useState('');
  const shopId = (isSuperAdmin && selectedShopId) || user?.shopId || '';

  const [shopName, setShopName] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [welcome, setWelcome] = useState('');
  const [instructions, setInstructions] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newBranch, setNewBranch] = useState('');
  const [newPrinterId, setNewPrinterId] = useState('');
  const [regeneratingId, setRegeneratingId] = useState<string | null>(null);
  const [creatingLoginQr, setCreatingLoginQr] = useState(false);

  const { data: allShopsData } = useQuery({
    queryKey: ['super-admin-shops-qr'],
    queryFn: () => apiFetch<{ shops: Shop[] }>('/super-admin/shops'),
    enabled: isSuperAdmin,
  });

  const { data, refetch } = useQuery({
    queryKey: ['shop-qr', shopId],
    queryFn: () => apiFetch<{ shop: Shop; qrCodes: QrItem[] }>(`/shops/${shopId}/qr`),
    enabled: Boolean(shopId),
  });

  const { data: printersData } = useQuery({
    queryKey: ['printers', shopId],
    queryFn: () => apiFetch<{ printers: PrinterType[] }>(`/printers/${shopId}`),
    enabled: Boolean(shopId),
  });

  useEffect(() => {
    if (!data?.shop) return;
    setShopName(data.shop.name);
    setLogoUrl(data.shop.logo_url || '');
    setWelcome(data.shop.welcome_message);
    setInstructions(data.shop.instructions);
  }, [data?.shop?.id, data?.shop?.name]);

  const shop = data?.shop;
  const qrCodes = data?.qrCodes ?? [];
  const primaryQr = qrCodes.find((q) => q.is_primary) ?? qrCodes[0];

  const regenerateQrCode = async (qrId: string) => {
    setRegeneratingId(qrId);
    try {
      const res = await apiFetch<{ qrCode: QrItem }>(`/shops/${shopId}/qr/${qrId}`, {
        method: 'PATCH',
        body: JSON.stringify({ regenerate: true }),
      });
      queryClient.setQueryData<{ shop: Shop; qrCodes: QrItem[] } | undefined>(
        ['shop-qr', shopId],
        (prev) =>
          prev
            ? {
                ...prev,
                qrCodes: prev.qrCodes.map((item) => (item.id === qrId ? res.qrCode : item)),
              }
            : prev
      );
      await queryClient.invalidateQueries({ queryKey: ['kiosk-default'] });
      await refetch();
      toast({
        title: 'QR Code regenerated',
        description: `New token: ${res.qrCode.token.slice(0, 10)}... (old QR invalidated)`,
        tone: 'success',
      });
    } catch (err) {
      toast({ title: 'Failed to regenerate QR', description: (err as Error).message, tone: 'error' });
    } finally {
      setRegeneratingId(null);
    }
  };

  const generateLoginQr = async () => {
    if (!shopId || !user) return;
    setCreatingLoginQr(true);
    try {
      const loginBranch = `Login: ${user.email}`;
      const existingPersonal = qrCodes.find((q) => q.branch_name === loginBranch);
      if (existingPersonal) {
        await regenerateQrCode(existingPersonal.id);
        return;
      }
      await apiFetch(`/shops/${shopId}/qr`, {
        method: 'POST',
        body: JSON.stringify({
          label: `${user.name} — Counter QR`,
          branch_name: loginBranch,
          printer_id: null,
          is_primary: false,
        }),
      });
      await refetch();
      toast({
        title: `Unique QR created for ${user.name}`,
        tone: 'success',
      });
    } catch (err) {
      toast({ title: 'Failed to create login QR', description: (err as Error).message, tone: 'error' });
    } finally {
      setCreatingLoginQr(false);
    }
  };

  const downloadAuthenticated = async (qrId: string, format: 'png' | 'svg' | 'pdf') => {
    const token = await getAccessToken();
    const res = await fetch(`${getApiBaseUrl()}/shops/${shopId}/qr/${qrId}/download?format=${format}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      toast({ title: 'Download failed', tone: 'error' });
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${shop?.public_slug || 'shop'}-qr.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const saveBranding = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/shops/${shopId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: shopName,
          logo_url: logoUrl.trim() || null,
          welcome_message: welcome,
          instructions,
        }),
      });
      toast({ title: 'Shop branding & QR instructions updated', tone: 'success' });
      refetch();
    } catch (err) {
      toast({ title: 'Failed to save branding', description: (err as Error).message, tone: 'error' });
    }
  };

  const toggleGlobalQr = async () => {
    if (!shop) return;
    try {
      await apiFetch(`/shops/${shopId}`, {
        method: 'PATCH',
        body: JSON.stringify({ qr_enabled: !shop.qr_enabled }),
      });
      toast({
        title: !shop.qr_enabled ? 'QR Access Enabled' : 'QR Access Disabled',
        tone: 'info',
      });
      refetch();
    } catch (err) {
      toast({ title: 'Failed to toggle QR access', description: (err as Error).message, tone: 'error' });
    }
  };

  return (
    <AdminLayout pageTitle="QR Code Management">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">QR Code Management</h1>
            <p className="text-sm text-[var(--color-text-secondary)]">
              Logged in as <strong className="text-[var(--color-text-primary)]">{user?.name}</strong> · Active Shop:{' '}
              <strong className="text-[var(--color-text-primary)]">{shop?.name || '...'}</strong>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isSuperAdmin && (allShopsData?.shops?.length ?? 0) > 0 && (
              <div className="w-52">
                <Select
                  className="h-10 text-xs"
                  aria-label="Select shop for QR management"
                  value={shopId}
                  onChange={(e) => setSelectedShopId(e.target.value)}
                >
                  {(allShopsData?.shops ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} (/{s.public_slug})
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <Button
              variant="secondary"
              onClick={generateLoginQr}
              disabled={creatingLoginQr || !shopId}
            >
              <UserCheck className="h-4 w-4" />
              {creatingLoginQr ? 'Generating...' : 'My Login QR'}
            </Button>
            {shop && (
              <Button
                variant={shop.qr_enabled ? 'secondary' : 'success'}
                onClick={toggleGlobalQr}
              >
                {shop.qr_enabled ? 'Disable QR Access' : 'Enable QR Access'}
              </Button>
            )}
          </div>
        </div>

        {/* Large Primary QR Display */}
        {primaryQr && (
          <Card className="overflow-hidden">
            <CardContent className="grid items-center gap-6 p-6 lg:grid-cols-[300px_1fr]">
              <div className="rounded-[14px] border border-[var(--color-border)] bg-white p-4 text-center shadow-sm">
                <img
                  key={primaryQr.token}
                  src={primaryQr.pngDataUrl}
                  alt={primaryQr.label}
                  className="mx-auto h-60 w-60"
                />
                <div className="mt-2 flex items-center justify-center gap-2">
                  <Badge tone={shop?.qr_enabled && primaryQr.enabled ? 'success' : 'danger'}>
                    {shop?.qr_enabled && primaryQr.enabled ? 'Active & Scannable' : 'Disabled'}
                  </Badge>
                  <Badge tone="neutral" className="font-mono">
                    #{primaryQr.token.slice(0, 8)}
                  </Badge>
                </div>
              </div>

              <div className="space-y-4">
                <div>
                  <h2 className="text-xl font-semibold">{primaryQr.label}</h2>
                  <p className="mt-2 break-all rounded-[10px] border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 font-mono text-xs text-[var(--color-text-secondary)]">
                    {primaryQr.target_url}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      navigator.clipboard.writeText(primaryQr.target_url);
                      toast({ title: 'QR URL copied to clipboard', tone: 'success' });
                    }}
                  >
                    <Copy className="h-4 w-4" /> Copy QR URL
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => downloadAuthenticated(primaryQr.id, 'png')}>
                    <Download className="h-4 w-4" /> PNG
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => downloadAuthenticated(primaryQr.id, 'svg')}>
                    <Download className="h-4 w-4" /> SVG
                  </Button>
                  <Button variant="primary" size="sm" onClick={() => downloadAuthenticated(primaryQr.id, 'pdf')}>
                    <Printer className="h-4 w-4" /> Download Print Poster PDF
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => window.print()}
                  >
                    <Printer className="h-4 w-4" /> Print Page
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={regeneratingId === primaryQr.id}
                    onClick={() => regenerateQrCode(primaryQr.id)}
                  >
                    <RefreshCw
                      className={`h-4 w-4 ${regeneratingId === primaryQr.id ? 'animate-spin' : ''}`}
                    />
                    {regeneratingId === primaryQr.id ? 'Regenerating...' : 'Regenerate QR'}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Configure Branding & Instructions */}
        <Card>
          <CardHeader>
            <CardTitle>Shop Branding & Instructions</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={saveBranding} className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold">Shop Name</label>
                <Input value={shopName} onChange={(e) => setShopName(e.target.value)} required />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold">Logo URL (Optional)</label>
                <Input value={logoUrl} onChange={(e) => setLogoUrl(e.target.value)} placeholder="https://..." />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-semibold">Welcome Message</label>
                <Input value={welcome} onChange={(e) => setWelcome(e.target.value)} />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-semibold">Printing Instructions</label>
                <Input value={instructions} onChange={(e) => setInstructions(e.target.value)} />
              </div>
              <div>
                <Button type="submit">Save Branding</Button>
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Branch / Printer Specific QRs */}
        <Card>
          <CardHeader>
            <CardTitle>Branch & Printer QR Codes</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await apiFetch(`/shops/${shopId}/qr`, {
                    method: 'POST',
                    body: JSON.stringify({
                      label: newLabel,
                      branch_name: newBranch || null,
                      printer_id: newPrinterId || null,
                      is_primary: false,
                    }),
                  });
                  setNewLabel('');
                  setNewBranch('');
                  toast({ title: 'Branch/Printer QR created', tone: 'success' });
                  refetch();
                } catch (err) {
                  toast({ title: 'Failed to create QR code', description: (err as Error).message, tone: 'error' });
                }
              }}
              className="grid gap-3 sm:grid-cols-4"
            >
              <Input placeholder="QR Label (e.g. Color Counter)" required value={newLabel} onChange={(e) => setNewLabel(e.target.value)} />
              <Input placeholder="Branch Name (Optional)" value={newBranch} onChange={(e) => setNewBranch(e.target.value)} />
              <Select value={newPrinterId} onChange={(e) => setNewPrinterId(e.target.value)}>
                <option value="">Any Shop Printer</option>
                {(printersData?.printers ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
              <Button type="submit">
                <Plus className="h-4 w-4" /> Create QR Code
              </Button>
            </form>

            <div className="grid gap-3 sm:grid-cols-2">
              {qrCodes.map((qr) => (
                <div key={qr.id} className="flex items-center justify-between gap-3 rounded-[12px] border border-[var(--color-border)] bg-[var(--color-bg)] p-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <img
                      key={qr.token}
                      src={qr.pngDataUrl}
                      alt={qr.label}
                      className="h-14 w-14 rounded-lg border border-[var(--color-border)] bg-white p-1"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold">{qr.label}</p>
                      <p className="truncate text-[11px] text-[var(--color-text-secondary)]">
                        {qr.branch_name || 'Main Branch'} · #{qr.token.slice(0, 8)} · {qr.enabled ? 'Enabled' : 'Disabled'}
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      title="Regenerate this QR"
                      disabled={regeneratingId === qr.id}
                      onClick={() => regenerateQrCode(qr.id)}
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${regeneratingId === qr.id ? 'animate-spin' : ''}`}
                      />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      title="Copy QR URL"
                      onClick={() => {
                        navigator.clipboard.writeText(qr.target_url);
                        toast({ title: 'QR URL copied', tone: 'success' });
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        try {
                          await apiFetch(`/shops/${shopId}/qr/${qr.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ enabled: !qr.enabled }),
                          });
                          refetch();
                        } catch (err) {
                          toast({ title: 'Update failed', description: (err as Error).message, tone: 'error' });
                        }
                      }}
                    >
                      {qr.enabled ? 'Disable' : 'Enable'}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => downloadAuthenticated(qr.id, 'pdf')}>
                      <QrCode className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </AdminLayout>
  );
}
