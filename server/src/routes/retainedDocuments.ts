import { Router } from 'express';
import { reprintDocumentSchema } from '@smartprint/shared';
import { requireCustomerOrOperator } from '../middleware/auth.js';
import {
  downloadRetainedDocument,
  getUserRetainedDocuments,
  reprintRetainedDocument,
} from '../services/retentionService.js';

export const retainedDocumentsRouter = Router();

// List customer/user retained documents with 30-day expiry countdown & reprint eligibility
retainedDocumentsRouter.get('/', requireCustomerOrOperator, async (req, res, next) => {
  try {
    const shopId = typeof req.query.shopId === 'string' ? req.query.shopId : undefined;
    const documents = await getUserRetainedDocuments({
      userId: req.authUser?.id,
      guestSessionId: req.guestSessionId,
      shopId,
    });
    res.json({ documents });
  } catch (err) {
    next(err);
  }
});

// Download an active retained document to device Files
retainedDocumentsRouter.get('/:id/download', requireCustomerOrOperator, async (req, res, next) => {
  try {
    const retainedDocId = String(req.params.id);
    const { buffer, filename, mimeType } = await downloadRetainedDocument({
      retainedDocId,
      authUser: req.authUser,
      guestSessionId: req.guestSessionId,
    });
    const safeFileName = filename.replace(/["\r\n]/g, '_');
    res.setHeader('Content-Type', mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

// Create a reprint job from an active (non-expired) retained document without re-uploading
retainedDocumentsRouter.post('/:id/reprint', requireCustomerOrOperator, async (req, res, next) => {
  try {
    const retainedDocId = String(req.params.id);
    const body = reprintDocumentSchema.parse(req.body ?? {});
    const result = await reprintRetainedDocument({
      retainedDocId,
      authUser: req.authUser,
      guestSessionId: req.guestSessionId,
      customerName: body.customerName,
      customerNote: body.customerNote,
      serviceType: body.serviceType,
      req,
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});
