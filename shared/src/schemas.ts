import { z } from 'zod';

export const point2DSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
});

export const documentCornersSchema = z.object({
  topLeft: point2DSchema,
  topRight: point2DSchema,
  bottomRight: point2DSchema,
  bottomLeft: point2DSchema,
});

export const cropRectSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().positive().max(1),
  height: z.number().positive().max(1),
});

export const editSettingsSchema = z.object({
  rotationDeg: z.number().min(-360).max(360).default(0),
  straightenDeg: z.number().min(-45).max(45).default(0),
  corners: documentCornersSchema.optional(),
  crop: cropRectSchema.optional(),
  brightness: z.number().min(-100).max(100).default(0),
  contrast: z.number().min(-100).max(100).default(0),
  saturation: z.number().min(-100).max(100).default(0),
  sharpness: z.number().min(0).max(100).default(0),
  filter: z.enum(['original', 'document_enhance', 'grayscale', 'bw_high_contrast']).default('original'),
  whiteBackgroundCleanup: z.boolean().default(false),
  autoDetected: z.boolean().optional(),
  zoom: z.number().min(0.25).max(5).optional(),
  naturalWidthPx: z.number().positive().optional(),
  naturalHeightPx: z.number().positive().optional(),
});

export const printMarginsSchema = z.object({
  top: z.number().min(0).max(100),
  right: z.number().min(0).max(100),
  bottom: z.number().min(0).max(100),
  left: z.number().min(0).max(100),
});

export const printSettingsSchema = z.object({
  paperSize: z.enum([
    'A4',
    'A3',
    'A5',
    'LETTER',
    'LEGAL',
    'PHOTO_4X6',
    'PHOTO_5X7',
    'PASSPORT_35X45',
    'PASSPORT_2X2',
    'ID_CARD',
    'CUSTOM',
  ]),
  customWidthMm: z.number().min(20).max(1200).optional(),
  customHeightMm: z.number().min(20).max(1500).optional(),
  orientation: z.enum(['portrait', 'landscape', 'auto']),
  colourMode: z.enum(['bw', 'grayscale', 'colour']),
  duplex: z.boolean(),
  copies: z.number().int().min(1).max(500),
  pageRangeMode: z.enum(['all', 'selected']),
  selectedPages: z.string().max(120).optional(),
  pagesPerSheet: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(6), z.literal(9), z.literal(16)]),
  marginPreset: z.enum(['normal', 'narrow', 'wide', 'none', 'custom']),
  marginsMm: printMarginsSchema,
  border: z.boolean(),
  borderless: z.boolean(),
  scalingMode: z.enum(['fit_page', 'actual_size', 'fill_page', 'custom_scale']),
  customScalePercent: z.number().min(10).max(400),
  targetPrinterId: z.string().uuid().nullable().optional(),
  idCardPreset: z.enum(['one_card', 'two_sets', 'four_sets', 'eight_sets', 'custom']).optional(),
  idCardSets: z.number().int().min(1).max(16).optional(),
  idCardSpacingMm: z.number().min(0).max(40).optional(),
  idCardCuttingGuides: z.boolean().optional(),
  idCardWidthMm: z.number().min(40).max(150).optional(),
  idCardHeightMm: z.number().min(30).max(120).optional(),
  photoWidthMm: z.number().min(15).max(300).optional(),
  photoHeightMm: z.number().min(15).max(400).optional(),
  photoSpacingMm: z.number().min(0).max(30).optional(),
  photosPerSheet: z.number().int().min(1).max(48).optional(),
});

export const sheetItemSchema = z.object({
  id: z.string().min(1),
  fileId: z.string().min(1),
  pageNumber: z.number().int().min(1),
  label: z.string().optional(),
  side: z.enum(['front', 'back', 'single']).optional(),
  sheetIndex: z.number().int().min(0),
  xMm: z.number(),
  yMm: z.number(),
  widthMm: z.number().positive(),
  heightMm: z.number().positive(),
  rotationDeg: z.number(),
  aspectRatio: z.number().positive(),
  zIndex: z.number().int().default(1),
});

