import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { QrCode, Smartphone, ShieldCheck, Printer, ArrowRight, Lock, LogOut } from 'lucide-react';
import { motion } from 'framer-motion';
import type { Shop } from '@smartprint/shared';
import { apiFetch } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { Badge, Card, Select, Skeleton } from '@/components/ui/Primitives';
import { useAuth } from '@/hooks/useAuth';
import { ThemeToggle } from '@/hooks/useTheme';

interface KioskResponse {
  shop: Shop | null;
  shops?: Array<{ id: string; name: string; public_slug: string }>;
  qr: {
    token?: string;
    targetUrl: string;
    pngDataUrl: string;
    label?: string;
  } | null;
}

export function ShopDisplayKiosk() {
  const { user, loading: authLoading, signOut } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const shopParam = searchParams.get('shop') || '';
  const { data, isLoading, error } = useQuery({
    queryKey: ['kiosk-default', shopParam, user?.id ?? null, user?.shopId ?? null],
    queryFn: () =>
      apiFetch<KioskResponse>(
        `/shops/kiosk/default${shopParam ? `?shop=${encodeURIComponent(shopParam)}` : ''}`
      ),
    enabled: !authLoading,
    staleTime: 0,
    retry: 1,
  });

  const shop = data?.shop;
  const availableShops = data?.shops ?? [];
  const qr = data?.qr;
  const fallbackSlug = shop?.public_slug || 'zeony-main';
  const portalUrl = qr?.token
    ? `/print/shop/${fallbackSlug}?qr=${encodeURIComponent(qr.token)}`
    : `/print/shop/${fallbackSlug}`;

  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-[var(--color-text-primary)]">
      <header className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 py-5 sm:px-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-[var(--color-primary)] text-white shadow-sm">
            <Printer className="h-5 w-5" />
          </div>
          <div>
            <p className="text-base font-semibold tracking-tight">
              {shop?.name && shop.name !== 'Express Print' ? `Express Print · ${shop.name}` : 'Express Print'}
            </p>
            <p className="text-xs text-[var(--color-text-secondary)]">QR Self-Service Printing Station</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {availableShops.length > 1 && (
            <div className="w-48">
              <Select
                className="h-9 text-xs"
                aria-label="Select print shop QR"
                value={shop?.public_slug || shopParam}
                onChange={(e) => {
                  const next = new URLSearchParams(searchParams);
                  if (e.target.value) next.set('shop', e.target.value);
                  else next.delete('shop');
                  setSearchParams(next, { replace: true });
                }}
              >
                {availableShops.map((s) => (
                  <option key={s.id} value={s.public_slug}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <ThemeToggle />
          <Link to="/pricing">
            <Button variant="outline" size="sm">
              Pricing & Plans
            </Button>
          </Link>
          <Link to="/admin">
            <Button variant="secondary" size="sm">
              <Lock className="h-3.5 w-3.5" /> Shop Admin Panel
            </Button>
          </Link>
          {user && (
            <Button variant="ghost" size="sm" onClick={() => void signOut()}>
              <LogOut className="h-3.5 w-3.5" /> Log Out
            </Button>
          )}
        </div>
      </header>

      <main className="mx-auto grid max-w-[1280px] items-center gap-8 px-4 py-8 sm:px-6 lg:grid-cols-12 lg:py-14">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="space-y-6 lg:col-span-7"
        >
          <Badge tone="info">
            <QrCode className="h-3.5 w-3.5" /> No App Installation Required
          </Badge>

          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            Scan the QR code to print documents, photos & ID cards.
          </h1>

          <p className="max-w-xl text-base leading-relaxed text-[var(--color-text-secondary)]">
            {shop?.welcome_message ||
              'Point your phone camera at the QR code to upload PDFs, photos, or ID cards, auto-straighten edges, preview your A4 layout, and send directly to the counter for approval.'}
          </p>

          <div className="grid gap-4 sm:grid-cols-3">
            <Card className="p-4">
              <Smartphone className="mb-2 h-5 w-5 text-[var(--color-accent)]" />
              <p className="text-sm font-semibold">1. Scan & Upload</p>
              <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
                Upload PDF, Word, Excel, or scan paper using your phone camera.
              </p>
            </Card>
            <Card className="p-4">
              <QrCode className="mb-2 h-5 w-5 text-[var(--color-primary)]" />
              <p className="text-sm font-semibold">2. Auto-Fix & Preview</p>
              <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
                Smart A4 sheet layout, front/back ID cards, and live preview.
              </p>
            </Card>
            <Card className="p-4">
              <ShieldCheck className="mb-2 h-5 w-5 text-[var(--color-success)]" />
              <p className="text-sm font-semibold">3. Counter Approval</p>
              <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
                Staff verifies & approves before printing for complete accuracy.
              </p>
            </Card>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Link to={portalUrl}>
              <Button size="lg">
                Open Customer Portal <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
          </div>
        </motion.div>

        {/* Large Shop QR Card */}
        <motion.div
          initial={{ opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.2 }}
          className="mx-auto w-full max-w-md lg:col-span-5"
        >
          <Card className="p-7 text-center">
            {isLoading ? (
              <div className="space-y-4">
                <Skeleton className="mx-auto h-72 w-72" />
                <Skeleton className="mx-auto h-5 w-48" />
              </div>
            ) : error || !qr ? (
              <div className="space-y-4 py-8">
                <QrCode className="mx-auto h-16 w-16 text-[var(--color-text-secondary)]" />
                <p className="text-base font-semibold">Shop QR Ready After Setup</p>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Configure your database in <code>.env</code> and run{' '}
                  <code>npm run bootstrap:admin</code> to generate your live shop QR code.
                </p>
                <Link to="/admin/login" className="inline-block">
                  <Button variant="secondary" size="sm">
                    Go to Admin Setup
                  </Button>
                </Link>
              </div>
            ) : !shop?.qr_enabled ? (
              <div className="space-y-3 py-10">
                <p className="text-lg font-semibold text-[var(--color-error-text)]">
                  QR Access Temporarily Paused
                </p>
                <p className="text-xs text-[var(--color-text-secondary)]">
                  Shop administrator has disabled QR self-service scanning.
                </p>
              </div>
            ) : (
              <>
                <p className="text-xs font-semibold uppercase tracking-widest text-[var(--color-primary)]">
                  Scan With Phone Camera
                </p>
                <h2 className="mt-1 text-xl font-semibold">{shop?.name}</h2>
                <div className="my-5 inline-block rounded-[14px] border border-[var(--color-border)] bg-white p-3 shadow-sm">
                  <img
                    key={qr.token || qr.targetUrl}
                    src={qr.pngDataUrl}
                    alt="Shop Printing QR Code"
                    className="mx-auto h-64 w-64 sm:h-72 sm:w-72"
                  />
                </div>
                <p className="text-xs font-medium text-[var(--color-text-secondary)]">
                  {qr.label || 'Main Counter Printing QR'}
                </p>
                <a
                  href={qr.targetUrl}
                  className="mt-2 block truncate rounded-[10px] border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 font-mono text-[11px] text-[var(--color-primary)] hover:underline"
                >
                  {qr.targetUrl}
                </a>
              </>
            )}
          </Card>
        </motion.div>
      </main>
    </div>
  );
}
