export type UserRole = 'super_admin' | 'admin' | 'staff' | 'customer';

export type JobStatus =
  | 'uploaded'
  | 'processing'
  | 'pending_review'
  | 'admin_reviewing'
  | 'changes_requested'
  | 'approved'
  | 'rejected'
  | 'queued_for_print'
  | 'printing'
  | 'printed'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type ServiceType =
  | 'document_printing'
  | 'photo_printing'
  | 'id_card_printing'
  | 'id_card_front_back'
  | 'multiple_images_sheet'
  | 'passport_photo'
  | 'scanned_document'
  | 'custom_size_printing'
  | 'pdf_printing'
  | 'other_printing';

export type PaperSize =
  | 'A4'
  | 'A3'
  | 'A5'
  | 'LETTER'
  | 'LEGAL'
  | 'PHOTO_4X6'
  | 'PHOTO_5X7'
  | 'PASSPORT_35X45'
  | 'PASSPORT_2X2'
  | 'ID_CARD'
  | 'CUSTOM';

export type Orientation = 'portrait' | 'landscape' | 'auto';

export type ColourMode = 'bw' | 'grayscale' | 'colour';

export type ScalingMode = 'fit_page' | 'actual_size' | 'fill_page' | 'custom_scale';

export type MarginPreset = 'normal' | 'narrow' | 'wide' | 'none' | 'custom';

export type IdCardPreset = 'one_card' | 'two_sets' | 'four_sets' | 'eight_sets' | 'custom';

export interface Point2D {
  x: number; // normalized 0..1 relative to image width
  y: number; // normalized 0..1 relative to image height
}

export interface DocumentCorners {
  topLeft: Point2D;
  topRight: Point2D;
  bottomRight: Point2D;
  bottomLeft: Point2D;
}

export interface CropRect {
  x: number; // 0..1
  y: number; // 0..1
  width: number; // 0..1
  height: number; // 0..1
}

export type FilterPreset = 'original' | 'document_enhance' | 'grayscale' | 'bw_high_contrast';

export interface EditSettings {
  rotationDeg: number; // 90-deg increments
  straightenDeg: number; // -45 to +45 fine rotation
  corners?: DocumentCorners;
  crop?: CropRect;
  brightness: number; // -100 to 100
  contrast: number; // -100 to 100
  saturation: number; // -100 to 100
  sharpness: number; // 0 to 100
  filter: FilterPreset;
  whiteBackgroundCleanup: boolean;
  autoDetected?: boolean;
  zoom?: number;
  naturalWidthPx?: number;
  naturalHeightPx?: number;
}

