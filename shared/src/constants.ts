import type {
  EditSettings,
  JobStatus,
  MarginPreset,
  PaperSize,
  PrintMarginsMm,
  PrintSettings,
  RetainedDocumentStatus,
  ServiceType,
  SubscriptionPlan,
  SubscriptionStatus,
  WhatsAppDeliveryStatus,
} from './types.js';

export const PAPER_DIMENSIONS_MM: Record<Exclude<PaperSize, 'CUSTOM'>, { width: number; height: number; label: string }> = {
  A4: { width: 210, height: 297, label: 'A4 (210 × 297 mm)' },
  A3: { width: 297, height: 420, label: 'A3 (297 × 420 mm)' },
  A5: { width: 148, height: 210, label: 'A5 (148 × 210 mm)' },
  LETTER: { width: 215.9, height: 279.4, label: 'Letter (8.5 × 11 in)' },
  LEGAL: { width: 215.9, height: 355.6, label: 'Legal (8.5 × 14 in)' },
  PHOTO_4X6: { width: 101.6, height: 152.4, label: '4 × 6 in Photo' },
  PHOTO_5X7: { width: 127, height: 177.8, label: '5 × 7 in Photo' },
  PASSPORT_35X45: { width: 35, height: 45, label: 'Passport (35 × 45 mm)' },
  PASSPORT_2X2: { width: 50.8, height: 50.8, label: 'Passport (2 × 2 in)' },
  ID_CARD: { width: 85.6, height: 53.98, label: 'ID Card (CR80 85.6 × 54 mm)' },
};

export const MARGIN_PRESETS_MM: Record<Exclude<MarginPreset, 'custom'>, PrintMarginsMm> = {
  normal: { top: 10, right: 10, bottom: 10, left: 10 },
  narrow: { top: 5, right: 5, bottom: 5, left: 5 },
  wide: { top: 20, right: 20, bottom: 20, left: 20 },
  none: { top: 0, right: 0, bottom: 0, left: 0 },
};

export const DEFAULT_EDIT_SETTINGS: EditSettings = {
  rotationDeg: 0,
  straightenDeg: 0,
  brightness: 0,
  contrast: 0,
  saturation: 0,
  sharpness: 0,
  filter: 'original',
  whiteBackgroundCleanup: false,
  autoDetected: false,
  zoom: 1,
};

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  paperSize: 'A4',
  orientation: 'auto',
  colourMode: 'colour',
  duplex: false,
  copies: 1,
  pageRangeMode: 'all',
  pagesPerSheet: 1,
  marginPreset: 'normal',
  marginsMm: { ...MARGIN_PRESETS_MM.normal },
  border: false,
  borderless: false,
  scalingMode: 'fit_page',
  customScalePercent: 100,
  idCardPreset: 'one_card',
  idCardSets: 1,
  idCardSpacingMm: 8,
  idCardCuttingGuides: true,
  idCardWidthMm: 85.6,
  idCardHeightMm: 53.98,
  photoWidthMm: 35,
  photoHeightMm: 45,
  photoSpacingMm: 4,
  photosPerSheet: 8,
};

