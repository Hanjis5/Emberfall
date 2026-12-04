-- D1 (SQLite) schema for Emberfall. LOCAL DRAFT; apply only to a local/preview database after owner approval.
PRAGMA foreign_keys = ON;

CREATE TABLE accounts (
  account_id    TEXT PRIMARY KEY,            -- 'acc_<uuid>', identical to PlayerSave.accountId, never changes
  email         TEXT UNIQUE COLLATE NOCASE,  -- lowercased at the edge; nullable for guest/google-only
  password_hash TEXT,                        -- base64 PBKDF2-SHA256 output (never returned, never logged)
  password_salt TEXT,                        -- base64, 16 random bytes per user
  password_iter INTEGER,                     -- iteration count used for this hash (so it can be raised later)
  display_name  TEXT UNIQUE COLLATE NOCASE,  -- leaderboard name: 3-16 letters/digits, filtered
  guest         INTEGER NOT NULL DEFAULT 1,
  banned        INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL             -- ms epoch (server clock)
);

CREATE TABLE identities (                     -- sign-in methods attached to an account
  provider     TEXT NOT NULL CHECK (provider IN ('local_password','guest','google_play_games')),
  external_id  TEXT NOT NULL,                -- lowercase email | guest token id | Play Games player id
  account_id   TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
  linked_at    INTEGER NOT NULL,
  PRIMARY KEY (provider, external_id)        -- an identity maps to exactly one account
);
CREATE INDEX idx_identities_account ON identities(account_id);

CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,              -- sha256(token); raw token only lives on the device
  account_id  TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL               -- 30 days after creation
);
CREATE INDEX idx_sessions_account ON sessions(account_id);

CREATE TABLE login_failures (                 -- rate limit: 5 failures / 15 min per email and per IP
  key TEXT NOT NULL,                         -- 'email:<lowercase email>' | 'ip:<address>' | 'reg:<address>'
  at  INTEGER NOT NULL
);
CREATE INDEX idx_login_failures ON login_failures(key, at);

CREATE TABLE saves (
  account_id TEXT PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
  revision   INTEGER NOT NULL,               -- compared with the client's If-Match header
  version    INTEGER NOT NULL,               -- PlayerSave.version (schema migration level)
  json       TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE save_backups (                   -- the last 3 replaced saves; slot 0 = newest
  account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
  slot       INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 2),
  json       TEXT NOT NULL,
  saved_at   INTEGER NOT NULL,
  reason     TEXT NOT NULL DEFAULT 'replaced',  -- replaced | conflict_loser | restore
  PRIMARY KEY (account_id, slot)
);

-- Daily boss trial leaderboard. The score is computed by the server replaying the fight; clients never send damage.
CREATE TABLE leaderboard_boss (
  day        INTEGER NOT NULL,               -- UTC day number: floor(ms / 86400000)
  account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
  boss_id    TEXT NOT NULL,
  damage     INTEGER NOT NULL,               -- best server-computed damage that day
  seed       INTEGER NOT NULL,
  squad      TEXT NOT NULL,                  -- JSON: hero uids in order
  submitted_at INTEGER NOT NULL,
  PRIMARY KEY (day, account_id)              -- one best score per player per day
);
CREATE INDEX idx_lb_boss_rank ON leaderboard_boss(day, damage DESC, submitted_at);

CREATE TABLE leaderboard_payouts (            -- one row per finalized day (idempotent rank rewards)
  day INTEGER PRIMARY KEY, players INTEGER NOT NULL, finalized_at INTEGER NOT NULL
);

CREATE TABLE mail (                           -- server-addressed inbox messages (rank rewards); claimed on the client via the economy module
  id         TEXT PRIMARY KEY,               -- e.g. 'lb:<day>:<accountId>'
  account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  reward     TEXT,                           -- JSON Reward
  sent_at    INTEGER NOT NULL,
  expires_at INTEGER
);
CREATE INDEX idx_mail_account ON mail(account_id, sent_at);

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

CREATE TABLE battle_seeds (                   -- server-issued, single-use battle seeds (daily boss leaderboard + future claim replay protection)
  account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
  seed       INTEGER NOT NULL,               -- random uint32 chosen by the server
  kind       TEXT NOT NULL,                  -- 'boss'
  day        INTEGER NOT NULL,               -- UTC day it was issued (a seed only counts on that day)
  boss_id    TEXT NOT NULL,
  issued_at  INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,               -- issued_at + 30 minutes
  used_at    INTEGER,                        -- set exactly once, atomically, when a score is submitted with it
  PRIMARY KEY (account_id, seed)
);
CREATE INDEX idx_battle_seeds_day ON battle_seeds(account_id, kind, day);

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
