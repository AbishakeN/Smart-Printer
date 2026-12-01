import React from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ShopServiceConfig } from '@smartprint/shared';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { Card, CardContent, Switch } from '@/components/ui/Primitives';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/useToast';
import { apiFetch } from '@/lib/api';

export function ServicesConfigPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const shopId = user?.shopId || '';

  const { data, refetch } = useQuery({
    queryKey: ['admin-services', shopId],
    queryFn: () => apiFetch<{ services: ShopServiceConfig[] }>(`/services/${shopId}`),
    enabled: Boolean(shopId),
  });

  const toggleService = async (svc: ShopServiceConfig) => {
    await apiFetch(`/services/${shopId}/${svc.id}`, {
      method: 'PUT',
      body: JSON.stringify({ enabled: !svc.enabled }),
    });
    toast({ title: `${svc.service_name} ${!svc.enabled ? 'enabled' : 'disabled'}`, tone: 'info' });
    refetch();
  };

  return (
    <AdminLayout pageTitle="Printing Services">
      <div className="grid grid-cols-12 gap-6">
        <div className="col-span-12">
          <h1 className="text-2xl font-semibold tracking-tight">Printing Services Configuration</h1>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Enable or disable the service cards displayed to customers after scanning your QR code.
          </p>
        </div>

        {(data?.services ?? []).map((svc) => (
          <Card key={svc.id} className="col-span-12 md:col-span-6">
            <CardContent className="flex items-start justify-between gap-4 p-5">
              <div>
                <p className="text-sm font-semibold">{svc.service_name}</p>
                <p className="mt-1 text-xs text-[var(--color-text-secondary)]">{svc.description}</p>
                <p className="mt-2 font-mono text-[11px] text-[var(--color-text-secondary)]">
                  {svc.service_type}
                </p>
              </div>
              <Switch
                checked={svc.enabled}
                onChange={() => toggleService(svc)}
                label={`Toggle ${svc.service_name}`}
              />
            </CardContent>
          </Card>
        ))}
      </div>
    </AdminLayout>
  );
}
