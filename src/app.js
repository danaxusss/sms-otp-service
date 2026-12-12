import express from 'express';
import { config } from './config.js';
import { db } from './db.js';
import { HttpError } from './errors.js';
import { adminRouter } from './admin.js';
import { apiRouter, webhookRouter } from './routes.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', /^\d+$/.test(config.trustProxy) ? Number(config.trustProxy) : config.trustProxy);
  app.use(express.json({ limit: '16kb' }));

  app.get('/health', (_req, res) => {
    const { n } = db.prepare("SELECT COUNT(*) AS n FROM messages WHERE status IN ('queued', 'sending')").get();
    res.json({ ok: true, queued: n });
  });
  app.use('/v1', apiRouter());
  app.use('/webhooks', webhookRouter());
  if (config.adminToken) app.use('/admin', adminRouter());

  app.use((_req, _res) => {
    throw new HttpError(404, 'not_found', 'Route not found');
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof HttpError) {
      if (err.extra.retryAfter) res.set('Retry-After', String(err.extra.retryAfter));
      return res.status(err.status).json({ error: err.code, message: err.message, ...err.extra });
    }
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'invalid_json', message: 'Request body is not valid JSON' });
    }
    console.error(err);
    res.status(500).json({ error: 'internal_error', message: 'Something went wrong' });
  });

  return app;
}
