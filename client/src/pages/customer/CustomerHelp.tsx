import React from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Phone, Mail, MapPin, Shield } from 'lucide-react';
import type { Shop } from '@smartprint/shared';
import { CustomerLayout } from '@/components/layout/CustomerLayout';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Primitives';
import { apiFetch } from '@/lib/api';

export function CustomerHelp() {
  const { shopId = 'zeony-main' } = useParams();
  const { data } = useQuery({
    queryKey: ['public-shop', shopId],
    queryFn: () => apiFetch<{ shop: Shop }>(`/shops/public/${shopId}`),
  });

  const shop = data?.shop;

  return (
    <CustomerLayout shopName={shop?.name} logoUrl={shop?.logo_url}>
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">Help & Shop Support</h1>

        <Card>
          <CardHeader>
            <CardTitle>{shop?.name || 'Print Shop Support'}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-[var(--color-text-secondary)]">
            {shop?.contact_phone && (
              <p className="flex items-center gap-2">
                <Phone className="h-4 w-4 text-[var(--color-primary)]" /> {shop.contact_phone}
              </p>
            )}
            {shop?.contact_email && (
              <p className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-[var(--color-primary)]" /> {shop.contact_email}
              </p>
            )}
            {shop?.address && (
              <p className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-[var(--color-primary)]" /> {shop.address}
              </p>
            )}
            <div className="rounded-[12px] border border-[var(--color-border)] bg-[var(--color-bg)] p-3.5 text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-[var(--color-text-primary)]">
                <Shield className="h-4 w-4 text-[var(--color-success)]" /> Document Privacy Notice
              </p>
              <p className="mt-1">
                All uploaded files are stored privately and automatically deleted after{' '}
                {shop?.retention_days ?? 7} days. Only authorized shop staff handling your print
                request can view your documents.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </CustomerLayout>
  );
}
