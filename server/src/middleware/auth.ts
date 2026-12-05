import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { UserRole } from '@smartprint/shared';
import { env } from '../config/env.js';
import { getSupabaseAdmin } from '../config/supabase.js';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  shopId: string | null;
  canPrintApproved: boolean;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthUser;
      guestSessionId?: string;
      isPrintAgent?: boolean;
      rawBody?: string;
    }
  }
}

export function createSignedGuestToken(sessionId: string): string {
  const hmac = crypto.createHmac('sha256', env.GUEST_SESSION_SECRET).update(sessionId).digest('hex');
  return `${sessionId}.${hmac}`;
}

export function verifySignedGuestToken(token: string | undefined): string | null {
  if (!token || !token.includes('.')) return null;
  const [sessionId, sig] = token.split('.');
  if (!sessionId || !sig || sessionId.length < 8 || sessionId.length > 128) return null;
  const expected = crypto.createHmac('sha256', env.GUEST_SESSION_SECRET).update(sessionId).digest('hex');
  try {
    if (crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expected, 'hex'))) {
      return sessionId;
    }
  } catch {
    return null;
  }
  return null;
}

const AUTH_CACHE_TTL_MS = 20_000;
const authCache = new Map<string, { user: AuthUser | null; expiresAt: number }>();

function hashTokenKey(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function invalidateAuthCache(): void {
  authCache.clear();
}

export async function attachIdentity(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (token) {
        const key = hashTokenKey(token);
        const now = Date.now();
        const cached = authCache.get(key);
        if (cached && cached.expiresAt > now) {
          if (cached.user) req.authUser = cached.user;
        } else {
          const supabase = getSupabaseAdmin();
          const { data, error } = await supabase.auth.getUser(token);
          let resolvedUser: AuthUser | null = null;
          if (!error && data.user) {
            const { data: profile } = await supabase
              .from('profiles')
              .select('id, name, email, role, shop_id, active, can_print_approved')
              .eq('id', data.user.id)
              .single();

            if (profile && profile.active) {
              resolvedUser = {
                id: profile.id,
                email: profile.email,
                name: profile.name,
                role: profile.role as UserRole,
                shopId: profile.shop_id,
                canPrintApproved: Boolean(profile.can_print_approved),
              };
              req.authUser = resolvedUser;
            }
          }
          if (authCache.size > 500) authCache.clear();
          authCache.set(key, { user: resolvedUser, expiresAt: now + AUTH_CACHE_TTL_MS });
        }
      }
    }

    const guestHeader = req.headers['x-guest-session'] as string | undefined;
    const verifiedSession = verifySignedGuestToken(guestHeader);
    if (verifiedSession) {
      req.guestSessionId = verifiedSession;
    }

    next();
  } catch (err) {
    next(err);
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!roles.includes(req.authUser.role)) {
      res.status(403).json({ error: 'Insufficient permissions for this action' });
      return;
    }
    next();
  };
}

export function requireCustomerOrOperator(req: Request, res: Response, next: NextFunction): void {
  if (!req.authUser && !req.guestSessionId) {
    res.status(401).json({ error: 'Valid customer session or authentication required' });
    return;
  }
  next();
}

export function requirePrintAgent(req: Request, res: Response, next: NextFunction): void {
  const key = req.headers['x-print-agent-key'] as string | undefined;
  if (!env.PRINT_AGENT_API_KEY || !key) {
    res.status(401).json({ error: 'Print agent API key required' });
    return;
  }
  try {
    const a = Buffer.from(key);
    const b = Buffer.from(env.PRINT_AGENT_API_KEY);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(403).json({ error: 'Invalid print agent API key' });
      return;
    }
  } catch {
    res.status(403).json({ error: 'Invalid print agent API key' });
    return;
  }
  req.isPrintAgent = true;
  next();
}

export function assertShopAccess(user: AuthUser, shopId: string): boolean {
  if (user.role === 'super_admin') return true;
  return user.shopId === shopId;
}
