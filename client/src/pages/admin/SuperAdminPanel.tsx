import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Building2,
  Database,
  HardDrive,
  Plus,
  QrCode,
  ShieldCheck,
  Users,
  Activity,
  ExternalLink,
  Copy,
  Trash2,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import type { Profile, Shop, UserRole } from '@smartprint/shared';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { Button } from '@/components/ui/Button';
import { Badge, Card, CardContent, CardHeader, CardTitle, Input, Select } from '@/components/ui/Primitives';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { apiFetch } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

interface OverviewResponse {
  infrastructure: {
    databaseEngine: 'cloudflare_d1' | 'supabase' | 'local_json';
    storageEngine: 'cloudflare_r2' | 'supabase_storage' | 'local_disk';
    cloudflareD1Configured: boolean;
    cloudflareR2Configured: boolean;
    supabaseConfigured: boolean;
    cloudflareD1Health: { ok: boolean; latencyMs: number; error?: string } | null;
  };
  metrics: {
    totalShops: number;
    activeShops: number;
    totalUsers: number;
    totalAdmins: number;
    totalJobs: number;
    pendingJobs: number;
    completedJobs: number;
  };
}

interface ShopRow extends Shop {
  stats: {
    totalJobs: number;
    pendingJobs: number;
    printersCount: number;
    staffCount: number;
  };
  primaryQrUrl: string;
}

interface GlobalUserRow extends Profile {
  shop_name: string;
  can_print_approved?: boolean;
}

