import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Trash2, Shield, SunMoon } from 'lucide-react';
import type { Shop } from '@smartprint/shared';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { Button } from '@/components/ui/Button';
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Switch,
} from '@/components/ui/Primitives';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/hooks/useTheme';
import { useToast } from '@/hooks/useToast';
import { apiFetch } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

export function SettingsPage() {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { toast } = useToast();
  const shopId = user?.shopId || '';
  const [retentionDays, setRetentionDays] = useState(7);

  const { data: caps } = useQuery({
    queryKey: ['capabilities'],
    queryFn: () =>
      apiFetch<{ libreOfficeAvailable: boolean; sharpAvailable: boolean; pdfLibAvailable: boolean }>(
        '/admin/capabilities'
      ),
  });

  const { data: auditData } = useQuery({
    queryKey: ['audit-logs', shopId],
    queryFn: () =>
      apiFetch<{
        logs: Array<{
          id: string;
          action: string;
          actor_role: string;
          created_at: string;
          target_type: string;
        }>;
      }>(`/admin/audit/${shopId}`),
    enabled: Boolean(shopId),
  });

  const { data: shopData, refetch: refetchShop } = useQuery({
    queryKey: ['shop-qr', shopId],
    queryFn: () => apiFetch<{ shop: Shop }>(`/shops/${shopId}/qr`),
    enabled: Boolean(shopId),
  });

  useEffect(() => {
    if (shopData?.shop?.retention_days) {
      setRetentionDays(shopData.shop.retention_days);
    }
  }, [shopData?.shop?.retention_days]);

  return (
    <AdminLayout pageTitle="Settings">
      <div className="grid grid-cols-12 gap-6">
        <div className="col-span-12">
          <h1 className="text-2xl font-semibold tracking-tight">Privacy, Appearance & System Settings</h1>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Manage appearance preferences, document retention policies, and security audit logs.
          </p>
        </div>

        {/* Appearance Card */}
        <Card className="col-span-12">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <SunMoon className="h-4 w-4 text-[var(--color-primary)]" /> Appearance & Theme
            </CardTitle>
          </CardHeader>
          <CardContent className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium">Dark Mode</p>
              <p className="text-xs text-[var(--color-text-secondary)]">
                Switches the interface between light and dark theme and saves your choice.
              </p>
            </div>
            <Switch checked={theme === 'dark'} onChange={toggleTheme} label="Toggle dark mode" />
          </CardContent>
        </Card>

        {/* Retention Policy */}
        <Card className="col-span-12 lg:col-span-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-[var(--color-success)]" /> Document Retention Policy
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            <p className="text-[var(--color-text-secondary)]">
              Current retention:{' '}
              <strong className="text-[var(--color-text-primary)]">
                {shopData?.shop?.retention_days ?? retentionDays} days
              </strong>
              . Expired customer documents are purged from private storage automatically.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-28">
                <Input
                  type="number"
                  min={1}
                  max={90}
                  value={retentionDays}
                  onChange={(e) => setRetentionDays(Number(e.target.value) || 7)}
                />
              </div>
              <Button
                onClick={async () => {
                  try {
                    await apiFetch(`/shops/${shopId}`, {
                      method: 'PATCH',
                      body: JSON.stringify({ retention_days: retentionDays }),
                    });
                    await refetchShop();
                    toast({ title: 'Retention period updated', tone: 'success' });
                  } catch (err) {
                    toast({ title: 'Update failed', description: (err as Error).message, tone: 'error' });
                  }
                }}
              >
                Save Days
              </Button>
              <Button
                variant="danger"
                onClick={async () => {
                  try {
                    const res = await apiFetch<{ purgedJobs: number; deletedFiles: number }>(
                      '/admin/retention/purge',
                      { method: 'POST' }
                    );
                    toast({
                      title: 'Purge Complete',
                      description: `Purged ${res.purgedJobs} expired job(s), ${res.deletedFiles} file(s).`,
                      tone: 'info',
                    });
                  } catch (err) {
                    toast({ title: 'Purge failed', description: (err as Error).message, tone: 'error' });
                  }
                }}
              >
                <Trash2 className="h-3.5 w-3.5" /> Purge Expired Now
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Conversion Engine */}
        <Card className="col-span-12 lg:col-span-6">
          <CardHeader>
            <CardTitle>Document Conversion Engine Status</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span>Sharp High-Speed Image Processor</span>
              <Badge tone={caps?.sharpAvailable ? 'success' : 'danger'}>
                {caps?.sharpAvailable ? 'Active' : 'Missing'}
              </Badge>
            </div>
            <div className="flex items-center justify-between">
              <span>pdf-lib Sheet & PDF Assembler</span>
              <Badge tone={caps?.pdfLibAvailable ? 'success' : 'danger'}>
                {caps?.pdfLibAvailable ? 'Active' : 'Missing'}
              </Badge>
            </div>
            <div className="flex items-center justify-between">
              <span>LibreOffice Headless (.doc/.ppt/.odt)</span>
              <Badge tone={caps?.libreOfficeAvailable ? 'success' : 'warning'}>
                {caps?.libreOfficeAvailable ? 'Installed' : 'Fallback Active'}
              </Badge>
            </div>
          </CardContent>
        </Card>

        {/* Audit Logs */}
        <Card className="col-span-12 overflow-hidden">
          <CardHeader className="border-b border-[var(--color-border)] pb-3">
            <CardTitle>Security Audit Log</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="max-h-96 overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] font-semibold uppercase text-[var(--color-text-secondary)]">
                  <tr>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Target</th>
                    <th className="px-4 py-3">Actor</th>
                    <th className="px-4 py-3 text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {(auditData?.logs ?? []).slice(0, 25).map((log) => (
                    <tr key={log.id} className="even:bg-[var(--color-surface-subtle)]/40">
                      <td className="px-4 py-3 font-mono font-semibold">{log.action}</td>
                      <td className="px-4 py-3 text-[var(--color-text-secondary)]">{log.target_type}</td>
                      <td className="px-4 py-3 capitalize">{log.actor_role.replace('_', ' ')}</td>
                      <td className="px-4 py-3 text-right text-[var(--color-text-secondary)]">
                        {formatDateTime(log.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>
    </AdminLayout>
  );
}
