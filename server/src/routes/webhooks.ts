import { Router } from 'express';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  processWhatsAppWebhookPayload,
  verifyWhatsAppWebhookSignature,
} from '../services/whatsappService.js';

export const webhooksRouter = Router();

// Meta WhatsApp Webhook Subscription Verification (GET)
webhooksRouter.get('/whatsapp', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (
    mode === 'subscribe' &&
    env.WHATSAPP_WEBHOOK_VERIFY_TOKEN &&
    token === env.WHATSAPP_WEBHOOK_VERIFY_TOKEN
  ) {
    res.status(200).send(String(challenge ?? ''));
    return;
  }

  res.status(403).send('Forbidden');
});

// Meta WhatsApp Cloud API Delivery Status Webhook (POST)
webhooksRouter.post('/whatsapp', async (req, res, next) => {
  try {
    const signatureHeader = req.headers['x-hub-signature-256'] as string | undefined;
    const rawBody = req.rawBody ?? JSON.stringify(req.body ?? {});

    if (
      !verifyWhatsAppWebhookSignature({
        signatureHeader,
        rawBody,
      })
    ) {
      throw new AppError('Invalid Meta WhatsApp webhook signature', 401, 'INVALID_WHATSAPP_SIGNATURE');
    }

    const result = await processWhatsAppWebhookPayload((req.body ?? {}) as Record<string, unknown>);
    res.status(200).json({ ok: true, ...result });
  } catch (err) {
    next(err);
  }
});