export const SUPPORTED_FILE_FORMATS = {
  documents: [
    { ext: 'pdf', mime: 'application/pdf', label: 'PDF Document', conversion: 'native' },
    { ext: 'doc', mime: 'application/msword', label: 'Word 97-2003 (.doc)', conversion: 'libreoffice' },
    { ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', label: 'Word Document (.docx)', conversion: 'mammoth_or_libreoffice' },
    { ext: 'txt', mime: 'text/plain', label: 'Plain Text (.txt)', conversion: 'pdf_text' },
    { ext: 'rtf', mime: 'application/rtf', label: 'Rich Text (.rtf)', conversion: 'libreoffice_or_text' },
    { ext: 'odt', mime: 'application/vnd.oasis.opendocument.text', label: 'OpenDocument Text (.odt)', conversion: 'libreoffice' },
  ],
  images: [
    { ext: 'jpg', mime: 'image/jpeg', label: 'JPEG Image', conversion: 'sharp' },
    { ext: 'jpeg', mime: 'image/jpeg', label: 'JPEG Image', conversion: 'sharp' },
    { ext: 'png', mime: 'image/png', label: 'PNG Image', conversion: 'sharp' },
    { ext: 'webp', mime: 'image/webp', label: 'WebP Image', conversion: 'sharp' },
    { ext: 'tiff', mime: 'image/tiff', label: 'TIFF Image', conversion: 'sharp' },
    { ext: 'tif', mime: 'image/tiff', label: 'TIFF Image', conversion: 'sharp' },
    { ext: 'heic', mime: 'image/heic', label: 'HEIC Photo', conversion: 'heic_if_supported' },
  ],
  other: [
    { ext: 'xls', mime: 'application/vnd.ms-excel', label: 'Excel 97-2003 (.xls)', conversion: 'sheetjs_or_libreoffice' },
    { ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', label: 'Excel Workbook (.xlsx)', conversion: 'sheetjs_or_libreoffice' },
    { ext: 'csv', mime: 'text/csv', label: 'CSV Table (.csv)', conversion: 'pdf_table' },
    { ext: 'ppt', mime: 'application/vnd.ms-powerpoint', label: 'PowerPoint 97-2003 (.ppt)', conversion: 'libreoffice' },
    { ext: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', label: 'PowerPoint (.pptx)', conversion: 'libreoffice' },
  ],
} as const;

export const ALL_SUPPORTED_EXTENSIONS = [
  ...SUPPORTED_FILE_FORMATS.documents.map((f) => f.ext),
  ...SUPPORTED_FILE_FORMATS.images.map((f) => f.ext),
  ...SUPPORTED_FILE_FORMATS.other.map((f) => f.ext),
];

export const DEFAULT_SHOP_SERVICES: Array<{
  service_name: string;
  service_type: ServiceType;
  description: string;
  icon: string;
  sort_order: number;
  configuration: Record<string, unknown>;
}> = [
  {
    service_name: 'Document Printing',
    service_type: 'document_printing',
    description: 'Print PDFs, Word docs, assignments, notes, and forms on A4/A3/Letter.',
    icon: 'FileText',
    sort_order: 1,
    configuration: { defaultPaperSize: 'A4', allowMultipleFiles: true },
  },
  {
    service_name: 'Photo Printing',
    service_type: 'photo_printing',
    description: 'High-clarity 4×6, 5×7, or custom photo prints with enhancement.',
    icon: 'Image',
    sort_order: 2,
    configuration: { defaultPaperSize: 'PHOTO_4X6', colourMode: 'colour', allowMultipleFiles: true },
  },
  {
    service_name: 'ID Card Printing',
    service_type: 'id_card_printing',
    description: 'Clean single or multiple ID cards aligned accurately on A4.',
    icon: 'CreditCard',
    sort_order: 3,
    configuration: { defaultPaperSize: 'A4', idCardPreset: 'one_card', idCardCuttingGuides: true },
  },
  {
    service_name: 'Front and Back ID Card Copy',
    service_type: 'id_card_front_back',
    description: 'Capture or upload both sides of an ID card and arrange 1 to 8 sets on A4.',
    icon: 'IdCard',
    sort_order: 4,
    configuration: { defaultPaperSize: 'A4', requiresFrontBack: true, idCardPreset: 'two_sets', idCardCuttingGuides: true },
  },
  {
    service_name: 'Multiple Images on One Sheet',
    service_type: 'multiple_images_sheet',
    description: 'Smartly combine multiple screenshots, certificates, or photos onto A4.',
    icon: 'LayoutGrid',
    sort_order: 5,
    configuration: { defaultPaperSize: 'A4', pagesPerSheet: 4, allowMultipleFiles: true },
  },
  {
    service_name: 'Passport Photo Printing',
    service_type: 'passport_photo',
    description: 'Auto-tile passport size photos (35×45 mm or 2×2 in) on a single sheet.',
    icon: 'UserSquare2',
    sort_order: 6,
    configuration: { defaultPaperSize: 'PHOTO_4X6', photoWidthMm: 35, photoHeightMm: 45, photosPerSheet: 8 },
  },
  {
    service_name: 'Scanned Document Printing',
    service_type: 'scanned_document',
    description: 'Camera scan with auto corner detection, perspective fix & white cleanup.',
    icon: 'ScanLine',
    sort_order: 7,
    configuration: { defaultPaperSize: 'A4', colourMode: 'bw' },
  },
  {
    service_name: 'Custom Size Printing',
    service_type: 'custom_size_printing',
    description: 'Specify custom sheet width, height, margins, and scaling percentage.',
    icon: 'Maximize2',
    sort_order: 8,
    configuration: { defaultPaperSize: 'CUSTOM' },
  },
  {
    service_name: 'PDF Printing',
    service_type: 'pdf_printing',
    description: 'Fast multi-page PDF printing with page range, N-up, and duplex options.',
    icon: 'FileCheck2',
    sort_order: 9,
    configuration: { defaultPaperSize: 'A4', allowMultipleFiles: true },
  },
  {
    service_name: 'Other Printing Services',
    service_type: 'other_printing',
    description: 'Spreadsheets, presentations, certificates, and special shop requests.',
    icon: 'Printer',
    sort_order: 10,
    configuration: { defaultPaperSize: 'A4', allowMultipleFiles: true },
  },
];

export const JOB_STATUS_META: Record<
  JobStatus,
  { label: string; customerMessage: string; tone: 'neutral' | 'info' | 'warning' | 'success' | 'danger' }
> = {
  uploaded: {
    label: 'Uploaded',
    customerMessage: 'Document uploaded successfully. Preparing preview...',
    tone: 'info',
  },
  processing: {
    label: 'Processing',
    customerMessage: 'Processing your document for optimal print layout...',
    tone: 'info',
  },
  pending_review: {
    label: 'Pending Review',
    customerMessage: 'Waiting for admin review and printing permission.',
    tone: 'warning',
  },
  admin_reviewing: {
    label: 'Admin Reviewing',
    customerMessage: 'Admin is reviewing your document and print layout.',
    tone: 'info',
  },
  changes_requested: {
    label: 'Changes Requested',
    customerMessage: 'Admin requested changes. Please review notes and resubmit.',
    tone: 'warning',
  },
  approved: {
    label: 'Approved',
    customerMessage: 'Approved for printing! Waiting in the printer queue.',
    tone: 'success',
  },
  rejected: {
    label: 'Rejected',
    customerMessage: 'Request rejected by the print shop admin.',
    tone: 'danger',
  },
  queued_for_print: {
    label: 'Queued for Print',
    customerMessage: 'Queued on the shop printer. Printing will start shortly.',
    tone: 'info',
  },
  printing: {
    label: 'Printing',
    customerMessage: 'Printing in progress at the shop.',
    tone: 'info',
  },
  printed: {
    label: 'Printed',
    customerMessage: 'Document has been printed and is undergoing final check.',
    tone: 'success',
  },
  completed: {
    label: 'Completed',
    customerMessage: 'Printing completed! Please collect your prints from the counter.',
    tone: 'success',
  },
  failed: {
    label: 'Failed',
    customerMessage: 'Printing encountered an error. Shop staff has been notified.',
    tone: 'danger',
  },
  cancelled: {
    label: 'Cancelled',
    customerMessage: 'Print job was cancelled.',
    tone: 'neutral',
  },
};

export const PRINTABLE_APPROVED_STATUSES: JobStatus[] = ['approved', 'queued_for_print'];

export const DEFAULT_SUBSCRIPTION_PLANS: SubscriptionPlan[] = [
  {
    id: 'monthly',
    name: 'Monthly Plan',
    description: 'Full access to subscription-protected Express Print software features billed monthly.',
    price_inr: 399,
    currency: 'INR',
    billing_period: 'monthly',
    duration_months: 1,
    duration_days: 30,
    is_lifetime: false,
    badge: null,
    features: [
      'Access to Pro Print Studio & saved presets',
      'Cloud document preset archive & priority pass',
      'Verified PDF invoice & GST-ready receipts',
      'Instant manual renewal anytime',
      'Software access only (physical print charges remain separate)',
    ],
    active: true,
    sort_order: 1,
  },
  {
    id: 'yearly',
    name: 'Yearly Plan',
    description: 'Full year of Express Print software features with 2+ months of savings compared to monthly.',
    price_inr: 3999,
    currency: 'INR',
    billing_period: 'yearly',
    duration_months: 12,
    duration_days: 365,
    is_lifetime: false,
    badge: 'Best Value',
    features: [
      'Full 12 months access to all Pro Print Studio features',
      'Save ₹789/year compared to Monthly billing',
      'Cloud document preset archive & priority pass',
      'Verified PDF invoice & payment history',
      'Software access only (physical print charges remain separate)',
    ],
    active: true,
    sort_order: 2,
  },
  {
    id: 'lifetime',
    name: 'Lifetime Plan',
    description: 'Pay once for permanent access to Express Print subscription-protected software features.',
    price_inr: 9999,
    currency: 'INR',
    billing_period: 'lifetime',
    duration_months: null,
    duration_days: null,
    is_lifetime: true,
    badge: 'One-Time Payment',
    features: [
      'Permanent lifetime access to software features',
      'No recurring renewal fees ever',
      'Cloud document preset archive & priority pass',
      'Verified PDF receipt & priority software updates',
      'Software access only — excludes physical printing, paper, ink & delivery',
    ],
    active: true,
    sort_order: 3,
  },
];

export const SUBSCRIPTION_STATUS_META: Record<
  SubscriptionStatus,
  { label: string; tone: 'info' | 'warning' | 'success' | 'danger' | 'neutral' }
> = {
  pending: { label: 'Payment Pending', tone: 'warning' },
  active: { label: 'Active', tone: 'success' },
  expired: { label: 'Expired', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  suspended: { label: 'Suspended', tone: 'danger' },
};

export const DOCUMENT_RETENTION_DAYS = 30;

export const RETENTION_STATUS_META: Record<
  RetainedDocumentStatus,
  { label: string; tone: 'info' | 'warning' | 'success' | 'danger' | 'neutral' }
> = {
  active: { label: 'Retained (30d)', tone: 'success' },
  expired: { label: 'Expired', tone: 'warning' },
  deleted: { label: 'Deleted', tone: 'neutral' },
  deletion_failed: { label: 'Deletion Failed', tone: 'danger' },
};

export const WHATSAPP_STATUS_META: Record<
  WhatsAppDeliveryStatus | 'not_sent',
  { label: string; tone: 'info' | 'warning' | 'success' | 'danger' | 'neutral' }
> = {
  not_sent: { label: 'Not Requested', tone: 'neutral' },
  pending: { label: 'Pending', tone: 'warning' },
  sent: { label: 'Sent', tone: 'info' },
  delivered: { label: 'Delivered', tone: 'success' },
  read: { label: 'Read', tone: 'success' },
  failed: { label: 'Failed', tone: 'danger' },
};
