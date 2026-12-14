import { apiFetch } from '@/lib/api';
import { triggerDirectPrint } from '@/lib/printDispatch';

export interface ReviewDecisionResult {
  dispatched: boolean;
  mode?: string;
  printablePdfUrl?: string;
}

export const QUICK_REVIEW_REASONS = [
  'Blurry or unreadable scan',
  'Missing back side / incomplete pages',
  'Wrong document or paper size',
  'Cut off or poorly cropped edges',
] as const;

/**
 * Approves a print job on the backend (recording an immutable print_approvals row)
 * and optionally dispatches it straight to the chosen printer in one operator flow.
 */
export async function submitAdminApproval(params: {
  jobId: string;
  shopId?: string;
  printerId?: string;
  notes?: string;
  copies?: number;
  duplex?: boolean;
  jobNumber?: string;
}): Promise<ReviewDecisionResult> {
  await apiFetch(`/jobs/${params.jobId}/review`, {
    method: 'POST',
    body: JSON.stringify({
      decision: 'approved',
      notes: params.notes?.trim() || undefined,
    }),
  });

  if (!params.printerId) {
    return { dispatched: false };
  }

  const dispatchRes = await apiFetch<{
    printablePdfUrl?: string;
    deliveredByServer?: boolean;
    escPosTicketBase64?: string | null;
    mode: string;
    printer?: { name?: string; system_printer_name?: string | null; connection_type?: string };
  }>(
    `/printers/dispatch/${params.jobId}`,
    {
      method: 'POST',
      body: JSON.stringify({ printerId: params.printerId }),
    }
  );

  if (dispatchRes.mode !== 'local_agent' && (dispatchRes.printablePdfUrl || dispatchRes.deliveredByServer)) {
    await triggerDirectPrint(dispatchRes.printablePdfUrl || '', {
      shopId: params.shopId,
      printerName: dispatchRes.printer?.name,
      systemPrinterName: dispatchRes.printer?.system_printer_name,
      connectionType: dispatchRes.printer?.connection_type || dispatchRes.mode,
      deliveredByServer: dispatchRes.deliveredByServer,
      escPosTicketBase64: dispatchRes.escPosTicketBase64,
      copies: params.copies,
      duplex: params.duplex,
      jobNumber: params.jobNumber,
    });
  }

  return {
    dispatched: true,
    mode: dispatchRes.mode,
    printablePdfUrl: dispatchRes.printablePdfUrl,
  };
}
