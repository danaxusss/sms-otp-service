import { config } from './config.js';
import { HttpError } from './errors.js';

/** Normalizes input to E.164 (+21612345678) or returns null. */
export function normalizePhone(input) {
  if (typeof input !== 'string') return null;
  let p = input.replace(/[\s\-().]/g, '');
  if (p.startsWith('00')) p = `+${p.slice(2)}`;
  if (!p.startsWith('+')) {
    if (!config.defaultCountryCode) return null;
    p = `+${config.defaultCountryCode}${p.replace(/^0+/, '')}`;
  }
  return /^\+[1-9]\d{7,14}$/.test(p) ? p : null;
}

export function requirePhone(input) {
  const phone = normalizePhone(input);
  if (!phone) throw new HttpError(400, 'invalid_phone', 'Phone must be in international format, e.g. +21612345678');
  const allowed = config.allowedCountryCodes;
  if (allowed.length && !allowed.some((cc) => phone.startsWith(`+${cc}`))) {
    throw new HttpError(400, 'country_not_allowed', 'Sending to this country is not enabled');
  }
  return phone;
}

export const maskPhone = (p) => `${p.slice(0, 4)}****${p.slice(-2)}`;
