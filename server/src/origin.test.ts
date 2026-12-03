import { describe, expect, it } from 'vitest';
import type { Request } from 'express';
import { resolvePublicAppBaseUrl, resolveQrTargetUrl } from './config/origin.js';

function fakeReq(headers: Record<string, string>): Request {
  return { headers } as unknown as Request;
}

describe('QR Origin & Target URL Resolution', () => {
  it('prefers x-forwarded-host and x-forwarded-proto on Vercel deployments', () => {
    const req = fakeReq({
      'x-forwarded-host': 'smart-printer-app.vercel.app',
      'x-forwarded-proto': 'https',
    });
    expect(resolvePublicAppBaseUrl(req)).toBe('https://smart-printer-app.vercel.app');
  });

  it('rewrites stale localhost and workers.dev QR URLs to the active deployment origin', () => {
    const req = fakeReq({
      'x-forwarded-host': 'smart-printer-app.vercel.app',
      'x-forwarded-proto': 'https',
    });

    expect(
      resolveQrTargetUrl({
        storedUrl: 'http://localhost:5173/print/shop/abi-shanker?qr=ded03368c36aa51963aaf0ff',
        shopSlug: 'abi-shanker',
        token: 'ded03368c36aa51963aaf0ff',
        req,
      })
    ).toBe('https://smart-printer-app.vercel.app/print/shop/abi-shanker?qr=ded03368c36aa51963aaf0ff');

    expect(
      resolveQrTargetUrl({
        storedUrl: 'https://smart-printer.devilabi143tn.workers.dev/print/shop/zeony-main?qr=abc',
        shopSlug: 'zeony-main',
        token: 'abc',
        req,
      })
    ).toBe('https://smart-printer-app.vercel.app/print/shop/zeony-main?qr=abc');
  });

  it('preserves localhost origin during local development', () => {
    const req = fakeReq({
      host: 'localhost:4000',
      referer: 'http://localhost:5173/admin/qr',
    });
    expect(resolvePublicAppBaseUrl(req)).toBe('http://localhost:5173');
  });
});
