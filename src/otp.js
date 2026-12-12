import crypto from 'node:crypto';
import { config } from './config.js';
import { db, transaction } from './db.js';
import { HttpError } from './errors.js';
import { enqueue } from './queue.js';
import { renderTemplate } from './templates.js';

const HOUR = 3600_000;

const hashCode = (clientId, phone, purpose, code) =>
  crypto.createHmac('sha256', config.otpSecret).update(`${clientId}:${phone}:${purpose}:${code}`).digest('hex');

const stmts = {
  last: db.prepare(`SELECT created_at FROM otps WHERE client_id = ? AND phone = ? AND purpose = ?
                    ORDER BY created_at DESC LIMIT 1`),
  countPhone: db.prepare('SELECT COUNT(*) AS n FROM otps WHERE phone = ? AND created_at > ?'),
  countIp: db.prepare('SELECT COUNT(*) AS n FROM otps WHERE request_ip = ? AND created_at > ?'),
  invalidate: db.prepare(`UPDATE otps SET consumed_at = ? WHERE client_id = ? AND phone = ? AND purpose = ?
                          AND consumed_at IS NULL`),
  insert: db.prepare(`INSERT INTO otps (client_id, phone, purpose, code_hash, request_ip, expires_at, created_at)
                      VALUES (?, ?, ?, ?, ?, ?, ?)`),
  active: db.prepare(`SELECT * FROM otps WHERE client_id = ? AND phone = ? AND purpose = ? AND consumed_at IS NULL
                      ORDER BY created_at DESC LIMIT 1`),
  attempt: db.prepare('UPDATE otps SET attempts = attempts + 1 WHERE id = ?'),
  consume: db.prepare('UPDATE otps SET consumed_at = ? WHERE id = ?'),
};

export const sendOtp = transaction(({ client, phone, purpose, ip }) => {
  const now = Date.now();

  const last = stmts.last.get(client.id, phone, purpose);
  const cooldownMs = config.otpResendCooldownSeconds * 1000;
  if (last && now - last.created_at < cooldownMs) {
    const retryAfter = Math.ceil((cooldownMs - (now - last.created_at)) / 1000);
    throw new HttpError(429, 'otp_cooldown', `Wait ${retryAfter}s before requesting a new code`, { retryAfter });
  }
  if (stmts.countPhone.get(phone, now - HOUR).n >= config.otpMaxPerPhonePerHour) {
    throw new HttpError(429, 'otp_phone_limit', 'Too many codes sent to this number. Try again later.');
  }
  if (ip && stmts.countIp.get(ip, now - HOUR).n >= config.otpMaxPerIpPerHour) {
    throw new HttpError(429, 'otp_ip_limit', 'Too many codes requested from this IP. Try again later.');
  }

  const code = crypto.randomInt(0, 10 ** config.otpLength).toString().padStart(config.otpLength, '0');
  const expiresAt = now + config.otpTtlSeconds * 1000;

  stmts.invalidate.run(now, client.id, phone, purpose); // only the newest code is valid
  stmts.insert.run(client.id, phone, purpose, hashCode(client.id, phone, purpose, code), ip ?? null, expiresAt, now);

  const body = renderTemplate(
    'otp',
    { app: client.sender_name, code, minutes: Math.max(1, Math.round(config.otpTtlSeconds / 60)) },
    client.id,
  );
  const messageId = enqueue({ clientId: client.id, phone, body, kind: 'otp', priority: 10, expiresAt });
  return { messageId, expiresIn: config.otpTtlSeconds };
});

export const verifyOtp = transaction(({ client, phone, purpose, code }) => {
  const now = Date.now();
  const otp = stmts.active.get(client.id, phone, purpose);
  if (!otp || otp.expires_at <= now) return { valid: false, reason: 'expired_or_not_found' };
  if (otp.attempts >= config.otpMaxAttempts) return { valid: false, reason: 'too_many_attempts' };

  stmts.attempt.run(otp.id);
  const expected = Buffer.from(otp.code_hash, 'hex');
  const given = Buffer.from(hashCode(client.id, phone, purpose, code), 'hex');
  if (crypto.timingSafeEqual(expected, given)) {
    stmts.consume.run(now, otp.id);
    return { valid: true };
  }
  return { valid: false, reason: 'invalid_code', attemptsLeft: config.otpMaxAttempts - otp.attempts - 1 };
});
