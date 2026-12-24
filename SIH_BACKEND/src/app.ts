import express, { RequestHandler } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import authRoute from './routes/authRoutes';
import { keyRoutes } from './routes/keyRoutes';
import { protect as defaultProtect } from './middleware/AuthRequest';
import type { KeyStore } from './keys/keyStore';

export function createApp(opts: { keyStore: KeyStore; protect?: RequestHandler; corsOrigins?: string[] }) {
  const app = express();
  app.use(cors({
    origin: opts.corsOrigins ?? (process.env.CORS_ORIGINS?.split(',') ||
      ['http://localhost:3000', 'http://localhost:3001', 'http://localhost:5173', 'http://localhost:4173', 'https://qumail-xi.vercel.app']),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Cookie'],
  }));
  app.use(cookieParser());
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ limit: '50mb', extended: true }));
  app.use('/api/auth', authRoute);
  app.use('/api/keys', keyRoutes(opts.keyStore, (opts.protect ?? defaultProtect) as RequestHandler));
  app.get('/api/health', (_req, res) => { res.json({ ok: true }); });
  return app;
}
