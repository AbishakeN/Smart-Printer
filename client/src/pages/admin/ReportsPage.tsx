import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle, ProgressBar } from '@/components/ui/Primitives';
import { useAuth } from '@/hooks/useAuth';
import { apiFetch, getAccessToken, getApiBaseUrl } from '@/lib/api';

interface ReportResponse {
  summary: {
    totalJobs: number;
    dailyJobs: number;
    weeklyJobs: number;
    monthlyJobs: number;
    totalSheetsPrinted: number;
    completedJobs: number;
    rejectedJobs: number;
    failedJobs: number;
    avgApprovalTimeMinutes: number;
    avgCompletionTimeMinutes: number;
  };
  serviceBreakdown: Record<string, number>;
  fileTypeBreakdown: Record<string, number>;
  colourBreakdown: Record<string, number>;
}

export function ReportsPage() {
  const { user } = useAuth();
  const shopId = user?.shopId || '';

  const { data } = useQuery({
    queryKey: ['reports', shopId],
    queryFn: () => apiFetch<ReportResponse>(`/reports/${shopId}`),
    enabled: Boolean(shopId),
  });

  const exportCsv = async () => {
    const token = await getAccessToken();
    const res = await fetch(`${getApiBaseUrl()}/reports/${shopId}/export.csv`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `expressprint-report.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const s = data?.summary;

  return (
    <AdminLayout pageTitle="Reports">
      <div className="grid grid-cols-12 gap-6">
        <div className="col-span-12 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Reports & Analytics</h1>
            <p className="text-sm text-[var(--color-text-secondary)]">
              Operational print metrics and exportable CSV logs.
            </p>
          </div>
          <Button onClick={exportCsv}>
            <Download className="h-4 w-4" /> Export CSV
          </Button>
        </div>

        <div className="col-span-12 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {[
            { label: 'Daily Jobs (24h)', value: s?.dailyJobs ?? 0 },
            { label: 'Weekly Jobs (7d)', value: s?.weeklyJobs ?? 0 },
            { label: 'Monthly Jobs (30d)', value: s?.monthlyJobs ?? 0 },
            { label: 'Sheets Printed', value: s?.totalSheetsPrinted ?? 0 },
            { label: 'Avg Approval (min)', value: s?.avgApprovalTimeMinutes ?? 0 },
            { label: 'Avg Completion (min)', value: s?.avgCompletionTimeMinutes ?? 0 },
            { label: 'Completed Jobs', value: s?.completedJobs ?? 0 },
            { label: 'Rejected Jobs', value: s?.rejectedJobs ?? 0 },
            { label: 'Failed Jobs', value: s?.failedJobs ?? 0 },
            { label: 'All-Time Jobs', value: s?.totalJobs ?? 0 },
          ].map((m) => (
            <Card key={m.label}>
              <CardContent className="p-4">
                <p className="text-xs font-medium text-[var(--color-text-secondary)]">{m.label}</p>
                <p className="mt-1.5 text-2xl font-semibold">{m.value}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="col-span-12 grid gap-6 lg:grid-cols-3">
          <BreakdownCard title="By Printing Service" data={data?.serviceBreakdown ?? {}} />
          <BreakdownCard title="By File Format" data={data?.fileTypeBreakdown ?? {}} />
          <BreakdownCard title="Colour vs B&W" data={data?.colourBreakdown ?? {}} />
        </div>
      </div>
    </AdminLayout>
  );
}

function BreakdownCard({ title, data }: { title: string; data: Record<string, number> }) {
  const entries = Object.entries(data).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((acc, [, v]) => acc + v, 0) || 1;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        {entries.length === 0 ? (
          <p className="text-[var(--color-text-secondary)]">No data yet.</p>
        ) : (
          entries.map(([k, v]) => (
            <div key={k} className="space-y-1.5">
              <div className="flex justify-between font-medium">
                <span className="capitalize text-[var(--color-text-secondary)]">
                  {k.replace(/_/g, ' ')}
                </span>
                <span className="font-semibold">{v}</span>
              </div>
              <ProgressBar value={Math.round((v / total) * 100)} tone="primary" />
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
