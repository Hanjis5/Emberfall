-- D1 (SQLite) schema for Emberfall. LOCAL DRAFT; apply only to a local/preview database after owner approval.
PRAGMA foreign_keys = ON;

CREATE TABLE accounts (
  account_id    TEXT PRIMARY KEY,            -- 'acc_<uuid>', identical to PlayerSave.accountId, never changes
  username      TEXT UNIQUE COLLATE NOCASE,  -- nullable for guests
  password_hash TEXT,                        -- PBKDF2/argon-style hash (null for guest / google-only)
  password_salt TEXT,
  guest         INTEGER NOT NULL DEFAULT 1,
  banned        INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL             -- ms epoch (server clock)
);

CREATE TABLE identities (                     -- sign-in methods attached to an account
  provider     TEXT NOT NULL CHECK (provider IN ('local_password','guest','google_play_games')),
  external_id  TEXT NOT NULL,                -- lowercase username | guest token id | Play Games player id
  account_id   TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
  linked_at    INTEGER NOT NULL,
  PRIMARY KEY (provider, external_id)        -- an identity maps to exactly one account
);
CREATE INDEX idx_identities_account ON identities(account_id);

CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,              -- sha256(token); raw token only lives on the device
  account_id  TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL
);

CREATE TABLE saves (
  account_id TEXT PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
  revision   INTEGER NOT NULL,               -- compared with the client's If-Match header
  version    INTEGER NOT NULL,               -- PlayerSave.version (schema migration level)
  json       TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE save_backups (
  account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
  slot       INTEGER NOT NULL,
  json       TEXT NOT NULL,
  saved_at   INTEGER NOT NULL,
  PRIMARY KEY (account_id, slot)
);

CREATE TABLE txns (                           -- economy ledger (mirror of save.ledger, kept forever server-side)
  txn_id     TEXT PRIMARY KEY,               -- '<accountId>:<nonce>'
  account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
  nonce      INTEGER NOT NULL,
  kind       TEXT NOT NULL,
  seed       INTEGER NOT NULL,
  at         INTEGER NOT NULL,
  input      TEXT NOT NULL,                  -- JSON: everything needed to replay
  result     TEXT NOT NULL,                  -- JSON summary the client claimed
  d_gold     INTEGER NOT NULL,
  d_diamonds INTEGER NOT NULL,
  verified   INTEGER NOT NULL DEFAULT 0,     -- 1 = server replay matched
  UNIQUE (account_id, nonce)
);
CREATE INDEX idx_txns_account ON txns(account_id, at);

CREATE TABLE battle_seeds (                   -- single-use battle claim seeds (replay protection)
  account_id TEXT NOT NULL, seed INTEGER NOT NULL, used_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, seed)
);

CREATE TABLE purchases (
  receipt_id     TEXT PRIMARY KEY,           -- Play orderId; UNIQUE => a receipt can be granted once
  purchase_token TEXT NOT NULL UNIQUE,
  account_id     TEXT NOT NULL REFERENCES accounts(account_id),
  sku            TEXT NOT NULL,
  state          TEXT NOT NULL CHECK (state IN ('verified','granted','refunded','rejected')),
  acknowledged   INTEGER NOT NULL DEFAULT 0,
  verified_at    INTEGER NOT NULL
);
CREATE INDEX idx_purchases_account ON purchases(account_id);

CREATE TABLE content_versions (
  version         INTEGER PRIMARY KEY,
  r2_key          TEXT NOT NULL,             -- e.g. content/content-v1.json
  sha256          TEXT NOT NULL,
  min_app_version INTEGER NOT NULL,
  published_at    INTEGER NOT NULL,
  active          INTEGER NOT NULL DEFAULT 0 -- exactly one active row => served by GET /v1/content/manifest
);

CREATE TABLE admin_roles (                    -- the real admin gate: role is checked server-side per request
  account_id TEXT PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('admin','support')),
  granted_by TEXT, granted_at INTEGER NOT NULL
);
CREATE TABLE admin_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT, detail TEXT
);
