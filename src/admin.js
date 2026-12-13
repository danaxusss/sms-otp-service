import crypto from 'node:crypto';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { createClient, getClient, listClients, rotateClientKey, setClientActive, updateClient } from './clients.js';
import { config } from './config.js';
import { HttpError } from './errors.js';
import { deleteClientTemplate, getTemplates, setClientTemplate } from './templates.js';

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

  const optionalText = (value, field, max) => {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !value.trim() || value.length > max) {
      throw new HttpError(400, `invalid_${field}`, `${field} must be 1-${max} characters`);
    }
    return value.trim();
  };
  const requireClient = (id) => {
    const client = getClient(Number(id));
    if (!client) throw new HttpError(404, 'not_found', 'Client not found');
    return client;
  };

  // Rename a website or change the name shown at the start of its SMS.
  r.patch('/clients/:id', (req, res) => {
    requireClient(req.params.id);
    const name = optionalText(req.body?.name, 'name', 100);
    const senderName = optionalText(req.body?.senderName, 'senderName', 30);
    res.json(updateClient(Number(req.params.id), { name, senderName }));
  });

  // Lost or leaked key: issue a new one. The old key stops working; name and templates are kept.
  r.post('/clients/:id/new-key', (req, res) => {
    const client = requireClient(req.params.id);
    res.json({ id: client.id, name: client.name, apiKey: rotateClientKey(client.id), note: 'Store apiKey now: it cannot be shown again. The previous key no longer works.' });
  });

  // Message wording, per website.
  r.get('/clients/:id/templates', (req, res) => {
    res.json(getTemplates(requireClient(req.params.id).id));
  });
  r.put('/clients/:id/templates/:name', (req, res) => {
    const client = requireClient(req.params.id);
    const text = setClientTemplate(client.id, req.params.name, req.body?.text);
    res.json({ name: req.params.name, text, custom: true });
  });
  r.delete('/clients/:id/templates/:name', (req, res) => {
    const client = requireClient(req.params.id);
    if (!deleteClientTemplate(client.id, req.params.name)) {
      throw new HttpError(404, 'not_found', 'This website has no own version of that template');
    }
    res.json({ ok: true });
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
