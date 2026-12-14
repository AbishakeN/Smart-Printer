import React, { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Send, ShieldCheck, SlidersHorizontal, LayoutGrid, ChevronDown, ChevronUp, MessageSquare, User } from 'lucide-react';
import {
  DEFAULT_PRINT_SETTINGS,
  computeSmartLayout,
  type EditSettings,
  type LayoutSettings,
  type PrintJob,
  type PrintJobFile,
  type PrintSettings,
  type Printer,
  type ServiceType,
  type Shop,
  type ShopServiceConfig,
} from '@smartprint/shared';
import { CustomerLayout } from '@/components/layout/CustomerLayout';
import { UniversalUploader } from '@/components/customer/UniversalUploader';
import { IdCardWorkflow } from '@/components/customer/IdCardWorkflow';
import { PhotoPrintWorkflow } from '@/components/customer/PhotoPrintWorkflow';
import { PrintConfigPanel } from '@/components/customer/PrintConfigPanel';
import { DocumentEditor } from '@/components/editor/DocumentEditor';
import { SheetLayoutEditor } from '@/components/editor/SheetLayoutEditor';
import { PrintPreviewPanel } from '@/components/editor/PrintPreviewModal';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, Input, Select } from '@/components/ui/Primitives';
import { useToast } from '@/hooks/useToast';
import { apiFetch, ensureGuestSessionToken } from '@/lib/api';
import { isImageFile } from '@/lib/utils';

const SIMPLE_STEPS = ['1. Upload', '2. Settings', '3. Preview & Send'];