export interface PrintMarginsMm {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PrintSettings {
  paperSize: PaperSize;
  customWidthMm?: number;
  customHeightMm?: number;
  orientation: Orientation;
  colourMode: ColourMode;
  duplex: boolean;
  copies: number;
  pageRangeMode: 'all' | 'selected';
  selectedPages?: string; // e.g. "1-3,5"
  pagesPerSheet: 1 | 2 | 4 | 6 | 9 | 16;
  marginPreset: MarginPreset;
  marginsMm: PrintMarginsMm;
  border: boolean;
  borderless: boolean;
  scalingMode: ScalingMode;
  customScalePercent: number;
  targetPrinterId?: string | null;
  // ID Card specific
  idCardPreset?: IdCardPreset;
  idCardSets?: number;
  idCardSpacingMm?: number;
  idCardCuttingGuides?: boolean;
  idCardWidthMm?: number;
  idCardHeightMm?: number;
  // Photo specific
  photoWidthMm?: number;
  photoHeightMm?: number;
  photoSpacingMm?: number;
  photosPerSheet?: number;
}

export interface SheetItem {
  id: string;
  fileId: string;
  pageNumber: number;
  label?: string;
  side?: 'front' | 'back' | 'single';
  sheetIndex: number; // 0-based page sheet index
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  rotationDeg: number;
  aspectRatio: number;
  zIndex: number;
}

export interface LayoutSettings {
  sheetWidthMm: number;
  sheetHeightMm: number;
  resolvedOrientation: 'portrait' | 'landscape';
  printableAreaMm: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  totalSheets: number;
  cuttingGuides: boolean;
  items: SheetItem[];
}

export interface Shop {
  id: string;
  name: string;
  logo_url: string | null;
  qr_code_url: string | null;
  public_slug: string;
  welcome_message: string;
  instructions: string;
  contact_phone: string | null;
  contact_email: string | null;
  address: string | null;
  qr_enabled: boolean;
  qr_version: number;
  retention_days: number;
  active: boolean;
  created_at: string;
}

export interface ShopQrCode {
  id: string;
  shop_id: string;
  label: string;
  branch_name: string | null;
  printer_id: string | null;
  token: string;
  target_url: string;
  enabled: boolean;
  is_primary: boolean;
  created_at: string;
}

export interface ShopServiceConfig {
  id: string;
  shop_id: string;
  service_name: string;
  service_type: ServiceType;
  description: string;
  icon: string;
  enabled: boolean;
  sort_order: number;
  configuration: Partial<PrintSettings> & {
    defaultPaperSize?: PaperSize;
    allowMultipleFiles?: boolean;
    requiresFrontBack?: boolean;
  };
}

export interface PrinterCapabilities {
  paperSizes: PaperSize[];
  supportsColour: boolean;
  supportsDuplex: boolean;
  supportsBorderless: boolean;
  supportedFormats: string[];
  maxDpi: number;
}

export type PrinterConnectionType =
  | 'usb'
  | 'network_ipp'
  | 'local_agent'
  | 'virtual_pdf'
  | 'wifi'
  | 'wifi_direct'
  | 'bluetooth';

export interface Printer {
  id: string;
  shop_id: string;
  name: string;
  model: string;
  connection_type: PrinterConnectionType;
  system_printer_name: string | null;
  capabilities: PrinterCapabilities;
  default_paper_size: PaperSize;
  status: 'online' | 'offline' | 'busy' | 'error';
  is_default: boolean;
  last_seen_at: string | null;
}

export interface PrintJobFile {
  id: string;
  job_id: string;
  original_path: string;
  processed_path: string | null;
  file_type: string;
  mime_type: string;
  file_name: string;
  file_size_bytes: number;
  page_count: number;
  sequence_number: number;
  side: 'front' | 'back' | 'single';
  edit_settings: EditSettings;
  signed_original_url?: string;
  signed_processed_url?: string;
}

export interface PrintJob {
  id: string;
  job_number: string;
  shop_id: string;
  customer_id: string | null;
  customer_session_id: string;
  customer_name: string | null;
  customer_whatsapp?: string | null;
  customer_note: string | null;
  status: JobStatus;
  service_type: ServiceType;
  original_file_path: string | null;
  processed_file_path: string | null;
  file_name: string;
  file_type: string;
  page_count: number;
  sheet_count: number;
  paper_size: PaperSize;
  orientation: Orientation;
  colour_mode: ColourMode;
  copies: number;
  print_settings: PrintSettings;
  layout_settings: LayoutSettings;
  preview_path: string | null;
  current_version: number;
  admin_notes: string | null;
  selected_printer_id: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
  files?: PrintJobFile[];
  approval?: PrintApproval | null;
}

export interface PrintApproval {
  id: string;
  job_id: string;
  admin_id: string;
  approved_version: number;
  approved_settings: PrintSettings;
  approved_layout: LayoutSettings;
  approved_preview_path: string | null;
  approval_status: 'approved' | 'invalidated' | 'rejected';
  notes: string | null;
  approved_at: string;
}

export interface PrintJobHistoryEntry {
  id: string;
  job_id: string;
  previous_status: JobStatus | null;
  new_status: JobStatus;
  changed_by: string | null;
  actor_role: UserRole;
  notes: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

export interface Profile {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  shop_id: string | null;
  active: boolean;
  created_at: string;
}

export interface NotificationItem {
  id: string;
  shop_id: string;
  recipient_user_id: string | null;
  recipient_session_id: string | null;
  job_id: string | null;
  title: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'error';
  read: boolean;
  created_at: string;
}

export type SubscriptionPlanId = 'monthly' | 'yearly' | 'lifetime';
export type BillingPeriod = 'monthly' | 'yearly' | 'lifetime';
export type SubscriptionStatus = 'pending' | 'active' | 'expired' | 'cancelled' | 'suspended';
export type SubscriptionPaymentStatus = 'pending' | 'success' | 'failed' | 'user_dropped' | 'cancelled' | 'refunded';
export type WebhookProcessingStatus =
  | 'not_received'
  | 'processed'
  | 'duplicate_ignored'
  | 'invalid_signature'
  | 'amount_mismatch';

export interface SubscriptionPlan {
  id: SubscriptionPlanId;
  name: string;
  description: string;
  price_inr: number;
  currency: string;
  billing_period: BillingPeriod;
  duration_months: number | null;
  duration_days: number | null;
  is_lifetime: boolean;
  badge: string | null;
  features: string[];
  active: boolean;
  sort_order: number;
}

export interface UserSubscription {
  id: string;
  user_id: string;
  shop_id: string | null;
  plan_id: SubscriptionPlanId;
  plan_name: string;
  price: number;
  currency: string;
  billing_period: BillingPeriod;
  status: SubscriptionStatus;
  start_date: string | null;
  expiry_date: string | null;
  is_lifetime: boolean;
  cashfree_order_id: string | null;
  cashfree_payment_id: string | null;
  payment_status: string;
  webhook_status: string;
  amount_paid: number;
  purchased_at: string;
  created_at: string;
  updated_at: string;
  remaining_days?: number | null;
}

export interface SubscriptionTransaction {
  id: string;
  subscription_id: string | null;
  user_id: string;
  plan_id: SubscriptionPlanId;
  plan_name: string;
  action_type: 'purchase' | 'upgrade' | 'renew';
  amount: number;
  currency: string;
  cashfree_order_id: string;
  cashfree_payment_id: string | null;
  payment_session_id: string | null;
  payment_status: SubscriptionPaymentStatus;
  webhook_status: WebhookProcessingStatus;
  payment_method: string | null;
  gateway_message: string | null;
  refund_status: string | null;
  refund_amount: number | null;
  verified_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AdminSubscriptionStats {
  totalSubscribers: number;
  monthlySubscribers: number;
  yearlySubscribers: number;
  lifetimeSubscribers: number;
  activeSubscriptions: number;
  expiredSubscriptions: number;
  verifiedRevenueInr: number;
  failedPayments: number;
  pendingPayments: number;
}

export type RetainedDocumentStatus = 'active' | 'expired' | 'deleted' | 'deletion_failed';

export interface RetainedDocument {
  id: string;
  file_id: string | null;
  job_id: string | null;
  shop_id: string;
  user_id: string | null;
  customer_session_id: string;
  user_display_name: string | null;
  customer_whatsapp?: string | null;
  original_filename: string;
  file_type: string;
  mime_type: string;
  file_size_bytes: number;
  page_count: number;
  original_storage_path: string | null;
  processed_storage_path: string | null;
  uploaded_at: string;
  expires_at: string;
  document_status: RetainedDocumentStatus;
  deletion_attempts: number;
  last_deletion_error: string | null;
  next_retry_at: string | null;
  deleted_at: string | null;
  reprint_count: number;
  last_reprinted_at: string | null;
  created_at: string;
  updated_at: string;
  remaining_days?: number;
  reprint_eligible?: boolean;
  whatsapp_status?: WhatsAppDeliveryStatus | 'not_sent';
  user_whatsapp_number?: string | null;
  shop_slug?: string;
}

export type WhatsAppDeliveryStatus = 'pending' | 'sent' | 'delivered' | 'read' | 'failed';

export interface WhatsAppNotification {
  id: string;
  retained_document_id: string | null;
  job_id: string | null;
  shop_id: string | null;
  user_id: string | null;
  customer_session_id: string | null;
  recipient_name: string;
  whatsapp_number: string;
  template_name: string;
  idempotency_key: string;
  meta_message_id: string | null;
  delivery_status: WhatsAppDeliveryStatus;
  retry_count: number;
  max_retries: number;
  next_retry_at: string | null;
  error_code: string | null;
  error_message: string | null;
  template_variables: Record<string, string>;
  rendered_preview: string;
  sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  failed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface DocumentDeletionLog {
  id: string;
  retained_document_id: string;
  original_filename: string;
  deleted_paths: string[];
  status: 'deleted' | 'failed' | 'skipped';
  attempt_number: number;
  error_message: string | null;
  triggered_by: string;
  created_at: string;
}

export interface AdminRetentionStats {
  totalRetainedDocuments: number;
  expiringWithin7Days: number;
  expiredDocuments: number;
  successfullyDeletedDocuments: number;
  failedDeletionAttempts: number;
  whatsappMessagesSent: number;
  whatsappDeliveryFailures: number;
}
