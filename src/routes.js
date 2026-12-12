import crypto from 'node:crypto';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { findClientByKey } from './clients.js';
import { config } from './config.js';
import { db } from './db.js';
import { HttpError } from './errors.js';
import { sendOtp, verifyOtp } from './otp.js';
import { requirePhone } from './phone.js';
import { enqueue } from './queue.js';
import { getTemplates, renderTemplate } from './templates.js';

const safeEqual = (a, b) => {
  const h = (s) => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
};

function requireApiKey(req, _res, next) {
  const key = req.get('x-api-key') || req.get('authorization')?.replace(/^Bearer\s+/i, '');
  const client = key && findClientByKey(key);
  if (!client) throw new HttpError(401, 'unauthorized', 'Missing or invalid API key');
  req.client = client;
  next();
}

const perClientLimiter = rateLimit({
  windowMs: 60_000,
  limit: () => config.rateLimitPerMinute,
  keyGenerator: (req) => `client:${req.client.id}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({ error: 'rate_limited', message: 'Too many requests' }),
});

const parsePurpose = (p = 'verify') => {
  if (typeof p !== 'string' || !/^[a-z0-9_-]{1,32}$/i.test(p)) {
    throw new HttpError(400, 'invalid_purpose', 'purpose must be 1-32 letters, digits, _ or -');
  }
  return p.toLowerCase();
};

const parseIp = (ip) => (typeof ip === 'string' && ip.length <= 45 ? ip.trim() : undefined);

export function apiRouter() {
  const r = Router();
  r.use(requireApiKey, perClientLimiter);

  // Send a one-time code. Pass "ip" = your end user's IP to enable per-visitor limits.
  r.post('/otp/send', (req, res) => {
    const { phone, purpose, ip } = req.body ?? {};
    const result = sendOtp({
      client: req.client,
      phone: requirePhone(phone),
      purpose: parsePurpose(purpose),
      ip: parseIp(ip),
    });
    res.status(202).json(result);
  });

  r.post('/otp/verify', (req, res) => {
    const { phone, code, purpose } = req.body ?? {};
    if (typeof code !== 'string' || !/^\d{4,8}$/.test(code.trim())) {
      throw new HttpError(400, 'invalid_code_format', 'code must be a string of 4-8 digits');
    }
    res.json(verifyOtp({ client: req.client, phone: requirePhone(phone), purpose: parsePurpose(purpose), code: code.trim() }));
  });

  // Order status / any notification: either { template, data } or { text }.
  r.post('/notify', (req, res) => {
    const { phone: rawPhone, template, data, text } = req.body ?? {};
    const phone = requirePhone(rawPhone);
    let body;
    if (template) body = renderTemplate(template, { ...(data ?? {}), app: req.client.sender_name }, req.client.id);
    else if (typeof text === 'string' && text.trim()) body = text.trim();
    else throw new HttpError(400, 'missing_content', 'Provide "template" (+ "data") or "text"');
    if (body.length > config.maxMessageLength) {
      throw new HttpError(400, 'message_too_long', `Message exceeds ${config.maxMessageLength} characters`);
    }
    const messageId = enqueue({ clientId: req.client.id, phone, body, kind: 'notify' });
    res.status(202).json({ messageId });
  });

  r.get('/messages/:id', (req, res) => {
    const msg = db
      .prepare(`SELECT id, phone, kind, status, attempts, error, created_at AS createdAt, updated_at AS updatedAt
                FROM messages WHERE id = ? AND client_id = ?`)
      .get(req.params.id, req.client.id);
    if (!msg) throw new HttpError(404, 'not_found', 'Message not found');
    res.json(msg);
  });

  r.get('/templates', (req, res) => res.json(getTemplates(req.client.id)));

  return r;
}

// Delivery reports from the Android app (sms:sent / sms:delivered / sms:failed).
const EVENT_STATUS = { 'sms:sent': 'sent', 'sms:delivered': 'delivered', 'sms:failed': 'failed' };

export function webhookRouter() {
  const r = Router();
  const update = db.prepare(`
    UPDATE messages SET status = ?, error = COALESCE(?, error), updated_at = ?
    WHERE gateway_id = ? AND status NOT IN ('delivered', 'failed')`);

  r.post('/gateway/:token', (req, res) => {
    if (!config.webhookToken || !safeEqual(req.params.token, config.webhookToken)) {
      return res.status(404).end();
    }
    const { event, payload } = req.body ?? {};
    const status = EVENT_STATUS[event];
    if (status && payload?.messageId) {
      const error = status === 'failed' ? String(payload.reason ?? 'failed on device').slice(0, 500) : null;
      update.run(status, error, Date.now(), String(payload.messageId));
    }
    res.json({ ok: true });
  });
  return r;
}
