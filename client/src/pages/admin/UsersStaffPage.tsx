import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import type { Profile, Shop } from '@smartprint/shared';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { Button } from '@/components/ui/Button';
import { Badge, Card, CardContent, CardHeader, CardTitle, Input, Select } from '@/components/ui/Primitives';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { apiFetch } from '@/lib/api';

interface UserRow extends Profile {
  shop_name?: string;
}

export function UsersStaffPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const shopId = user?.shopId || '';
  const isSuperAdmin = user?.role === 'super_admin';
  const canCreateUsers = user?.role === 'super_admin' || user?.role === 'admin';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'admin' | 'staff' | 'super_admin'>('staff');
  const [selectedShopId, setSelectedShopId] = useState('');
  const [creating, setCreating] = useState(false);

  const { data, refetch } = useQuery({
    queryKey: ['admin-users', shopId],
    queryFn: () => apiFetch<{ users: UserRow[] }>(`/admin/users/${shopId}`),
    enabled: Boolean(shopId),
  });

  const { data: shopsData } = useQuery({
    queryKey: ['super-admin-shops-for-users'],
    queryFn: () => apiFetch<{ shops: Shop[] }>('/super-admin/shops'),
    enabled: isSuperAdmin,
  });

  const targetShopId = isSuperAdmin
    ? selectedShopId || shopId || shopsData?.shops[0]?.id || ''
    : shopId;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetShopId) {
      toast({ title: 'Select a print shop first', tone: 'warning' });
      return;
    }
    setCreating(true);
    try {
      await apiFetch('/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name,
          email,
          password,
          role: isSuperAdmin ? role : 'staff',
          shopId: targetShopId,
        }),
      });
      setName('');
      setEmail('');
      setPassword('');
      toast({ title: 'User account created', tone: 'success' });
      refetch();
    } catch (err) {
      toast({ title: 'Failed to create user', description: (err as Error).message, tone: 'error' });
    } finally {
      setCreating(false);
    }
  };

  return (
    <AdminLayout pageTitle="Users & Staff">
      <div className="grid grid-cols-12 gap-6">
        <div className="col-span-12">
          <h1 className="text-2xl font-semibold tracking-tight">Users & Staff Roles</h1>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Manage operator accounts and printing permissions for this shop.
          </p>
        </div>

        {canCreateUsers && (
          <Card className="col-span-12">
            <CardHeader>
              <CardTitle>{isSuperAdmin ? 'Create Admin / Staff User' : 'Add Shop Staff Member'}</CardTitle>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={handleCreate}
                className={`grid gap-3 sm:grid-cols-2 ${isSuperAdmin ? 'lg:grid-cols-6' : 'lg:grid-cols-4'}`}
              >
                <Input placeholder="Full Name" required value={name} onChange={(e) => setName(e.target.value)} />
                <Input type="email" placeholder="Email" required value={email} onChange={(e) => setEmail(e.target.value)} />
                <Input type="password" placeholder="Password (min 8)" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
                {isSuperAdmin && (
                  <>
                    <Select value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
                      <option value="staff">Staff (Print Approved Only)</option>
                      <option value="admin">Admin (Approve & Print)</option>
                      <option value="super_admin">Super Admin</option>
                    </Select>
                    <Select value={targetShopId} onChange={(e) => setSelectedShopId(e.target.value)}>
                      {(shopsData?.shops ?? []).map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </Select>
                  </>
                )}
                <Button type="submit" disabled={creating}>
                  <UserPlus className="h-4 w-4" /> {creating ? 'Adding...' : 'Add User'}
                </Button>
              </form>
            </CardContent>
          </Card>
        )}

        <Card className="col-span-12">
          <CardHeader className="border-b border-[var(--color-border)] pb-3">
            <CardTitle>Team Accounts ({(data?.users ?? []).length})</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
            {(data?.users ?? []).map((u) => {
              const canManageRow = isSuperAdmin || (user?.role === 'admin' && u.role === 'staff');
              return (
                <div
                  key={u.id}
                  className="flex flex-col justify-between gap-3 rounded-[14px] border border-[var(--color-border)] bg-[var(--color-bg)] p-4 text-xs shadow-sm transition hover:border-[var(--color-primary)]/40 hover:shadow-md"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{u.name}</p>
                        <p className="truncate text-[var(--color-text-secondary)]">{u.email}</p>
                      </div>
                      <Badge tone={u.active ? 'success' : 'danger'}>
                        {u.active ? 'Active' : 'Disabled'}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="info">{u.role.replace('_', ' ').toUpperCase()}</Badge>
                      {isSuperAdmin && (
                        <Badge tone="neutral">{u.shop_name || 'Global'}</Badge>
                      )}
                    </div>
                  </div>

                  {canCreateUsers && canManageRow && (
                    <div className="flex justify-end border-t border-[var(--color-border)]/70 pt-2.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={async () => {
                          try {
                            await apiFetch(`/admin/users/${u.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ active: !u.active }),
                            });
                            refetch();
                          } catch (err) {
                            toast({
                              title: 'Update failed',
                              description: (err as Error).message,
                              tone: 'error',
                            });
                          }
                        }}
                      >
                        {u.active ? 'Disable' : 'Activate'}
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>
    </AdminLayout>
  );
}
