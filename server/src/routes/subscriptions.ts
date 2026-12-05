import { Router } from 'express';
import {
  createSubscriptionOrderSchema,
  renewSubscriptionSchema,
} from '@smartprint/shared';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { requireActiveSubscription } from '../middleware/subscription.js';
import {
  createSubscriptionOrder,
  generateSubscriptionInvoicePdf,
  getSubscriptionPlans,
  getUserSubscriptionAccess,
  getUserSubscriptionHistory,
  verifyPaymentOrder,
} from '../services/subscriptionService.js';

export const subscriptionsRouter = Router();

// Public: list the 3 DB subscription plans
subscriptionsRouter.get('/plans', async (_req, res, next) => {
  try {
    const plans = await getSubscriptionPlans();
    res.json({ plans });
  } catch (err) {
    next(err);
  }
});

// Authenticated: get current user's subscription (with automatic expiry check)
subscriptionsRouter.get('/current', requireAuth, async (req, res, next) => {
  try {
    const access = await getUserSubscriptionAccess(req.authUser!.id);
    res.json({
      hasAccess: access.hasAccess,
      subscription: access.activeSubscription ?? access.latestSubscription,
      activeSubscription: access.activeSubscription,
      latestSubscription: access.latestSubscription,
    });
  } catch (err) {
    next(err);
  }
});

// Authenticated: get subscription & Cashfree payment history
subscriptionsRouter.get('/history', requireAuth, async (req, res, next) => {
  try {
    const history = await getUserSubscriptionHistory(req.authUser!.id);
    res.json(history);
  } catch (err) {
    next(err);
  }
});

// Authenticated: create Cashfree order for selected DB plan
subscriptionsRouter.post('/create-order', requireAuth, async (req, res, next) => {
  try {
    const body = createSubscriptionOrderSchema.parse(req.body);
    const result = await createSubscriptionOrder({
      user: req.authUser!,
      planId: body.planId,
      customerPhone: body.customerPhone,
      actionType: body.actionType,
      req,
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

// Authenticated: manual renewal for current or latest Monthly/Yearly plan (no silent auto-billing)
subscriptionsRouter.post('/renew', requireAuth, async (req, res, next) => {
  try {
    const body = renewSubscriptionSchema.parse(req.body);
    const access = await getUserSubscriptionAccess(req.authUser!.id);
    const target = access.activeSubscription ?? access.latestSubscription;

    if (!target) {
      throw new AppError('No prior subscription found to renew. Select a plan on /pricing.', 404);
    }
    if (target.is_lifetime || target.plan_id === 'lifetime') {
      throw new AppError('Lifetime plans never expire and do not require renewal.', 400, 'LIFETIME_NO_RENEW');
    }

    const result = await createSubscriptionOrder({
      user: req.authUser!,
      planId: target.plan_id,
      customerPhone: body.customerPhone,
      actionType: 'renew',
      req,
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

// Authenticated: verify Cashfree payment status server-side before activating
subscriptionsRouter.get('/verify-payment/:orderId', requireAuth, async (req, res, next) => {
  try {
    const orderId = String(req.params.orderId);
    const verification = await verifyPaymentOrder({
      orderId,
      requestingUser: req.authUser!,
    });
    res.json(verification);
  } catch (err) {
    next(err);
  }
});

// Authenticated (owner or admin): download official PDF receipt
subscriptionsRouter.get('/invoice/:id', requireAuth, async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const { pdfBuffer, filename } = await generateSubscriptionInvoicePdf({
      idOrOrderId: id,
      requestingUser: req.authUser!,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(pdfBuffer);
  } catch (err) {
    next(err);
  }
});

// Subscription-protected feature endpoint (backend enforcement!)
subscriptionsRouter.get(
  '/pro-features',
  requireAuth,
  requireActiveSubscription({ allowSuperAdmin: true }),
  async (req, res, next) => {
    try {
      const access = await getUserSubscriptionAccess(req.authUser!.id);
      res.json({
        unlocked: true,
        subscription: access.activeSubscription,
        features: [
          {
            id: 'priority_queue_pass',
            name: 'Priority Counter Pass',
            description: 'Generate reusable quick-print preset bundles for faster walk-in printing.',
            status: 'ready',
          },
          {
            id: 'cloud_preset_library',
            name: 'Saved A4 / ID Layout Templates',
            description: 'Store custom margin, N-up, and photo spacing profiles across sessions.',
            status: 'ready',
          },
          {
            id: 'verified_gst_receipts',
            name: 'Instant PDF Receipt Archive',
            description: 'Download signed payment receipts anytime for reimbursement or accounting.',
            status: 'ready',
          },
        ],
        note: 'Software subscription features only. Physical printing, paper, ink, and delivery remain separate.',
      });
    } catch (err) {
      next(err);
    }
  }
);
