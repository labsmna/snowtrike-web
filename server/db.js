/* Snowtrike · base de dades (SQLite, inclosa a Node 22).
   Fitxer: data/snowtrike.db. Per passar a PostgreSQL més endavant només cal canviar aquest mòdul. */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DIR = path.join(__dirname, '..', 'data');
fs.mkdirSync(DIR, { recursive: true });
const db = new DatabaseSync(process.env.DB_FILE || path.join(DIR, 'snowtrike.db'));

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass TEXT NOT NULL,
  nom TEXT NOT NULL DEFAULT '',
  cognoms TEXT NOT NULL DEFAULT '',
  tel TEXT NOT NULL DEFAULT '',
  fact TEXT NOT NULL DEFAULT '{}',      -- dades de facturació (JSON)
  env TEXT NOT NULL DEFAULT '{"same":true}', -- adreça d'enviament (JSON)
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  n TEXT NOT NULL UNIQUE,                -- ST-2026-0001
  token TEXT NOT NULL,                   -- per veure la comanda sense compte
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  email TEXT NOT NULL,
  contact TEXT NOT NULL, fact TEXT NOT NULL, env TEXT NOT NULL,
  metode TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | paid | shipped | cancelled
  total_cents INTEGER NOT NULL,
  has_quote INTEGER NOT NULL DEFAULT 0,   -- té productes amb preu a consultar
  stripe_session TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at TEXT
);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  sku TEXT NOT NULL, name TEXT NOT NULL, variant TEXT NOT NULL DEFAULT '',
  options TEXT NOT NULL DEFAULT '{}',
  qty INTEGER NOT NULL, unit_cents INTEGER, plan TEXT NOT NULL DEFAULT ''
);

-- Factures: numeració correlativa per sèrie i any, només quan la comanda està pagada.
CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id),
  number TEXT NOT NULL UNIQUE,           -- F2026-0001
  year INTEGER NOT NULL, seq INTEGER NOT NULL,
  base_cents INTEGER NOT NULL, vat_cents INTEGER NOT NULL, total_cents INTEGER NOT NULL,
  issued_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (year, seq)
);
`);

/* Transacció senzilla */
function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

module.exports = { db, tx };
