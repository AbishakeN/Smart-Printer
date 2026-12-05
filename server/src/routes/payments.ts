import { Router } from 'express';
import { processCashfreeWebhook } from '../services/subscriptionService.js';

export const paymentsRouter = Router();

// Public server-to-server Cashfree Webhook handler (HMAC-SHA256 verified against rawBody)
paymentsRouter.post('/cashfree/webhook', async (req, res, next) => {
  try {
    const signature = req.headers['x-webhook-signature'] as string | undefined;
    const timestamp = req.headers['x-webhook-timestamp'] as string | undefined;
    const rawBody = req.rawBody ?? JSON.stringify(req.body ?? {});

    const result = await processCashfreeWebhook({
      signature,
      timestamp,
      rawBody,
      payload: (req.body ?? {}) as Record<string, unknown>,
    });

    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});
