import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';
import type { RequestHandler } from 'express';
import { generateIdentity, rotatePrekey, fingerprint } from 'pqmail-core';
import { createApp } from '../src/app';
import { MongoKeyStore } from '../src/keys/keyStore';

// Runs against a real MongoDB-compatible server when MONGO_TEST_URL is set, e.g.
//   MONGO_TEST_URL=mongodb://127.0.0.1:27017 npm test
const URL = process.env.MONGO_TEST_URL;
const fakeProtect: RequestHandler = (req: any, _res, next) => { req.user = { email: String(req.headers['x-test-user'] || '') }; next(); };

describe.skipIf(!URL)('with a real database', () => {
  const dbName = 'latticepost_test_' + Date.now();
  beforeAll(async () => { await mongoose.connect(`${URL}/${dbName}`); });
  afterAll(async () => { await mongoose.connection.db?.dropDatabase(); await mongoose.disconnect(); });

  it('stores, updates and serves key bundles', async () => {
    const app = createApp({ keyStore: new MongoKeyStore(), protect: fakeProtect, corsOrigins: [] });
    const a = generateIdentity('alice@example.com');
    await request(app).put('/api/keys/me').set('x-test-user', 'alice@example.com').send({ bundle: a.bundle }).expect(200);
    const rot = rotatePrekey(a.bundle, a.secret).bundle;
    await request(app).put('/api/keys/me').set('x-test-user', 'alice@example.com').send({ bundle: rot }).expect(200);
    const got = await request(app).get('/api/keys/alice@example.com').set('x-test-user', 'bob@example.com').expect(200);
    expect(got.body.fingerprint).toBe(fingerprint(a.bundle));
    expect(got.body.bundle.prekeys).toHaveLength(1);
    expect(await mongoose.connection.db!.collection('publickeybundles').countDocuments()).toBe(1);
    const fresh = generateIdentity('alice@example.com');
    await request(app).put('/api/keys/me').set('x-test-user', 'alice@example.com').send({ bundle: fresh.bundle }).expect(409);
  });

  it('registers and logs in a user with a hashed password', async () => {
    process.env.JWT_SECRET = 'test-secret';
    const app = createApp({ keyStore: new MongoKeyStore(), protect: fakeProtect, corsOrigins: [] });
    await request(app).post('/api/auth/register').send({ firstName: 'A', lastName: 'B', email: 'u@example.com', password: 'pw-123456' }).expect(201);
    await request(app).post('/api/auth/register').send({ firstName: 'A', lastName: 'B', email: 'u@example.com', password: 'x' }).expect(409);
    const doc: any = await mongoose.connection.db!.collection('users').findOne({ email: 'u@example.com' });
    expect(doc.password).not.toBe('pw-123456');
    expect((await request(app).post('/api/auth/login').send({ email: 'u@example.com', password: 'pw-123456' })).body.token).toBeTruthy();
    await request(app).post('/api/auth/login').send({ email: 'u@example.com', password: 'wrong' }).expect(401);
  });
});
