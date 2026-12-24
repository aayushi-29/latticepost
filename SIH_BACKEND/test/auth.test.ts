import { describe, it, expect } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { encode } from 'next-auth/jwt';
import { protect, AuthRequest } from '../src/middleware/AuthRequest';
import { decodeNextAuthToken } from '../src/middleware/nextAuthJwt';

const SECRET = 'test-nextauth-secret-0123456789';

describe('NextAuth session tokens are decoded by the backend itself', () => {
  it('decodes a real next-auth token and rejects a tampered or foreign one', async () => {
    const tok = await encode({ token: { email: 'a@x.com', accessToken: 'at', refreshToken: 'rt' }, secret: SECRET });
    expect((await decodeNextAuthToken(tok, SECRET))?.refreshToken).toBe('rt');
    expect(await decodeNextAuthToken(tok, 'other-secret')).toBeNull();
    const parts = tok.split('.'); parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith('AA') ? 'BB' : 'AA');
    expect(await decodeNextAuthToken(parts.join('.'), SECRET)).toBeNull();
  });

  it('protect() accepts a Bearer token without calling the frontend', async () => {
    process.env.NEXTAUTH_SECRET = SECRET;
    process.env.NEXTAUTH_URL = 'http://127.0.0.1:9'; // unreachable on purpose
    const app = express(); app.use(cookieParser());
    app.get('/me', protect as any, (req: AuthRequest, res) => { res.json({ email: req.user?.email, hasRefresh: !!req.user?.refreshToken }); });
    const tok = await encode({ token: { email: 'a@x.com', accessToken: 'at', refreshToken: 'rt' }, secret: SECRET });
    const r = await request(app).get('/me').set('Authorization', `Bearer ${tok}`);
    expect(r.body).toEqual({ email: 'a@x.com', hasRefresh: true });
    expect((await request(app).get('/me').set('Authorization', 'Bearer junk.junk.junk.junk.junk')).status).toBe(401);
    expect((await request(app).get('/me')).status).toBe(401);
  });
});
