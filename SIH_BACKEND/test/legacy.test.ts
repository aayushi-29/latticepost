import { describe, it, expect } from 'vitest';
import { encryptMessage, decryptMessage, decryptEmailController } from '../src/controllers/messageEncryption';

const quiet = () => { const l = console.log; console.log = () => {}; return () => { console.log = l; }; };

describe('fixes to the original server-side modes', () => {
  it('server-side PQC is refused instead of leaking the Kyber private key', async () => {
    await expect(encryptMessage('secret', 'a@x.com', 'b@x.com', 'PQC')).rejects.toThrow(/removed because it was not secure/);
    await expect(decryptMessage('AA==', { algorithm: 'PQC' }, 'a@x.com', 'b@x.com')).rejects.toThrow(/not secure/);
  });

  it('labels email-derived AES honestly as not confidential', async () => {
    const restore = quiet();
    try {
      const r = await encryptMessage('hello', 'a@x.com', 'b@x.com', 'AES');
      const meta = JSON.parse(r.metadata);
      expect(meta.algorithm).toBe('AES-256-GCM');
      expect(meta.confidential).toBe(false);
      expect(await decryptMessage(r.encryptedPayload, meta, 'a@x.com', 'b@x.com')).toBe('hello');
    } finally { restore(); }
  });

  it('decrypt endpoint only serves the addressed recipient', async () => {
    const restore = quiet();
    try {
      const r = await encryptMessage('for bob only', 'a@x.com', 'b@x.com', 'AES');
      const res: any = { code: 0, body: null, status(c: number) { this.code = c; return this; }, json(b: any) { this.body = b; return this; } };
      await decryptEmailController({ body: { encryptedPayload: r.encryptedPayload, metadata: r.metadata }, user: { email: 'eve@x.com' } } as any, res, () => {});
      expect(res.code).toBe(403);
      const ok: any = { code: 200, body: null, status(c: number) { this.code = c; return this; }, json(b: any) { this.body = b; return this; } };
      await decryptEmailController({ body: { encryptedPayload: r.encryptedPayload, metadata: r.metadata }, user: { email: 'b@x.com' } } as any, ok, () => {});
      expect(ok.code).toBe(200);
      expect(ok.body.message).toBe('for bob only');
    } finally { restore(); }
  });
});

import { createEmailContent } from '../src/utils/emailServices';
describe('outgoing MIME', () => {
  it('sends PQ armour as untruncated text/plain and blocks header injection', () => {
    const armored = '-----BEGIN LATTICEPOST PQ MESSAGE-----\n' + 'A'.repeat(1_500_000) + '\n-----END LATTICEPOST PQ MESSAGE-----';
    const m = createEmailContent('a@x.com', 'b@x.com', 'Hi\r\nBcc: spy@evil.com', armored);
    expect(m).toContain('Content-Type: text/plain');
    expect(m).not.toContain('TRUNCATED');
    expect(m).not.toMatch(/\r\nBcc:/);
  });
});
