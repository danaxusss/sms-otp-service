import { config } from './config.js';
import { db } from './db.js';
import { HttpError } from './errors.js';

// Default wording, used by every website unless it has its own version
// (set per website with PUT /admin/clients/:id/templates/:name).
// {{app}} is filled automatically with the website's sender name.
// Tip: plain Latin characters fit 160 per SMS; accents/Arabic/emoji drop it to 70.
export const defaultTemplates = {
  otp: '{{app}}: your verification code is {{code}}. It expires in {{minutes}} min. Never share this code.',

  order_confirmed: '{{app}}: order #{{orderId}} is confirmed. Thank you for your purchase!',
  order_shipped: '{{app}}: order #{{orderId}} has shipped and is on its way.',
  order_out_for_delivery: '{{app}}: order #{{orderId}} is out for delivery today.',
  order_delivered: '{{app}}: order #{{orderId}} has been delivered. Enjoy!',
  order_cancelled: '{{app}}: order #{{orderId}} has been cancelled. Contact us if you have questions.',
};

// The OTP text is filled by this service, so it may only use these placeholders.
const OTP_VARS = new Set(['app', 'code', 'minutes']);

const stmts = {
  one: db.prepare('SELECT body FROM client_templates WHERE client_id = ? AND name = ?'),
  all: db.prepare('SELECT name, body FROM client_templates WHERE client_id = ? ORDER BY name'),
  upsert: db.prepare(`
    INSERT INTO client_templates (client_id, name, body, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (client_id, name) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`),
  remove: db.prepare('DELETE FROM client_templates WHERE client_id = ? AND name = ?'),
};

/** All templates a website can use: defaults, overridden or extended by its own. */
export function getTemplates(clientId) {
  const merged = {};
  for (const [name, text] of Object.entries(defaultTemplates)) merged[name] = { text, custom: false };
  for (const { name, body } of stmts.all.all(clientId)) merged[name] = { text: body, custom: true };
  return merged;
}

export function validateTemplate(name, text) {
  if (typeof name !== 'string' || !/^[a-z0-9_]{1,40}$/.test(name)) {
    throw new HttpError(400, 'invalid_template_name', 'Template name: 1-40 lowercase letters, digits or _');
  }
  if (typeof text !== 'string' || !text.trim()) throw new HttpError(400, 'invalid_template', 'text is required');
  if (text.length > config.maxMessageLength) {
    throw new HttpError(400, 'invalid_template', `text exceeds ${config.maxMessageLength} characters`);
  }
  const vars = [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
  if (text.replace(/\{\{\w+\}\}/g, '').match(/\{\{|\}\}/)) {
    throw new HttpError(400, 'invalid_template', 'Placeholders must look like {{name}} (letters, digits, _)');
  }
  if (name === 'otp') {
    if (!vars.includes('code')) throw new HttpError(400, 'invalid_template', 'The otp template must contain {{code}}');
    const bad = vars.find((v) => !OTP_VARS.has(v));
    if (bad) throw new HttpError(400, 'invalid_template', `The otp template can only use {{app}}, {{code}} and {{minutes}}, not {{${bad}}}`);
  }
  return text.trim();
}

export function setClientTemplate(clientId, name, text) {
  const body = validateTemplate(name, text);
  stmts.upsert.run(clientId, name, body, Date.now());
  return body;
}

/** Removes the website's own version: a default template goes back to the default wording. */
export const deleteClientTemplate = (clientId, name) => stmts.remove.run(clientId, name).changes > 0;

export function renderTemplate(name, data = {}, clientId = null) {
  const own = clientId != null && typeof name === 'string' ? stmts.one.get(clientId, name) : undefined;
  const text = own?.body ?? (Object.hasOwn(defaultTemplates, name) ? defaultTemplates[name] : undefined);
  if (!text) throw new HttpError(400, 'unknown_template', `Unknown template "${name}"`);
  return text.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    const value = data?.[key];
    if (value === undefined || value === null || value === '') {
      throw new HttpError(400, 'missing_template_var', `Template "${name}" needs "${key}"`);
    }
    return String(value).replace(/\s+/g, ' ').trim().slice(0, 100);
  });
}
