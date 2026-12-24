import { describe, it, expect } from 'vitest';
import request from 'supertest';
import type { RequestHandler } from 'express';
import { generateIdentity, rotatePrekey, encryptMail, decryptMail, TofuDirectory, verifyBundle } from 'pqmail-core';
import { createApp } from '../src/app';
import { MemoryKeyStore } from '../src/keys/keyStore';
import { createEmailContent } from '../src/utils/emailServices';

const fakeProtect: RequestHandler = (req: any, res, next) => { req.user = { email: String(req.headers['x-test-user'] || '') }; next(); };

/** What Gmail would hand back as the text/plain body of the MIME message we built. */
const transport = (from: string, to: string, subject: string, body: string) => {
  const mime = createEmailContent(from, to, subject, body);
  return mime.slice(mime.indexOf('\r\n\r\n') + 4).replace(/\r\n/g, '\n');
};

describe('full flow: publish keys -> look up + pin -> encrypt in "browser" -> email transport -> verify + decrypt', () => {
  it('works for Alice -> Bob, and the server never sees plaintext', async () => {
    const app = createApp({ keyStore: new MemoryKeyStore(), protect: fakeProtect, corsOrigins: [] });
    const mk = (e: string) => { const g = generateIdentity(e); return rotatePrekey(g.bundle, g.secret); };
    const alice = mk('alice@isro.example'), bob = mk('bob@isro.example');
    await request(app).put('/api/keys/me').set('x-test-user', 'alice@isro.example').send({ bundle: alice.bundle }).expect(200);
    await request(app).put('/api/keys/me').set('x-test-user', 'bob@isro.example').send({ bundle: bob.bundle }).expect(200);

    const aliceDir = new TofuDirectory(), bobDir = new TofuDirectory();
    const bobsKey = (await request(app).get('/api/keys/bob@isro.example').set('x-test-user', 'alice@isro.example')).body.bundle;
    const pinnedBob = await aliceDir.pin(bobsKey);

    const secretText = 'Telemetry downlink keys rotate at 22:00 UTC';
    const armored = encryptMail({ subject: 'Ops update', body: secretText, attachments: [{ name: 'plan.txt', type: 'text/plain', data: new TextEncoder().encode('step 1') }] },
      alice, [pinnedBob.bundle]);
    const delivered = transport('alice@isro.example', 'bob@isro.example', 'LatticePost encrypted message', armored);
    expect(delivered).not.toContain(secretText);
    expect(delivered).not.toContain('Ops update');

    const alicesKey = (await request(app).get('/api/keys/alice@isro.example').set('x-test-user', 'bob@isro.example')).body.bundle;
    await bobDir.pin(alicesKey);
    const d = await decryptMail(delivered, bob, { getSenderBundle: async (e) => (await bobDir.get(e))?.bundle, transportFrom: 'Alice <alice@isro.example>' });
    expect(d.subject).toBe('Ops update');
    expect(d.body).toBe(secretText);
    expect(new TextDecoder().decode(d.attachments![0].data)).toBe('step 1');
    expect(d.forwardSecret).toBe(true);

    // a server that swaps in its own key for Alice is caught by Bob's pin
    const fake = generateIdentity('alice@isro.example');
    const forged = encryptMail({ subject: 'Ops update', body: 'send me the keys' }, fake, [verifyBundle(bobsKey)]);
    await expect(decryptMail(transport('alice@isro.example', 'bob@isro.example', 'x', forged), bob, { getSenderBundle: async (e) => (await bobDir.get(e))?.bundle }))
      .rejects.toThrow(/not the pinned key/);
  });
});
