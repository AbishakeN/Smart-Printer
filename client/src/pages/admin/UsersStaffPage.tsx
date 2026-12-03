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

        <Card className="col-span-12 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)] font-semibold uppercase text-[var(--color-text-secondary)]">
                <tr>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Email</th>
                  {isSuperAdmin && <th className="px-4 py-3">Shop</th>}
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Status</th>
                  {canCreateUsers && <th className="px-4 py-3 text-right">Manage</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {(data?.users ?? []).map((u) => {
                  const canManageRow = isSuperAdmin || (user?.role === 'admin' && u.role === 'staff');
                  return (
                    <tr key={u.id} className="even:bg-[var(--color-surface-subtle)]/40">
                      <td className="px-4 py-3 font-semibold">{u.name}</td>
                      <td className="px-4 py-3 text-[var(--color-text-secondary)]">{u.email}</td>
                      {isSuperAdmin && (
                        <td className="px-4 py-3 text-[var(--color-text-secondary)]">
                          {u.shop_name || 'Global'}
                        </td>
                      )}
                      <td className="px-4 py-3 font-semibold uppercase">{u.role.replace('_', ' ')}</td>
                      <td className="px-4 py-3">
                        <Badge tone={u.active ? 'success' : 'danger'}>
                          {u.active ? 'Active' : 'Disabled'}
                        </Badge>
                      </td>
                      {canCreateUsers && (
                        <td className="px-4 py-3 text-right">
                          {canManageRow && (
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
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </AdminLayout>
  );
}
