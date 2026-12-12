import { HttpError } from './errors.js';

// Edit these to match your shop's wording / language.
// {{app}} is filled automatically with the client's sender name.
// Tip: plain Latin characters fit 160 per SMS; accents/Arabic/emoji drop it to 70.
export const templates = {
  otp: '{{app}}: your verification code is {{code}}. It expires in {{minutes}} min. Never share this code.',

  order_confirmed: '{{app}}: order #{{orderId}} is confirmed. Thank you for your purchase!',
  order_shipped: '{{app}}: order #{{orderId}} has shipped and is on its way.',
  order_out_for_delivery: '{{app}}: order #{{orderId}} is out for delivery today.',
  order_delivered: '{{app}}: order #{{orderId}} has been delivered. Enjoy!',
  order_cancelled: '{{app}}: order #{{orderId}} has been cancelled. Contact us if you have questions.',
};

export function renderTemplate(name, data = {}) {
  if (!Object.hasOwn(templates, name)) {
    throw new HttpError(400, 'unknown_template', `Unknown template "${name}"`);
  }
  return templates[name].replace(/\{\{(\w+)\}\}/g, (_, key) => {
    const value = data?.[key];
    if (value === undefined || value === null || value === '') {
      throw new HttpError(400, 'missing_template_var', `Template "${name}" needs "${key}"`);
    }
    return String(value).replace(/\s+/g, ' ').trim().slice(0, 100);
  });
}
