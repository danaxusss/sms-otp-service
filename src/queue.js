import crypto from 'node:crypto';
import { config } from './config.js';
import { db } from './db.js';
import { maskPhone } from './phone.js';

// OTP texts contain the code: wipe them from the DB once they leave the queue.
const REDACTED_BODY = "CASE WHEN kind = 'otp' THEN '[redacted]' ELSE body END";

const stmts = {
  insert: db.prepare(`
    INSERT INTO messages (id, client_id, phone, body, kind, priority, status, attempts, next_attempt_at, expires_at, created_at, updated_at)
    VALUES (@id, @clientId, @phone, @body, @kind, @priority, 'queued', 0, @now, @expiresAt, @now, @now)`),
  next: db.prepare(`
    SELECT * FROM messages WHERE status = 'queued' AND next_attempt_at <= ?
    ORDER BY priority DESC, created_at ASC LIMIT 1`),
  markSending: db.prepare("UPDATE messages SET status = 'sending', updated_at = ? WHERE id = ?"),
  markSent: db.prepare(`
    UPDATE messages SET status = 'sent', gateway_id = ?, attempts = attempts + 1, error = NULL,
      body = ${REDACTED_BODY}, updated_at = ? WHERE id = ?`),
  retry: db.prepare(`
    UPDATE messages SET status = 'queued', attempts = ?, next_attempt_at = ?, error = ?, updated_at = ? WHERE id = ?`),
  fail: db.prepare(`
    UPDATE messages SET status = 'failed', attempts = ?, error = ?, body = ${REDACTED_BODY}, updated_at = ? WHERE id = ?`),
  recover: db.prepare("UPDATE messages SET status = 'queued', updated_at = ? WHERE status = 'sending'"),
  cleanupOtps: db.prepare('DELETE FROM otps WHERE created_at < ?'),
  cleanupMessages: db.prepare('DELETE FROM messages WHERE created_at < ?'),
};

export function enqueue({ clientId, phone, body, kind, priority = 0, expiresAt = null }) {
  const id = crypto.randomUUID();
  stmts.insert.run({ id, clientId, phone, body, kind, priority, expiresAt, now: Date.now() });
  return id;
}

async function processMessage(gateway, msg, log) {
  const now = Date.now();
  if (msg.expires_at && msg.expires_at <= now) {
    stmts.fail.run(msg.attempts, 'expired before it could be sent', now, msg.id);
    return false;
  }
  stmts.markSending.run(now, msg.id);
  try {
    const { gatewayId } = await gateway.send(msg.phone, msg.body);
    stmts.markSent.run(gatewayId, Date.now(), msg.id);
    log.info(`[queue] ${msg.kind} ${msg.id} -> ${maskPhone(msg.phone)} handed to gateway`);
  } catch (err) {
    const attempts = msg.attempts + 1;
    const error = String(err.message).slice(0, 500);
    if (err.retryable !== false && attempts < config.maxSendAttempts) {
      const backoffMs = 15_000 * 2 ** (attempts - 1); // 15s, 30s, 60s...
      stmts.retry.run(attempts, Date.now() + backoffMs, error, Date.now(), msg.id);
      log.warn(`[queue] ${msg.id} failed (attempt ${attempts}), retrying in ${backoffMs / 1000}s: ${error}`);
    } else {
      stmts.fail.run(attempts, error, Date.now(), msg.id);
      log.error(`[queue] ${msg.id} failed permanently: ${error}`);
    }
  }
  return true;
}

function housekeeping() {
  const now = Date.now();
  stmts.cleanupOtps.run(now - 24 * 3600_000);
  stmts.cleanupMessages.run(now - config.messageRetentionDays * 24 * 3600_000);
}

/** Sends queued messages one at a time, with a pause between sends to protect the SIM. */
export function startWorker(gateway, { log = console } = {}) {
  stmts.recover.run(Date.now()); // messages interrupted by a crash/restart go back in the queue
  let stopped = false;
  let timer;
  let lastHousekeeping = 0;

  const tick = async () => {
    let delay = config.queuePollMs;
    try {
      if (Date.now() - lastHousekeeping > 3600_000) {
        housekeeping();
        lastHousekeeping = Date.now();
      }
      const msg = stmts.next.get(Date.now());
      if (msg && (await processMessage(gateway, msg, log))) delay = config.sendIntervalMs;
      else if (msg) delay = 0;
    } catch (err) {
      log.error('[queue] worker error', err);
    }
    if (!stopped) timer = setTimeout(tick, delay);
  };
  timer = setTimeout(tick, 0);

  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
