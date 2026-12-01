import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from './app.js';
import { createSignedGuestToken, verifySignedGuestToken } from './middleware/auth.js';
import { validateMagicBytes } from './middleware/upload.js';

describe('Backend Security & Validation', () => {
  it('signs and verifies guest session tokens and rejects tampering', () => {
    const token = createSignedGuestToken('guest_123456789');
    expect(verifySignedGuestToken(token)).toBe('guest_123456789');

    const tampered = `${token.slice(0, -4)}ffff`;
    expect(verifySignedGuestToken(tampered)).toBeNull();
  });

  it('validates magic bytes for PDF and PNG and blocks spoofed files', () => {
    expect(validateMagicBytes(Buffer.from('%PDF-1.7\n'), 'pdf')).toBe(true);
    expect(validateMagicBytes(Buffer.from('<html>not a pdf</html>'), 'pdf')).toBe(false);
    expect(validateMagicBytes(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]), 'png')).toBe(true);
  });

  it('blocks unauthenticated customer/guest calls to admin review and printer dispatch', async () => {
    const app = createApp();

    const reviewRes = await request(app)
      .post('/api/jobs/00000000-0000-0000-0000-000000000001/review')
      .send({ decision: 'approved' });
    expect(reviewRes.status).toBe(401);

    const dispatchRes = await request(app)
      .post('/api/printers/dispatch/00000000-0000-0000-0000-000000000001')
      .send({ printerId: '00000000-0000-0000-0000-000000000002' });
    expect(dispatchRes.status).toBe(401);

    const superRes = await request(app).get('/api/super-admin/overview');
    expect(superRes.status).toBe(401);
  });
});