export const layoutSettingsSchema = z.object({
  sheetWidthMm: z.number().positive(),
  sheetHeightMm: z.number().positive(),
  resolvedOrientation: z.enum(['portrait', 'landscape']),
  printableAreaMm: z.object({
    x: z.number().min(0),
    y: z.number().min(0),
    width: z.number().positive(),
    height: z.number().positive(),
  }),
  totalSheets: z.number().int().min(1),
  cuttingGuides: z.boolean(),
  items: z.array(sheetItemSchema),
});

export const serviceTypeSchema = z.enum([
  'document_printing',
  'photo_printing',
  'id_card_printing',
  'id_card_front_back',
  'multiple_images_sheet',
  'passport_photo',
  'scanned_document',
  'custom_size_printing',
  'pdf_printing',
  'other_printing',
]);

export const createJobSchema = z.object({
  shopId: z.string().uuid(),
  serviceType: serviceTypeSchema,
  customerName: z.string().trim().max(100).optional(),
  customerWhatsapp: z.string().trim().max(30).optional(),
  customerNote: z.string().trim().max(500).optional(),
});

export const updateJobConfigSchema = z.object({
  serviceType: serviceTypeSchema.optional(),
  printSettings: printSettingsSchema.optional(),
  layoutSettings: layoutSettingsSchema.optional(),
  customerName: z.string().trim().max(100).optional(),
  customerWhatsapp: z.string().trim().max(30).optional(),
  customerNote: z.string().trim().max(500).optional(),
});

export const approvalDecisionSchema = z.object({
  decision: z.enum(['approved', 'rejected', 'changes_requested']),
  notes: z.string().trim().max(1000).optional(),
});

export const printerConnectionTypeSchema = z.enum([
  'usb',
  'network_ipp',
  'local_agent',
  'virtual_pdf',
  'wifi',
  'wifi_direct',
  'bluetooth',
]);

export const printerSchema = z.object({
  name: z.string().trim().min(2).max(120),
  model: z.string().trim().min(1).max(120),
  connection_type: printerConnectionTypeSchema,
  system_printer_name: z.string().trim().max(200).nullable().optional(),
  default_paper_size: z.enum([
    'A4',
    'A3',
    'A5',
    'LETTER',
    'LEGAL',
    'PHOTO_4X6',
    'PHOTO_5X7',
    'PASSPORT_35X45',
    'PASSPORT_2X2',
    'ID_CARD',
    'CUSTOM',
  ]),
  is_default: z.boolean().default(false),
  status: z.enum(['online', 'offline', 'busy', 'error']).default('online'),
  capabilities: z.object({
    paperSizes: z.array(z.string()).min(1),
    supportsColour: z.boolean(),
    supportsDuplex: z.boolean(),
    supportsBorderless: z.boolean(),
    supportedFormats: z.array(z.string()),
    maxDpi: z.number().int().min(150).max(4800),
  }),
});

export const subscriptionPlanIdSchema = z.enum(['monthly', 'yearly', 'lifetime']);

export const createSubscriptionOrderSchema = z.object({
  planId: subscriptionPlanIdSchema,
  customerPhone: z
    .string()
    .trim()
    .regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number'),
  actionType: z.enum(['purchase', 'upgrade', 'renew']).optional(),
});

export const renewSubscriptionSchema = z.object({
  customerPhone: z
    .string()
    .trim()
    .regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number'),
});

export const adminUpdateSubscriptionStatusSchema = z.object({
  status: z.enum(['active', 'expired', 'cancelled', 'suspended']),
  reason: z.string().trim().min(3).max(500),
});

export const whatsappPreferencesSchema = z.object({
  whatsappNumber: z
    .string()
    .trim()
    .regex(/^\+?[1-9]\d{9,14}$/, 'Enter a valid WhatsApp number with country code (e.g. +919876543210)'),
  whatsappOptIn: z.boolean(),
});

export const reprintDocumentSchema = z.object({
  customerName: z.string().trim().max(100).optional(),
  customerNote: z.string().trim().max(500).optional(),
  serviceType: serviceTypeSchema.optional(),
});

export const sendManualWhatsAppSchema = z.object({
  whatsappNumber: z
    .string()
    .trim()
    .regex(/^\+?[1-9]\d{9,14}$/, 'Enter a valid WhatsApp number with country code (e.g. +919876543210)'),
  recipientName: z.string().trim().min(1).max(120).optional(),
  messageType: z.enum(['retention_template', 'custom_text']).default('retention_template'),
  customMessage: z.string().trim().max(1000).optional(),
});
