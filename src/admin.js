import crypto from 'node:crypto';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { createClient, listClients, setClientActive } from './clients.js';
import { config } from './config.js';
import { HttpError } from './errors.js';

// Manage website API keys over HTTPS (for servers where you have no shell).
// Enabled only when ADMIN_TOKEN is set. Send it as "Authorization: Bearer <ADMIN_TOKEN>".

const safeEqual = (a, b) => {
  const h = (s) => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
};

export function adminRouter() {
  const r = Router();
  r.use(rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false }));
  r.use((req, _res, next) => {
    const token = req.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
    if (!token || !safeEqual(token, config.adminToken)) throw new HttpError(401, 'unauthorized', 'Invalid admin token');
    next();
  });

  r.get('/clients', (_req, res) => res.json(listClients()));

  r.post('/clients', (req, res) => {
    const { name, senderName } = req.body ?? {};
    if (typeof name !== 'string' || !name.trim() || name.length > 100) {
      throw new HttpError(400, 'invalid_name', 'name is required (max 100 characters)');
    }
    if (senderName !== undefined && (typeof senderName !== 'string' || !senderName.trim() || senderName.length > 30)) {
      throw new HttpError(400, 'invalid_sender_name', 'senderName must be 1-30 characters');
    }
    const client = createClient(name.trim(), (senderName ?? name).trim());
    res.status(201).json({ ...client, note: 'Store apiKey now: it cannot be shown again.' });
  });

  for (const action of ['enable', 'disable']) {
    r.post(`/clients/:id/${action}`, (req, res) => {
      if (!setClientActive(Number(req.params.id), action === 'enable')) {
        throw new HttpError(404, 'not_found', 'Client not found');
      }
      res.json({ ok: true });
    });
  }
  return r;
}