export function PrintWizard() {
  const { shopId = 'zeony-main', jobId: existingJobId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { toast } = useToast();

  const initialService = (searchParams.get('service') as ServiceType) || 'document_printing';

  const [step, setStep] = useState<number>(1);
  const [serviceType, setServiceType] = useState<ServiceType>(initialService);
  const [job, setJob] = useState<PrintJob | null>(null);
  const [files, setFiles] = useState<PrintJobFile[]>([]);
  const [editingFileId, setEditingFileId] = useState<string | null>(null);
  const [showImageEditor, setShowImageEditor] = useState(false);
  const [showLayoutEditor, setShowLayoutEditor] = useState(false);
  const [printSettings, setPrintSettings] = useState<PrintSettings>(DEFAULT_PRINT_SETTINGS);
  const [layoutSettings, setLayoutSettings] = useState<LayoutSettings>(() =>
    computeSmartLayout([], DEFAULT_PRINT_SETTINGS, initialService)
  );
  const [customerName, setCustomerName] = useState(
    () => localStorage.getItem('expressprint_customer_name') || ''
  );
  const [customerWhatsapp, setCustomerWhatsapp] = useState(
    () => localStorage.getItem('expressprint_customer_whatsapp') || ''
  );
  const [customerNote, setCustomerNote] = useState('');
  const [busy, setBusy] = useState(false);

  const { data: shopData, isLoading: shopLoading, error: shopError } = useQuery({
    queryKey: ['public-shop', shopId],
    queryFn: () =>
      apiFetch<{ shop: Shop; services: ShopServiceConfig[]; printers: Printer[] }>(
        `/shops/public/${shopId}`
      ),
  });

  // Load existing job when resuming or editing after changes_requested
  useEffect(() => {
    if (!existingJobId) return;
    (async () => {
      await ensureGuestSessionToken();
      const res = await apiFetch<{ job: PrintJob; files: PrintJobFile[] }>(`/jobs/${existingJobId}`);
      setJob(res.job);
      setFiles(res.files);
      setServiceType(res.job.service_type);
      setPrintSettings({ ...DEFAULT_PRINT_SETTINGS, ...res.job.print_settings });
      setLayoutSettings(res.job.layout_settings);
      setCustomerName(res.job.customer_name || '');
      if (res.job.customer_whatsapp) setCustomerWhatsapp(res.job.customer_whatsapp);
      setCustomerNote(res.job.customer_note || '');
      const firstImg = res.files.find((f) => isImageFile(f));
      if (firstImg) setEditingFileId(firstImg.id);
    })();
  }, [existingJobId]);

  const reloadJob = async (targetJobId = job?.id) => {
    if (!targetJobId) return;
    const res = await apiFetch<{ job: PrintJob; files: PrintJobFile[] }>(`/jobs/${targetJobId}`);
    setJob(res.job);
    setFiles(res.files);
    setPrintSettings({ ...DEFAULT_PRINT_SETTINGS, ...res.job.print_settings });
    setLayoutSettings(res.job.layout_settings);
    if (!editingFileId || !res.files.some((f) => f.id === editingFileId)) {
      const firstImg = res.files.find((f) => isImageFile(f));
      setEditingFileId(firstImg?.id ?? null);
    }
  };

  const ensureJobCreated = async (chosenService: ServiceType): Promise<PrintJob> => {
    if (job) {
      if (job.service_type !== chosenService) {
        const svcConfig = shopData?.services.find((s) => s.service_type === chosenService)?.configuration;
        const mergedSettings: PrintSettings = {
          ...printSettings,
          ...(svcConfig || {}),
        };
        if (svcConfig?.defaultPaperSize) {
          mergedSettings.paperSize = svcConfig.defaultPaperSize;
        }
        const updatedLayout = recomputeLayoutFromSettings(mergedSettings, files, chosenService);
        await apiFetch(`/jobs/${job.id}/config`, {
          method: 'PATCH',
          body: JSON.stringify({
            serviceType: chosenService,
            printSettings: mergedSettings,
            layoutSettings: updatedLayout,
          }),
        });
        setPrintSettings(mergedSettings);
        setJob({ ...job, service_type: chosenService });
      }
      return job;
    }
    if (!shopData?.shop) throw new Error('Shop details not loaded yet');
    await ensureGuestSessionToken();
    const res = await apiFetch<{ job: PrintJob }>('/jobs', {
      method: 'POST',
      body: JSON.stringify({
        shopId: shopData.shop.id,
        serviceType: chosenService,
        customerName: customerName.trim() || undefined,
        customerWhatsapp: customerWhatsapp.trim() || undefined,
      }),
    });
    setJob(res.job);
    setPrintSettings({ ...DEFAULT_PRINT_SETTINGS, ...res.job.print_settings });
    setLayoutSettings(res.job.layout_settings);
    return res.job;
  };

  // Auto-create draft job as soon as shop loads so user lands straight on Step 1: Upload
  useEffect(() => {
    if (!existingJobId && shopData?.shop && !job) {
      ensureJobCreated(initialService).catch((err) => {
        toast({ title: 'Could not start job', description: (err as Error).message, tone: 'error' });
      });
    }
  }, [shopData?.shop]);

  const recomputeLayoutFromSettings = (
    nextSettings: PrintSettings,
    activeFiles = files,
    activeService = serviceType
  ) => {
    const specs = activeFiles.flatMap((f) =>
      Array.from({ length: Math.max(1, f.page_count) }, (_, i) => ({
        fileId: f.id,
        pageNumber: i + 1,
        widthPx: f.edit_settings?.naturalWidthPx || 1200,
        heightPx: f.edit_settings?.naturalHeightPx || (f.side !== 'single' ? 756 : 1600),
        side: f.side,
        label: f.file_name,
      }))
    );
    const computed = computeSmartLayout(specs, nextSettings, activeService);
    setLayoutSettings(computed);
    return computed;
  };

  const saveConfigToServer = async (nextSettings = printSettings, nextLayout = layoutSettings) => {
    if (!job) return;
    await apiFetch(`/jobs/${job.id}/config`, {
      method: 'PATCH',
      body: JSON.stringify({
        printSettings: nextSettings,
        layoutSettings: nextLayout,
        customerName: customerName.trim() || undefined,
        customerWhatsapp: customerWhatsapp.trim() || undefined,
        customerNote: customerNote.trim() || undefined,
      }),
    });
  };

  const handleSaveFileEdits = async (settings: EditSettings, renderedBlob: Blob) => {
    if (!job || !editingFile) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append('editSettings', JSON.stringify(settings));
      form.append('editedImage', renderedBlob, 'edited.png');
      await apiFetch(`/jobs/${job.id}/files/${editingFile.id}/edit`, {
        method: 'PATCH',
        body: form,
      });
      await reloadJob(job.id);
      setShowImageEditor(false);
      toast({ title: 'Image updated', tone: 'success' });
    } catch (err) {
      toast({ title: 'Failed to save edits', description: (err as Error).message, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitForApproval = async () => {
    if (!job) return;
    setBusy(true);
    try {
      await saveConfigToServer(printSettings, layoutSettings);
      await apiFetch(`/jobs/${job.id}/submit`, { method: 'POST' });
      toast({
        title: 'Sent to Print Shop!',
        description: `Job ${job.job_number} is waiting for shop approval.`,
        tone: 'success',
      });
      navigate(`/print/shop/${shopId}/job/${job.id}`);
    } catch (err) {
      toast({ title: 'Submission failed', description: (err as Error).message, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const isIdWorkflow = serviceType === 'id_card_front_back' || serviceType === 'id_card_printing';
  const isPhotoWorkflow = serviceType === 'photo_printing' || serviceType === 'passport_photo';
  const imageFiles = files.filter((f) => isImageFile(f));
  const editingFile = imageFiles.find((f) => f.id === editingFileId) ?? imageFiles[0] ?? null;

  return (
    <CustomerLayout shopName={shopData?.shop?.name} logoUrl={shopData?.shop?.logo_url}>
      <div className="space-y-5">
        {/* Clean 3-Step Progress Bar */}
        <div className="grid grid-cols-3 gap-2 rounded-[14px] border border-[var(--color-border)] bg-[var(--color-surface)] p-2">
          {SIMPLE_STEPS.map((label, idx) => {
            const num = idx + 1;
            const active = step === num;
            const done = step > num;
            const disabled = num > 1 && files.length === 0;
            return (
              <button
                key={label}
                type="button"
                disabled={disabled}
                onClick={() => setStep(num)}
                className={`rounded-[10px] py-2.5 text-xs font-semibold transition duration-150 ${
                  active
                    ? 'bg-[var(--color-primary)] text-white shadow-sm'
                    : done
                    ? 'bg-[var(--color-success-soft)] text-[var(--color-success-text)]'
                    : 'text-[var(--color-text-secondary)]'
                }`}
              >
                {done ? `✓ ${label.slice(3)}` : label}
              </button>
            );
          })}
        </div>

        {shopError && (
          <div className="rounded-[14px] bg-[var(--color-error-soft)] p-4 text-xs text-[var(--color-error-text)]">
            {(shopError as Error).message}
          </div>
        )}

        {/* STEP 1: Upload Files */}
        {step === 1 && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xl font-semibold">
                {isIdWorkflow ? 'Upload Front & Back ID Card' : 'Upload Your Document or Photo'}
              </h2>
              {shopData?.services && shopData.services.length > 0 && (
                <Select
                  className="w-auto min-w-[190px] text-xs font-semibold"
                  value={serviceType}
                  onChange={async (e) => {
                    const nextSvc = e.target.value as ServiceType;
                    setServiceType(nextSvc);
                    await ensureJobCreated(nextSvc);
                  }}
                >
                  {shopData.services.map((svc) => (
                    <option key={svc.id} value={svc.service_type}>
                      {svc.service_name}
                    </option>
                  ))}
                </Select>
              )}
            </div>

            {/* Mobile / WhatsApp Number & Name right on the Uploading Page */}
            <Card className="border-[var(--color-primary)]/20 bg-[var(--color-surface)]">
              <CardContent className="grid gap-3 p-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold">
                    <User className="h-3.5 w-3.5 text-[var(--color-primary)]" /> Your Name (Optional)
                  </label>
                  <Input
                    placeholder="e.g. Rahul"
                    value={customerName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomerName(val);
                      localStorage.setItem('expressprint_customer_name', val);
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold">
                    <MessageSquare className="h-3.5 w-3.5 text-emerald-600" /> WhatsApp / Mobile Number (For Updates & Reprint)
                  </label>
                  <Input
                    type="tel"
                    placeholder="e.g. 9876543210 or +919876543210"
                    value={customerWhatsapp}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomerWhatsapp(val);
                      localStorage.setItem('expressprint_customer_whatsapp', val);
                    }}
                  />
                </div>
                <p className="text-[11px] text-[var(--color-text-secondary)] sm:col-span-2">
                  Used by shop staff to send manual WhatsApp pickup alerts and 30-day reprint access updates.
                </p>
              </CardContent>
            </Card>

            {shopLoading || !job ? (
              <Card>
                <CardContent className="py-10 text-center text-sm text-slate-500">
                  Preparing your upload space...
                </CardContent>
              </Card>
            ) : isIdWorkflow ? (
              <IdCardWorkflow
                jobId={job.id}
                files={files}
                printSettings={printSettings}
                requireBackSide={serviceType === 'id_card_front_back'}
                whatsappNumber={customerWhatsapp}
                onFilesUpdated={() => reloadJob(job.id)}
                onSettingsChange={(next) => {
                  setPrintSettings(next);
                  recomputeLayoutFromSettings(next);
                }}
                onEditFile={(file) => {
                  setEditingFileId(file.id);
                  setShowImageEditor(true);
                  setStep(2);
                }}
              />
            ) : (
              <UniversalUploader
                jobId={job.id}
                files={files}
                whatsappNumber={customerWhatsapp}
                onFilesUpdated={() => reloadJob(job.id)}
                onReorder={async (orderedFileIds) => {
                  await apiFetch(`/jobs/${job.id}/files/reorder`, {
                    method: 'PUT',
                    body: JSON.stringify({ orderedFileIds }),
                  });
                  await reloadJob(job.id);
                }}
                onDeleteFile={async (fileId) => {
                  await apiFetch(`/jobs/${job.id}/files/${fileId}`, { method: 'DELETE' });
                  await reloadJob(job.id);
                }}
                onSelectForEdit={(file) => {
                  setEditingFileId(file.id);
                  setShowImageEditor(true);
                  setStep(2);
                }}
              />
            )}

            <div className="flex justify-end pt-2">
              <Button
                size="lg"
                disabled={files.length === 0 || busy}
                onClick={async () => {
                  if (customerName.trim() || customerWhatsapp.trim()) {
                    await saveConfigToServer(printSettings, layoutSettings).catch(() => {});
                  }
                  setStep(2);
                }}
              >
                Continue to Print Settings <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}

        {/* STEP 2: Simple Print Settings + Optional Crop/Edit */}
        {step === 2 && job && (
          <div className="space-y-4">
            <h2 className="text-xl font-semibold">Choose Print Options</h2>

            {isPhotoWorkflow && (
              <PhotoPrintWorkflow
                isPassport={serviceType === 'passport_photo'}
                printSettings={printSettings}
                onSettingsChange={(next) => {
                  setPrintSettings(next);
                  recomputeLayoutFromSettings(next);
                }}
              />
            )}

            <PrintConfigPanel
              simpleMode
              settings={printSettings}
              printers={shopData?.printers ?? []}
              onChange={(next) => {
                setPrintSettings(next);
                recomputeLayoutFromSettings(next);
              }}
            />

            {/* Optional Image Adjustment (only shown if customer uploaded an image) */}
            {imageFiles.length > 0 && (
              <Card>
                <CardContent className="space-y-3 p-4">
                  <button
                    type="button"
                    onClick={() => {
                      if (!editingFile && imageFiles[0]) setEditingFileId(imageFiles[0].id);
                      setShowImageEditor((v) => !v);
                    }}
                    className="flex w-full items-center justify-between text-left"
                  >
                    <span className="flex items-center gap-2 text-xs font-semibold">
                      <SlidersHorizontal className="h-4 w-4 text-[var(--color-primary)]" />
                      Crop, Rotate or Clean Up Photo/Scan (Optional)
                    </span>
                    {showImageEditor ? (
                      <ChevronUp className="h-4 w-4 text-[var(--color-text-secondary)]" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-[var(--color-text-secondary)]" />
                    )}
                  </button>

                  {showImageEditor && editingFile && (editingFile.signed_original_url || editingFile.signed_processed_url) && (
                    <div className="space-y-3 border-t border-[var(--color-border)] pt-3">
                      {imageFiles.length > 1 && (
                        <div className="flex flex-wrap gap-1.5">
                          {imageFiles.map((f, i) => (
                            <Button
                              key={f.id}
                              size="sm"
                              variant={editingFile.id === f.id ? 'primary' : 'outline'}
                              onClick={() => setEditingFileId(f.id)}
                            >
                              {f.side !== 'single' ? f.side.toUpperCase() : `Photo #${i + 1}`}
                            </Button>
                          ))}
                        </div>
                      )}
                      <DocumentEditor
                        key={editingFile.id}
                        simpleMode
                        originalUrl={editingFile.signed_original_url || editingFile.signed_processed_url || ''}
                        fallbackUrl={editingFile.signed_processed_url || editingFile.signed_original_url || null}
                        initialSettings={editingFile.edit_settings}
                        onSave={handleSaveFileEdits}
                        saving={busy}
                      />
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Optional Manual Sheet Layout */}
            <Card>
              <CardContent className="space-y-3 p-4">
                <button
                  type="button"
                  onClick={() => setShowLayoutEditor((v) => !v)}
                  className="flex w-full items-center justify-between text-left"
                >
                  <span className="flex items-center gap-2 text-xs font-semibold">
                    <LayoutGrid className="h-4 w-4 text-[var(--color-primary)]" />
                    Adjust Position on Paper (Optional)
                  </span>
                  {showLayoutEditor ? (
                    <ChevronUp className="h-4 w-4 text-[var(--color-text-secondary)]" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-[var(--color-text-secondary)]" />
                  )}
                </button>

                {showLayoutEditor && (
                  <div className="border-t border-[var(--color-border)] pt-3">
                    <SheetLayoutEditor
                      layout={layoutSettings}
                      files={files}
                      onChange={setLayoutSettings}
                      onAutoArrange={() => recomputeLayoutFromSettings(printSettings)}
                    />
                  </div>
                )}
              </CardContent>
            </Card>

            <div className="flex justify-between pt-2">
              <Button variant="outline" onClick={() => setStep(1)}>
                <ArrowLeft className="h-4 w-4" /> Back
              </Button>
              <Button
                size="lg"
                onClick={async () => {
                  await saveConfigToServer(printSettings, layoutSettings);
                  setStep(3);
                }}
              >
                Preview & Send <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}

        {/* STEP 3: Preview & Submit */}
        {step === 3 && job && (
          <div className="space-y-4">
            <h2 className="text-xl font-semibold">Ready to Send to Counter</h2>

            <PrintPreviewPanel
              files={files}
              printSettings={printSettings}
              layoutSettings={layoutSettings}
              selectedPrinter={
                shopData?.printers.find((p) => p.id === printSettings.targetPrinterId) ??
                shopData?.printers.find((p) => p.is_default)
              }
            />

            <Card>
              <CardContent className="space-y-4 p-4 sm:p-5">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold">
                      Your Name (Optional)
                    </label>
                    <Input
                      placeholder="e.g. Rahul"
                      value={customerName}
                      onChange={(e) => {
                        setCustomerName(e.target.value);
                        localStorage.setItem('expressprint_customer_name', e.target.value);
                      }}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold">
                      WhatsApp / Mobile Number
                    </label>
                    <Input
                      type="tel"
                      placeholder="e.g. +919876543210"
                      value={customerWhatsapp}
                      onChange={(e) => {
                        setCustomerWhatsapp(e.target.value);
                        localStorage.setItem('expressprint_customer_whatsapp', e.target.value);
                      }}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold">
                      Note for Staff (Optional)
                    </label>
                    <Input
                      placeholder="e.g. Glossy paper please"
                      value={customerNote}
                      onChange={(e) => setCustomerNote(e.target.value)}
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2 rounded-[10px] bg-[var(--color-success-soft)] p-3 text-xs text-[var(--color-success-text)]">
                  <ShieldCheck className="h-4 w-4 shrink-0" />
                  <span>
                    Staff will verify your preview and start printing right away.
                  </span>
                </div>

                <div className="flex flex-wrap justify-between gap-3 pt-1">
                  <Button variant="secondary" onClick={() => setStep(2)}>
                    <ArrowLeft className="h-4 w-4" /> Back
                  </Button>
                  <Button size="lg" onClick={handleSubmitForApproval} disabled={busy}>
                    <Send className="h-4 w-4" />
                    {busy ? 'Sending...' : 'Print'}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </CustomerLayout>
  );
}
