import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  FileText,
  Image,
  CreditCard,
  LayoutGrid,
  UserSquare2,
  ScanLine,
  Maximize2,
  FileCheck2,
  Printer,
  UploadCloud,
  Clock,
  ArrowRight,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { motion } from 'framer-motion';
import {
  JOB_STATUS_META,
  type PrintJob,
  type ServiceType,
  type Shop,
  type ShopServiceConfig,
} from '@smartprint/shared';
import { CustomerLayout } from '@/components/layout/CustomerLayout';
import { Button } from '@/components/ui/Button';
import { Badge, Card, CardContent, Skeleton } from '@/components/ui/Primitives';
import { apiFetch, ensureGuestSessionToken } from '@/lib/api';

const iconMap: Record<string, React.ComponentType<{ className?: string }>> = {
  FileText,
  Image,
  CreditCard,
  IdCard: CreditCard,
  LayoutGrid,
  UserSquare2,
  ScanLine,
  Maximize2,
  FileCheck2,
  Printer,
};

const PRIMARY_TYPES: ServiceType[] = [
  'document_printing',
  'id_card_front_back',
  'passport_photo',
  'scanned_document',
];

export function CustomerLanding() {
  const { shopId = 'zeony-main' } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [showAllServices, setShowAllServices] = useState(false);
  const qrToken = searchParams.get('qr') || undefined;

  useEffect(() => {
    ensureGuestSessionToken().catch(() => {});
  }, []);

  const { data, isLoading, error } = useQuery({
    queryKey: ['public-shop', shopId, qrToken],
    queryFn: () =>
      apiFetch<{ shop: Shop; services: ShopServiceConfig[] }>(
        `/shops/public/${shopId}${qrToken ? `?qrToken=${encodeURIComponent(qrToken)}` : ''}`
      ),
  });

  const { data: myJobsData } = useQuery({
    queryKey: ['my-jobs'],
    queryFn: () => apiFetch<{ jobs: PrintJob[] }>('/jobs/my'),
    enabled: Boolean(data?.shop),
  });

  if (isLoading) {
    return (
      <CustomerLayout>
        <div className="space-y-4">
          <Skeleton className="h-36 w-full" />
          <div className="grid grid-cols-2 gap-3">
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
          </div>
        </div>
      </CustomerLayout>
    );
  }

  if (error || !data?.shop) {
    return (
      <CustomerLayout>
        <Card className="p-8 text-center">
          <AlertTriangle className="mx-auto mb-3 h-10 w-10 text-[var(--color-warning)]" />
          <h2 className="text-lg font-bold text-[var(--color-text-primary)]">QR Printing Unavailable</h2>
          <p className="mt-1 text-sm text-[var(--color-text-secondary)]">
            {(error as Error)?.message || 'This print shop QR link is disabled or invalid.'}
          </p>
        </Card>
      </CustomerLayout>
    );
  }

  const { shop, services } = data;
  const recentJob = myJobsData?.jobs?.[0];

  const primaryServices = services.filter((s) => PRIMARY_TYPES.includes(s.service_type));
  const extraServices = services.filter((s) => !PRIMARY_TYPES.includes(s.service_type));
  const topList = primaryServices.length > 0 ? primaryServices : services.slice(0, 4);

  const startService = (serviceType: ServiceType) => {
    const qs = new URLSearchParams({ service: serviceType });
    const qrParam = searchParams.get('qr');
    const printerParam = searchParams.get('printer');
    if (qrParam) qs.set('qr', qrParam);
    if (printerParam) qs.set('printer', printerParam);
    navigate(`/print/shop/${shopId}/new?${qs.toString()}`);
  };

  return (
    <CustomerLayout shopName={shop.name} logoUrl={shop.logo_url}>
      <div className="space-y-5">
        {/* Clean Friendly Hero Card */}
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18 }}
          className="rounded-[16px] bg-gradient-to-br from-[#FB923C] via-[#F97316] to-[#EA580C] p-6 text-white shadow-sm"
        >
          <p className="text-xs font-semibold text-orange-100">{shop.name}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
            What would you like to print?
          </h1>
          <p className="mt-1.5 text-sm text-orange-50">
            Upload your file or take a photo. Review at the counter in 3 quick steps.
          </p>

          <Button
            size="lg"
            className="mt-5 w-full bg-white text-[#C2410C] hover:bg-orange-50 sm:w-auto"
            onClick={() => startService('document_printing')}
          >
            <UploadCloud className="h-5 w-5" /> Upload & Print Document
          </Button>
        </motion.div>

        {/* Active Job Status Pill */}
        {recentJob && (
          <Link to={`/print/shop/${shopId}/job/${recentJob.id}`} className="block">
            <Card className="border-[var(--color-primary)]/40 bg-[var(--color-primary-soft)] transition hover:opacity-95">
              <CardContent className="flex items-center justify-between gap-3 py-3.5">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-[var(--color-surface)] text-[var(--color-primary)]">
                    <Clock className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold">
                        {recentJob.job_number}
                      </span>
                      <Badge tone={JOB_STATUS_META[recentJob.status]?.tone || 'neutral'}>
                        {JOB_STATUS_META[recentJob.status]?.label || recentJob.status}
                      </Badge>
                    </div>
                    <p className="truncate text-xs text-[var(--color-text-secondary)]">{recentJob.file_name}</p>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-[var(--color-primary)]" />
              </CardContent>
            </Card>
          </Link>
        )}

        {/* 4 Popular Quick Choices */}
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-[var(--color-text-secondary)]">Quick Print Options</h2>
          <div className="grid grid-cols-2 gap-4">
            {topList.map((svc) => {
              const Icon = iconMap[svc.icon] || Printer;
              return (
                <button
                  key={svc.id}
                  type="button"
                  onClick={() => startService(svc.service_type)}
                  className="flex flex-col items-start gap-2.5 rounded-[14px] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 text-left shadow-card transition duration-150 hover:border-[var(--color-primary)] active:scale-[0.98]"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
                    <Icon className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold">{svc.service_name}</p>
                    <p className="mt-0.5 line-clamp-2 text-xs text-[var(--color-text-secondary)]">
                      {svc.description}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {extraServices.length > 0 && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowAllServices((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--color-primary)] hover:underline"
              >
                {showAllServices ? (
                  <>
                    Hide extra options <ChevronUp className="h-4 w-4" />
                  </>
                ) : (
                  <>
                    More print options ({extraServices.length}) <ChevronDown className="h-4 w-4" />
                  </>
                )}
              </button>

              {showAllServices && (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {extraServices.map((svc) => {
                    const Icon = iconMap[svc.icon] || Printer;
                    return (
                      <button
                        key={svc.id}
                        type="button"
                        onClick={() => startService(svc.service_type)}
                        className="flex items-center gap-3 rounded-[14px] border border-[var(--color-border)] bg-[var(--color-surface)] p-3.5 text-left transition duration-150 hover:border-[var(--color-primary)]"
                      >
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[var(--color-surface-subtle)] text-[var(--color-text-primary)]">
                          <Icon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold">{svc.service_name}</p>
                          <p className="truncate text-xs text-[var(--color-text-secondary)]">{svc.description}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </CustomerLayout>
  );
}
