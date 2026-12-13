import crypto from 'node:crypto';
import { db } from './db.js';

export const hashKey = (key) => crypto.createHash('sha256').update(key).digest('hex');

/** Creates a website/app client. The returned apiKey is shown once and never stored in plain text. */
export function createClient(name, senderName = name) {
  const apiKey = `sk_${crypto.randomBytes(24).toString('base64url')}`;
  const info = db
    .prepare('INSERT INTO clients (name, sender_name, key_hash, created_at) VALUES (?, ?, ?, ?)')
    .run(name, senderName, hashKey(apiKey), Date.now());
  return { id: Number(info.lastInsertRowid), name, senderName, apiKey };
}

/** Replaces a website's API key (the old one stops working at once). Name and templates are kept. */
export function rotateClientKey(id) {
  const apiKey = `sk_${crypto.randomBytes(24).toString('base64url')}`;
  const changed = db.prepare('UPDATE clients SET key_hash = ? WHERE id = ?').run(hashKey(apiKey), id).changes;
  return changed ? apiKey : null;
}

export function findClientByKey(apiKey) {
  return db.prepare('SELECT * FROM clients WHERE key_hash = ? AND active = 1').get(hashKey(apiKey));
}

export const listClients = () =>
  db.prepare('SELECT id, name, sender_name, active, created_at FROM clients ORDER BY id').all();

export const getClient = (id) =>
  db.prepare('SELECT id, name, sender_name, active, created_at FROM clients WHERE id = ?').get(id);

export function updateClient(id, { name, senderName }) {
  const c = getClient(id);
  if (!c) return null;
  db.prepare('UPDATE clients SET name = ?, sender_name = ? WHERE id = ?').run(name ?? c.name, senderName ?? c.sender_name, id);
  return getClient(id);
}

export const setClientActive = (id, active) =>
  db.prepare('UPDATE clients SET active = ? WHERE id = ?').run(active ? 1 : 0, id).changes > 0;
