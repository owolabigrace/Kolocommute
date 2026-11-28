/**
 * Storage. SQLite through node:sqlite -- no driver to install, and synchronous statements, which is what
 * makes the atomicity rules in docs/API_CONTRACT.md expressible as an ordinary transaction.
 *
 * Money is INTEGER minor units, never a float and never a string in arithmetic position. SQLite's INTEGER
 * is 8 bytes, so the ceiling is ~9.2e18 minor units -- about 9.2 trillion USDC. The wire format stays a
 * decimal string; conversion happens at the edge.
 */
import { DatabaseSync } from 'node:sqlite';

export type DB = DatabaseSync;

export function openDb(path = process.env.KOLO_DB ?? 'kolo.sqlite'): DB {
  const db = new DatabaseSync(path);
  // WAL lets reads continue while a charge holds its write transaction.
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  // Without this a concurrent writer fails instantly instead of waiting its turn.
  db.exec('PRAGMA busy_timeout = 5000');
  migrate(db);
  return db;
}

function migrate(db: DB) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS devices (
      wallet        TEXT PRIMARY KEY,
      device_key    TEXT NOT NULL,
      registered_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS passes (
      wallet     TEXT PRIMARY KEY,
      balance    INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
      updated_at TEXT NOT NULL
    );

    -- The replay guard. PRIMARY KEY is the UNIQUE constraint the contract calls for; the insert happens
    -- inside the same transaction as the debit, so a nonce is never spent by a charge that was rejected.
    CREATE TABLE IF NOT EXISTS nonces (
      nonce     TEXT PRIMARY KEY,
      charge_id TEXT NOT NULL,
      seen_at   TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS charges (
      id             TEXT PRIMARY KEY,
      idem_key       TEXT NOT NULL UNIQUE,
      status         TEXT NOT NULL CHECK (status IN ('pending','confirmed','failed')),
      amount         INTEGER NOT NULL,
      route_id       TEXT NOT NULL,
      passenger      TEXT NOT NULL,
      driver         TEXT NOT NULL,
      created_at     TEXT NOT NULL,
      signature      TEXT,
      simulated      INTEGER NOT NULL DEFAULT 0,
      failure_reason TEXT
    );
    CREATE INDEX IF NOT EXISTS charges_passenger ON charges(passenger, created_at DESC);
    CREATE INDEX IF NOT EXISTS charges_driver    ON charges(driver, created_at DESC);

    CREATE TABLE IF NOT EXISTS topups (
      id            TEXT PRIMARY KEY,
      wallet        TEXT NOT NULL,
      amount        INTEGER NOT NULL,
      created_at    TEXT NOT NULL,
      source_chain  TEXT,
      source_tx_url TEXT,
      signature     TEXT
    );
    CREATE INDEX IF NOT EXISTS topups_wallet ON topups(wallet, created_at DESC);
  `);
}

/** BEGIN IMMEDIATE, so the write lock is taken up front rather than on first write and upgraded. */
export function inTransaction<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* the transaction was already resolved; the original error is the interesting one */
    }
    throw err;
  }
}
