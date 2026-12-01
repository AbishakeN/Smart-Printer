import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import type { Profile } from '@smartprint/shared';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { Button } from '@/components/ui/Button';
import { Badge, Card, CardContent, CardHeader, CardTitle, Input, Select } from '@/components/ui/Primitives';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { apiFetch } from '@/lib/api';

export function UsersStaffPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const shopId = user?.shopId || '';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'admin' | 'staff' | 'super_admin'>('staff');

  const { data, refetch } = useQuery({
    queryKey: ['admin-users', shopId],
    queryFn: () => apiFetch<{ users: Profile[] }>(`/admin/users/${shopId}`),
    enabled: Boolean(shopId),
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/admin/users', {
        method: 'POST',
        body: JSON.stringify({ name, email, password, role, shopId }),
      });
      setName('');
      setEmail('');
      setPassword('');
      toast({ title: 'Staff account created', tone: 'success' });
      refetch();
    } catch (err) {
      toast({ title: 'Failed', description: (err as Error).message, tone: 'error' });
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

        {user?.role === 'super_admin' && (
          <Card className="col-span-12">
            <CardHeader>
              <CardTitle>Create Admin / Staff User</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCreate} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <Input placeholder="Full Name" required value={name} onChange={(e) => setName(e.target.value)} />
                <Input type="email" placeholder="Email" required value={email} onChange={(e) => setEmail(e.target.value)} />
                <Input type="password" placeholder="Password (min 8)" required value={password} onChange={(e) => setPassword(e.target.value)} />
                <Select value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
                  <option value="staff">Staff (Print Approved Only)</option>
                  <option value="admin">Admin (Approve & Print)</option>
                  <option value="super_admin">Super Admin</option>
                </Select>
                <Button type="submit">
                  <UserPlus className="h-4 w-4" /> Add User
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
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Status</th>
                  {user?.role === 'super_admin' && <th className="px-4 py-3 text-right">Manage</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {(data?.users ?? []).map((u) => (
                  <tr key={u.id} className="even:bg-[var(--color-surface-subtle)]/40">
                    <td className="px-4 py-3 font-semibold">{u.name}</td>
                    <td className="px-4 py-3 text-[var(--color-text-secondary)]">{u.email}</td>
                    <td className="px-4 py-3 font-semibold uppercase">{u.role.replace('_', ' ')}</td>
                    <td className="px-4 py-3">
                      <Badge tone={u.active ? 'success' : 'danger'}>
                        {u.active ? 'Active' : 'Disabled'}
                      </Badge>
                    </td>
                    {user?.role === 'super_admin' && (
                      <td className="px-4 py-3 text-right">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={async () => {
                            await apiFetch(`/admin/users/${u.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ active: !u.active }),
                            });
                            refetch();
                          }}
                        >
                          {u.active ? 'Disable' : 'Activate'}
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </AdminLayout>
  );
}
