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
