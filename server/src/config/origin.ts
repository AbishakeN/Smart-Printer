import os from 'node:os';
import type { Request } from 'express';
import { env } from './env.js';

function isLoopbackHost(host: string): boolean {
  return /^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(host.trim());
}

function isApiOnlyDevHost(host: string): boolean {
  return /^(localhost|127\.0\.0\.1|0\.0\.0\.0):4000$/i.test(host.trim());
}

function isPrivateLanIp(ip: string): boolean {
  return (
    /^192\.168\./.test(ip) ||
    /^10\./.test(ip) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)
  );
}

export function getLocalLanIpv4(): string | null {
  const nets = os.networkInterfaces();
  const candidates: string[] = [];
  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    // Skip virtual adapters when a real Wi-Fi/Ethernet IP exists
    const isVirtual = /vEthernet|WSL|Hyper-V|VMware|VirtualBox|ZeroTier|Loopback/i.test(name);
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal && isPrivateLanIp(addr.address)) {
        if (!isVirtual) return addr.address;
        candidates.push(addr.address);
      }
    }
  }
  return candidates[0] ?? null;
}

function replaceLoopbackWithLanIfDev(urlStr: string): string {
  if (process.env.VERCEL || process.env.VITEST || env.NODE_ENV === 'production') {
    return urlStr;
  }
  try {
    const parsed = new URL(urlStr);
    if (!isLoopbackHost(parsed.host)) return urlStr;
    const lanIp = getLocalLanIpv4();
    if (!lanIp) return urlStr;
    const port = parsed.port === '4000' || !parsed.port ? '5173' : parsed.port;
    return `${parsed.protocol}//${lanIp}:${port}`;
  } catch {
    return urlStr;
  }
}

function isStaleOrLocalOrigin(origin: string): boolean {
  try {
    const u = new URL(origin);
    return (
      u.hostname === 'localhost' ||
      u.hostname === '127.0.0.1' ||
      u.hostname === '0.0.0.0' ||
      u.hostname.endsWith('.workers.dev')
    );
  } catch {
    return true;
  }
}

/**
 * Resolves the live public frontend base URL from the current HTTP request headers
 * (Vercel forwarded host/proto, browser Origin/Referer, or Request Host), falling back
 * to env.APP_BASE_URL when running in CLI/test contexts without proxy headers.
 */
export function resolvePublicAppBaseUrl(req?: Request): string {
  if (!req) return replaceLoopbackWithLanIfDev(env.APP_BASE_URL);

  const forwardedHostRaw = req.headers['x-forwarded-host'];
  const forwardedHost = typeof forwardedHostRaw === 'string'
    ? forwardedHostRaw.split(',')[0].trim()
    : '';
  const protoHeaderRaw = req.headers['x-forwarded-proto'];
  const forwardedProto = typeof protoHeaderRaw === 'string'
    ? protoHeaderRaw.split(',')[0].trim()
    : '';

  if (forwardedHost && !isApiOnlyDevHost(forwardedHost)) {
    const proto = forwardedProto || (isLoopbackHost(forwardedHost) ? 'http' : 'https');
    return replaceLoopbackWithLanIfDev(`${proto}://${forwardedHost}`.replace(/\/$/, ''));
  }

  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (origin && /^https?:\/\//i.test(origin)) {
    try {
      const parsed = new URL(origin);
      if (!isApiOnlyDevHost(parsed.host)) {
        return replaceLoopbackWithLanIfDev(parsed.origin);
      }
    } catch {
      // ignore invalid origin header
    }
  }

  const referer = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : '';
  if (referer && /^https?:\/\//i.test(referer)) {
    try {
      const parsed = new URL(referer);
      if (!isApiOnlyDevHost(parsed.host)) {
        return replaceLoopbackWithLanIfDev(parsed.origin);
      }
    } catch {
      // ignore invalid referer header
    }
  }

  const host = typeof req.headers.host === 'string' ? req.headers.host.trim() : '';
  if (host && !isApiOnlyDevHost(host)) {
    const proto = forwardedProto || (isLoopbackHost(host) ? 'http' : 'https');
    return replaceLoopbackWithLanIfDev(`${proto}://${host}`.replace(/\/$/, ''));
  }

  return replaceLoopbackWithLanIfDev(env.APP_BASE_URL);
}

/**
 * Ensures any QR code target URL reflects the active deployment origin (so stale
 * http://localhost:5173 or .workers.dev URLs stored in DB work seamlessly in production).
 */
export function resolveQrTargetUrl(params: {
  storedUrl?: string | null;
  shopSlug: string;
  token?: string | null;
  printerId?: string | null;
  req?: Request;
}): string {
  const baseUrl = resolvePublicAppBaseUrl(params.req);
  const { storedUrl, shopSlug, token, printerId } = params;

  if (storedUrl) {
    try {
      const parsed = new URL(storedUrl);
      const baseParsed = new URL(baseUrl);
      // Rewrite origin when stored URL is localhost/workers.dev or when served on a live non-localhost origin
      if (isStaleOrLocalOrigin(parsed.origin) || !isLoopbackHost(baseParsed.host)) {
        return `${baseParsed.origin}${parsed.pathname}${parsed.search}`;
      }
      return storedUrl;
    } catch {
      // fall through to fresh URL construction
    }
  }

  const query = new URLSearchParams();
  if (token) query.set('qr', token);
  if (printerId) query.set('printer', printerId);
  const qs = query.toString();
  return `${baseUrl}/print/shop/${shopSlug}${qs ? `?${qs}` : ''}`;
}
