import { describe, it, expect } from 'vitest';
import request from 'supertest';
import type { RequestHandler } from 'express';
import { generateIdentity, rotatePrekey, fingerprint, TofuDirectory, KeyChangedError } from 'pqmail-core';
import { createApp } from '../src/app';
import { MemoryKeyStore } from '../src/keys/keyStore';

// Test auth: the signed-in user is whoever the x-test-user header says.
const fakeProtect: RequestHandler = (req: any, res, next) => {
  const u = req.headers['x-test-user'];
  if (!u) { res.status(401).json({ error: 'No session token found' }); return; }
  req.user = { email: String(u) };
  next();
};
const mk = () => createApp({ keyStore: new MemoryKeyStore(), protect: fakeProtect, corsOrigins: [] });

describe('public key directory', () => {
  it('publishes and serves a verified bundle', async () => {
    const app = mk();
    const a = generateIdentity('alice@example.com');
    const withPk = rotatePrekey(a.bundle, a.secret).bundle;
    const put = await request(app).put('/api/keys/me').set('x-test-user', 'Alice@Example.com').send({ bundle: withPk });
    expect(put.status).toBe(200);
    expect(put.body.fingerprint).toBe(fingerprint(withPk));
    const get = await request(app).get('/api/keys/ALICE@example.com').set('x-test-user', 'bob@example.com');
    expect(get.status).toBe(200);
    expect(get.body.bundle.prekeys).toHaveLength(1);
    // the client side pins it
    const dir = new TofuDirectory();
    expect((await dir.pin(get.body.bundle)).fingerprint).toBe(fingerprint(withPk));
  });

  it('requires sign-in', async () => {
    expect((await request(mk()).get('/api/keys/alice@example.com')).status).toBe(401);
  });

  it('refuses to publish keys for someone else', async () => {
    const app = mk();
    const a = generateIdentity('alice@example.com');
    const r = await request(app).put('/api/keys/me').set('x-test-user', 'mallory@example.com').send({ bundle: a.bundle });
    expect(r.status).toBe(403);
  });

  it('rejects a bundle with a broken self-signature', async () => {
    const a = generateIdentity('alice@example.com'), b = generateIdentity('alice@example.com');
    const r = await request(mk()).put('/api/keys/me').set('x-test-user', 'alice@example.com').send({ bundle: { ...a.bundle, kemPk: b.bundle.kemPk } });
    expect(r.status).toBe(400);
  });

  it('accepts prekey rotation but needs explicit consent to replace an identity', async () => {
    const app = mk();
    const a = generateIdentity('alice@example.com');
    await request(app).put('/api/keys/me').set('x-test-user', 'alice@example.com').send({ bundle: a.bundle }).expect(200);
    const rot = rotatePrekey(a.bundle, a.secret).bundle;
    await request(app).put('/api/keys/me').set('x-test-user', 'alice@example.com').send({ bundle: rot }).expect(200);
    const fresh = generateIdentity('alice@example.com');
    const c = await request(app).put('/api/keys/me').set('x-test-user', 'alice@example.com').send({ bundle: fresh.bundle });
    expect(c.status).toBe(409);
    await request(app).put('/api/keys/me').set('x-test-user', 'alice@example.com').send({ bundle: fresh.bundle, replaceIdentity: true }).expect(200);
    // a contact who pinned the old key is warned instead of silently switching
    const dir = new TofuDirectory();
    await dir.pin(a.bundle);
    const served = (await request(app).get('/api/keys/alice@example.com').set('x-test-user', 'bob@example.com')).body.bundle;
    await expect(dir.pin(served)).rejects.toThrow(KeyChangedError);
  });

  it('404s for unknown addresses', async () => {
    expect((await request(mk()).get('/api/keys/nobody@example.com').set('x-test-user', 'bob@example.com')).status).toBe(404);
  });
});
