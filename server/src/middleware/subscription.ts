import type { NextFunction, Request, Response } from 'express';
import { getUserSubscriptionAccess } from '../services/subscriptionService.js';

/**
 * Enforces an active (or permanent Lifetime) subscription on subscription-protected routes.
 * Preserves existing admin permissions when allowAdminBypass is enabled, or strictly checks user subscription.
 */
export function requireActiveSubscription(options?: { allowSuperAdmin?: boolean }) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.authUser) {
        res.status(401).json({ error: 'Authentication required', code: 'AUTH_REQUIRED' });
        return;
      }

      if (options?.allowSuperAdmin && req.authUser.role === 'super_admin') {
        next();
        return;
      }

      const access = await getUserSubscriptionAccess(req.authUser.id);
      if (access.hasAccess) {
        next();
        return;
      }

      const expired = access.latestSubscription?.status === 'expired';
      res.status(403).json({
        error: expired
          ? 'Your subscription has expired. Please renew a plan to continue accessing protected features.'
          : 'An active Monthly, Yearly, or Lifetime subscription is required to access this feature.',
        code: expired ? 'SUBSCRIPTION_EXPIRED' : 'SUBSCRIPTION_REQUIRED',
        subscriptionStatus: access.latestSubscription?.status ?? 'none',
        pricingPath: '/pricing',
      });
    } catch (err) {
      next(err);
    }
  };
}
