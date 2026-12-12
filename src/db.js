import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { config } from './config.js';

if (config.dbPath !== ':memory:') fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });

export const db = new Database(config.dbPath);
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');

db.exec(`
CREATE TABLE IF NOT EXISTS clients (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  key_hash    TEXT NOT NULL UNIQUE,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS otps (
  id          INTEGER PRIMARY KEY,
  client_id   INTEGER NOT NULL,
  phone       TEXT NOT NULL,
  purpose     TEXT NOT NULL,
  code_hash   TEXT NOT NULL,
  request_ip  TEXT,
  attempts    INTEGER NOT NULL DEFAULT 0,
  expires_at  INTEGER NOT NULL,
  consumed_at INTEGER,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_otps_lookup ON otps (client_id, phone, purpose, created_at);
CREATE INDEX IF NOT EXISTS idx_otps_phone  ON otps (phone, created_at);
CREATE INDEX IF NOT EXISTS idx_otps_ip     ON otps (request_ip, created_at);

CREATE TABLE IF NOT EXISTS messages (
  id              TEXT PRIMARY KEY,
  client_id       INTEGER,
  phone           TEXT NOT NULL,
  body            TEXT NOT NULL,
  kind            TEXT NOT NULL,            -- otp | notify
  priority        INTEGER NOT NULL DEFAULT 0,
  status          TEXT NOT NULL,            -- queued | sending | sent | delivered | failed
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL,
  expires_at      INTEGER,
  gateway_id      TEXT,
  error           TEXT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_queue   ON messages (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_messages_gateway ON messages (gateway_id);
`);