export function SuperAdminPanel() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [tab, setTab] = useState<'overview' | 'shops' | 'users' | 'audit'>('overview');

  // Create shop form
  const [shopName, setShopName] = useState('');
  const [shopSlug, setShopSlug] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [creatingShop, setCreatingShop] = useState(false);

  // Create global user form
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState<'admin' | 'staff' | 'super_admin'>('admin');
  const [newUserShopId, setNewUserShopId] = useState('');

  const { data: overview, refetch: refetchOverview } = useQuery({
    queryKey: ['super-admin-overview'],
    queryFn: () => apiFetch<OverviewResponse>('/super-admin/overview'),
  });

  const { data: shopsData, refetch: refetchShops } = useQuery({
    queryKey: ['super-admin-shops'],
    queryFn: () => apiFetch<{ shops: ShopRow[] }>('/super-admin/shops'),
  });

  const { data: usersData, refetch: refetchUsers } = useQuery({
    queryKey: ['super-admin-users'],
    queryFn: () => apiFetch<{ users: GlobalUserRow[]; shops: Shop[] }>('/super-admin/users'),
  });

  const { data: auditData } = useQuery({
    queryKey: ['super-admin-audit'],
    queryFn: () =>
      apiFetch<{
        logs: Array<{
          id: string;
          action: string;
          actor_role: string;
          target_type: string;
          shop_id: string | null;
          created_at: string;
        }>;
      }>('/super-admin/audit'),
    enabled: tab === 'audit',
  });

  const handleCreateShop = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingShop(true);
    try {
      await apiFetch('/super-admin/shops', {
        method: 'POST',
        body: JSON.stringify({
          name: shopName,
          public_slug: shopSlug.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
          adminEmail: adminEmail.trim() || undefined,
          adminPassword: adminPassword.trim() || undefined,
        }),
      });
      setShopName('');
      setShopSlug('');
      setAdminEmail('');
      setAdminPassword('');
      toast({ title: 'Print shop created with QR & 10 default services', tone: 'success' });
      refetchShops();
      refetchOverview();
      refetchUsers();
    } catch (err) {
      toast({ title: 'Failed to create shop', description: (err as Error).message, tone: 'error' });
    } finally {
      setCreatingShop(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetShopId = newUserShopId || shopsData?.shops[0]?.id || user?.shopId || '';
    if (!targetShopId) {
      toast({ title: 'Select a shop first', tone: 'warning' });
      return;
    }
    try {
      await apiFetch('/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: newUserName,
          email: newUserEmail,
          password: newUserPassword,
          role: newUserRole,
          shopId: targetShopId,
        }),
      });
      setNewUserName('');
      setNewUserEmail('');
      setNewUserPassword('');
      toast({ title: 'Operator created', tone: 'success' });
      refetchUsers();
      refetchOverview();
    } catch (err) {
      toast({ title: 'Failed to create user', description: (err as Error).message, tone: 'error' });
    }
  };

  const infra = overview?.infrastructure;
  const metrics = overview?.metrics;

  const dbLabelMap = {
    cloudflare_d1: 'Cloudflare D1 (SQLite Edge SQL)',
    supabase: 'Supabase PostgreSQL',
    local_json: 'Local Persistent DB (Fallback)',
  };
  const storageLabelMap = {
    cloudflare_r2: 'Cloudflare R2 Private Bucket',
    supabase_storage: 'Supabase Private Storage',
    local_disk: 'Local Private Disk Storage',
  };

  return (
    <AdminLayout pageTitle="Super Admin Panel">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-6 w-6 text-[var(--color-primary)]" />
              <h1 className="text-2xl font-semibold tracking-tight">Super Admin Control Panel</h1>
            </div>
            <p className="text-sm text-[var(--color-text-secondary)]">
              Multi-shop governance, Cloudflare D1/R2 database status, global admins, and platform audit logs.
            </p>
          </div>
          {infra && (
            <Badge tone={infra.databaseEngine === 'cloudflare_d1' ? 'success' : 'info'}>
              <Database className="h-3.5 w-3.5" /> {dbLabelMap[infra.databaseEngine]}
            </Badge>
          )}
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-1.5 rounded-[14px] border border-[var(--color-border)] bg-[var(--color-surface)] p-2">
          {[
            { id: 'overview', label: 'Platform Overview', icon: Activity },
            { id: 'shops', label: `Print Shops (${shopsData?.shops.length ?? 0})`, icon: Building2 },
            { id: 'users', label: `Global Users (${usersData?.users.length ?? 0})`, icon: Users },
            { id: 'audit', label: 'Global Audit Log', icon: ShieldCheck },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <Button
                key={item.id}
                variant={tab === item.id ? 'primary' : 'ghost'}
                size="sm"
                onClick={() => setTab(item.id as typeof tab)}
              >
                <Icon className="h-4 w-4" /> {item.label}
              </Button>
            );
          })}
        </div>

        {/* OVERVIEW TAB */}
        {tab === 'overview' && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
              {[
                { label: 'Total Shops', value: metrics?.totalShops ?? 0 },
                { label: 'Active Shops', value: metrics?.activeShops ?? 0 },
                { label: 'Total Users', value: metrics?.totalUsers ?? 0 },
                { label: 'Admins', value: metrics?.totalAdmins ?? 0 },
                { label: 'All Print Jobs', value: metrics?.totalJobs ?? 0 },
                { label: 'Pending Review', value: metrics?.pendingJobs ?? 0 },
                { label: 'Completed', value: metrics?.completedJobs ?? 0 },
              ].map((k) => (
                <Card key={k.label}>
                  <CardContent className="p-4">
                    <p className="text-xs font-medium text-[var(--color-text-secondary)]">{k.label}</p>
                    <p className="mt-1 text-2xl font-semibold">{k.value}</p>
                  </CardContent>
                </Card>
              ))}
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <Database className="h-4 w-4 text-[var(--color-primary)]" /> Database Provider Status
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="flex items-center justify-between rounded-[12px] bg-[var(--color-bg)] p-3">
                    <span className="font-semibold">Active Engine</span>
                    <Badge tone="info">
                      {infra ? dbLabelMap[infra.databaseEngine] : 'Loading...'}
                    </Badge>
                  </div>

                  <div className="flex items-center justify-between">
                    <span>Cloudflare D1 Configured</span>
                    {infra?.cloudflareD1Configured ? (
                      <Badge tone="success">
                        <CheckCircle2 className="h-3 w-3" /> Configured
                      </Badge>
                    ) : (
                      <Badge tone="neutral">
                        <XCircle className="h-3 w-3" /> Not Set in .env
                      </Badge>
                    )}
                  </div>

                  {infra?.cloudflareD1Health && (
                    <div className="flex items-center justify-between">
                      <span>Cloudflare D1 Live Ping</span>
                      <Badge tone={infra.cloudflareD1Health.ok ? 'success' : 'danger'}>
                        {infra.cloudflareD1Health.ok
                          ? `Connected (${infra.cloudflareD1Health.latencyMs}ms)`
                          : infra.cloudflareD1Health.error || 'Failed'}
                      </Badge>
                    </div>
                  )}

                  <div className="flex items-center justify-between">
                    <span>Supabase PostgreSQL Configured</span>
                    <Badge tone={infra?.supabaseConfigured ? 'success' : 'neutral'}>
                      {infra?.supabaseConfigured ? 'Configured' : 'Not Set'}
                    </Badge>
                  </div>

                  <p className="rounded-[12px] border border-[var(--color-border)] bg-[var(--color-bg)] p-3 text-xs text-[var(--color-text-secondary)]">
                    To connect <strong className="text-[var(--color-text-primary)]">Cloudflare D1</strong>, set{' '}
                    <code>CLOUDFLARE_ACCOUNT_ID</code>, <code>CLOUDFLARE_D1_DATABASE_ID</code>, and{' '}
                    <code>CLOUDFLARE_API_TOKEN</code> in <code>.env</code>, then run{' '}
                    <code>npm run d1:migrate</code> and <code>npm run bootstrap:admin</code>.
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <HardDrive className="h-4 w-4 text-[var(--color-primary)]" /> Document Storage Status
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="flex items-center justify-between rounded-[12px] bg-[var(--color-bg)] p-3">
                    <span className="font-semibold">Active Storage</span>
                    <Badge tone="info">
                      {infra ? storageLabelMap[infra.storageEngine] : 'Loading...'}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Cloudflare R2 Private Bucket</span>
                    <Badge tone={infra?.cloudflareR2Configured ? 'success' : 'neutral'}>
                      {infra?.cloudflareR2Configured ? 'Connected' : 'Optional (Using Private Disk)'}
                    </Badge>
                  </div>
                  <p className="rounded-[12px] border border-[var(--color-border)] bg-[var(--color-bg)] p-3 text-xs text-[var(--color-text-secondary)]">
                    All uploaded documents remain private and are accessible only via time-limited signed URLs.
                  </p>
                </CardContent>
              </Card>
            </div>
          </div>
        )}

        {/* SHOPS TAB */}
        {tab === 'shops' && (
          <div className="space-y-5">
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">Create New Print Shop / Branch</CardTitle>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleCreateShop} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  <Input
                    placeholder="Shop Name (e.g. Campus Print Desk)"
                    required
                    value={shopName}
                    onChange={(e) => {
                      setShopName(e.target.value);
                      if (!shopSlug) {
                        setShopSlug(
                          e.target.value
                            .toLowerCase()
                            .replace(/[^a-z0-9]+/g, '-')
                            .replace(/(^-|-$)/g, '')
                        );
                      }
                    }}
                  />
                  <Input
                    placeholder="URL Slug (e.g. campus-desk)"
                    required
                    value={shopSlug}
                    onChange={(e) => setShopSlug(e.target.value)}
                  />
                  <Input
                    type="email"
                    placeholder="Shop Admin Email (Optional)"
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                  />
                  <Input
                    type="password"
                    placeholder="Shop Admin Password (min 8)"
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                  />
                  <Button type="submit" disabled={creatingShop}>
                    <Plus className="h-4 w-4" /> {creatingShop ? 'Creating...' : 'Create Shop'}
                  </Button>
                </form>
              </CardContent>
            </Card>

            <div className="grid gap-4 sm:grid-cols-2">
              {(shopsData?.shops ?? []).map((shop) => (
                <Card key={shop.id}>
                  <CardContent className="space-y-3 p-5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-base font-semibold">{shop.name}</p>
                        <p className="font-mono text-[11px] text-[var(--color-text-secondary)]">/{shop.public_slug}</p>
                      </div>
                      <div className="flex gap-1.5">
                        <Badge tone={shop.active ? 'success' : 'danger'}>
                          {shop.active ? 'Active' : 'Suspended'}
                        </Badge>
                        <Badge tone={shop.qr_enabled ? 'info' : 'warning'}>
                          {shop.qr_enabled ? 'QR On' : 'QR Off'}
                        </Badge>
                      </div>
                    </div>

                    <div className="grid grid-cols-4 gap-2 rounded-[12px] bg-[var(--color-bg)] p-2.5 text-center text-xs">
                      <div>
                        <p className="font-semibold">{shop.stats.totalJobs}</p>
                        <p className="text-[11px] text-[var(--color-text-secondary)]">Jobs</p>
                      </div>
                      <div>
                        <p className="font-semibold text-[var(--color-warning-text)]">{shop.stats.pendingJobs}</p>
                        <p className="text-[11px] text-[var(--color-text-secondary)]">Pending</p>
                      </div>
                      <div>
                        <p className="font-semibold">{shop.stats.printersCount}</p>
                        <p className="text-[11px] text-[var(--color-text-secondary)]">Printers</p>
                      </div>
                      <div>
                        <p className="font-semibold">{shop.stats.staffCount}</p>
                        <p className="text-[11px] text-[var(--color-text-secondary)]">Staff</p>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          navigator.clipboard.writeText(shop.primaryQrUrl);
                          toast({ title: 'Shop QR URL copied', tone: 'success' });
                        }}
                      >
                        <Copy className="h-3.5 w-3.5" /> Copy QR Link
                      </Button>
                      <a
                        href={`/print/shop/${shop.public_slug}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <Button size="sm" variant="outline">
                          <ExternalLink className="h-3.5 w-3.5" /> Open Portal
                        </Button>
                      </a>
                      <Link to={`/?shop=${encodeURIComponent(shop.public_slug)}`}>
                        <Button size="sm" variant="outline">
                          <QrCode className="h-3.5 w-3.5" /> Kiosk QR
                        </Button>
                      </Link>
                      <Button
                        size="sm"
                        variant={shop.active ? 'outline' : 'success'}
                        onClick={async () => {
                          await apiFetch(`/super-admin/shops/${shop.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ active: !shop.active }),
                          });
                          refetchShops();
                          refetchOverview();
                        }}
                      >
                        {shop.active ? 'Suspend' : 'Activate'}
                      </Button>
                      {shop.id !== user?.shopId && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-rose-600"
                          onClick={async () => {
                            await apiFetch(`/super-admin/shops/${shop.id}`, { method: 'DELETE' });
                            toast({ title: 'Shop removed', tone: 'info' });
                            refetchShops();
                            refetchOverview();
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        )}

        {/* GLOBAL USERS TAB */}
        {tab === 'users' && (
          <div className="space-y-5">
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">Add Global Admin / Shop Staff</CardTitle>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleCreateUser} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
                  <Input
                    placeholder="Full Name"
                    required
                    value={newUserName}
                    onChange={(e) => setNewUserName(e.target.value)}
                  />
                  <Input
                    type="email"
                    placeholder="Email"
                    required
                    value={newUserEmail}
                    onChange={(e) => setNewUserEmail(e.target.value)}
                  />
                  <Input
                    type="password"
                    placeholder="Password (min 8)"
                    required
                    value={newUserPassword}
                    onChange={(e) => setNewUserPassword(e.target.value)}
                  />
                  <Select
                    value={newUserRole}
                    onChange={(e) => setNewUserRole(e.target.value as typeof newUserRole)}
                  >
                    <option value="admin">Shop Admin</option>
                    <option value="staff">Shop Staff</option>
                    <option value="super_admin">Super Admin</option>
                  </Select>
                  <Select
                    value={newUserShopId || shopsData?.shops[0]?.id || ''}
                    onChange={(e) => setNewUserShopId(e.target.value)}
                  >
                    {(shopsData?.shops ?? []).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                  <Button type="submit">
                    <Plus className="h-4 w-4" /> Create User
                  </Button>
                </form>
              </CardContent>
            </Card>

            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] font-semibold uppercase text-[var(--color-text-secondary)]">
                    <tr>
                      <th className="px-4 py-3">User</th>
                      <th className="px-4 py-3">Assigned Shop</th>
                      <th className="px-4 py-3">Role</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-border)]">
                    {(usersData?.users ?? []).map((u) => (
                      <tr key={u.id} className="even:bg-[var(--color-surface-subtle)]/40">
                        <td className="px-4 py-3">
                          <div className="font-semibold">{u.name}</div>
                          <div className="text-[var(--color-text-secondary)]">{u.email}</div>
                        </td>
                        <td className="px-4 py-3 font-medium">{u.shop_name}</td>
                        <td className="px-4 py-3">
                          <Select
                            className="h-8 w-36 text-xs"
                            value={u.role}
                            onChange={async (e) => {
                              await apiFetch(`/super-admin/users/${u.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ role: e.target.value as UserRole }),
                              });
                              refetchUsers();
                            }}
                          >
                            <option value="super_admin">Super Admin</option>
                            <option value="admin">Admin</option>
                            <option value="staff">Staff</option>
                            <option value="customer">Customer</option>
                          </Select>
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone={u.active ? 'success' : 'danger'}>
                            {u.active ? 'Active' : 'Disabled'}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              await apiFetch(`/super-admin/users/${u.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ active: !u.active }),
                              });
                              refetchUsers();
                            }}
                          >
                            {u.active ? 'Disable' : 'Activate'}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        )}

        {/* GLOBAL AUDIT LOG TAB */}
        {tab === 'audit' && (
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Cross-Shop Security Audit Log</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {(auditData?.logs ?? []).map((log) => (
                <div key={log.id} className="flex flex-wrap items-center justify-between border-b border-[var(--color-border)] pb-2">
                  <div>
                    <span className="font-mono font-semibold">{log.action}</span>
                    <span className="ml-2 text-[var(--color-text-secondary)]">({log.target_type})</span>
                  </div>
                  <span className="text-[var(--color-text-secondary)]">
                    {log.actor_role} · {formatDateTime(log.created_at)}
                  </span>
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      </div>
    </AdminLayout>
  );
}
