-- D1 (SQLite) schema for Emberfall. LOCAL DRAFT; apply only to a local/preview database after owner approval.
PRAGMA foreign_keys = ON;

CREATE TABLE accounts (
  account_id    TEXT PRIMARY KEY,            -- 'acc_<uuid>', identical to PlayerSave.accountId, never changes
  email         TEXT UNIQUE COLLATE NOCASE,  -- lowercased at the edge; nullable for guest/google-only
  password_hash TEXT,                        -- base64 PBKDF2-SHA256 output (never returned, never logged)
  password_salt TEXT,                        -- base64, 16 random bytes per user
  password_iter INTEGER,                     -- iteration count used for this hash (so it can be raised later)
  display_name  TEXT UNIQUE COLLATE NOCASE,  -- leaderboard name: 3-16 letters/digits, filtered
  tz_offset_min INTEGER NOT NULL DEFAULT 0,   -- the time zone free-energy windows use; set at registration, changeable once per 7 days
  tz_changed_at INTEGER NOT NULL DEFAULT 0,   -- ms epoch of registration or the last change
  guest         INTEGER NOT NULL DEFAULT 1,
  banned        INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL             -- ms epoch (server clock)
);

CREATE TABLE identities (                     -- sign-in methods attached to an account
  provider     TEXT NOT NULL CHECK (provider IN ('local_password','guest','google_play_games','google')),
  external_id  TEXT NOT NULL,                -- lowercase email | guest token id | Play Games player id | Google account `sub`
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
  squad      TEXT,                           -- hero uids chosen when the seed was issued; the replay uses exactly this squad
  save_revision INTEGER,                     -- saves.revision at that moment
  save_json  TEXT,                           -- the save as it was then; the replay uses this, not whatever is uploaded later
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

-- Phase 2: server-authoritative economy ---------------------------------------------------------------------------
CREATE TABLE auth_state (                     -- the server's own copy of each player's economic state, rebuilt only by replaying txns
  account_id    TEXT PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
  nonce         INTEGER NOT NULL,            -- == json.rngNonce; the next txn the server accepts has exactly this nonce
  last_at       INTEGER NOT NULL,            -- timestamp of the last accepted txn (client clocks may never go backwards)
  baseline_json TEXT NOT NULL,               -- the state the ledger starts from (the one trusted import; see baseline.ts)
  json          TEXT NOT NULL,               -- baseline + every txn in `txns`, replayed
  updated_at    INTEGER NOT NULL
);
CREATE TABLE claim_seeds (                    -- battle seeds a txn has used; a seed can back one claim only
  account_id TEXT NOT NULL, seed INTEGER NOT NULL, kind TEXT NOT NULL, used_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, seed, kind)
);
CREATE TABLE battle_tickets (                 -- one per accepted stage-start (energy) txn; a stage clear consumes one for that stage
  id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL, stage_id TEXT NOT NULL, nonce INTEGER NOT NULL
);
CREATE INDEX idx_battle_tickets ON battle_tickets(account_id, stage_id);
CREATE TABLE security_log (                   -- rejected txns, tampered saves, baseline clamps, admin rebaselines
  id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, account_id TEXT, kind TEXT NOT NULL, detail TEXT NOT NULL
);
CREATE INDEX idx_security_log ON security_log(account_id, at);

-- Arena (async PvP) -----------------------------------------------------------------------------------------------
CREATE TABLE arena_ratings (                  -- a player's rating for `week`; carried to a later week by soft resets when touched
  account_id TEXT PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
  rating INTEGER NOT NULL, week INTEGER NOT NULL, wins INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL
);
CREATE INDEX idx_arena_rank ON arena_ratings(week, rating DESC, updated_at);
CREATE TABLE arena_week_final (               -- the rating a participant ended a week with (written before their row rolls into a new week)
  week INTEGER NOT NULL, account_id TEXT NOT NULL, rating INTEGER NOT NULL, PRIMARY KEY (week, account_id)
);
CREATE TABLE arena_defense (                  -- the squad others fight, frozen from the server's own state when it was set
  account_id TEXT PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
  squad TEXT NOT NULL, snapshot TEXT NOT NULL, power INTEGER NOT NULL, set_at INTEGER NOT NULL
);
CREATE TABLE arena_offers (                   -- the 3 opponents shown today; n = 0 first list, 1 after the free daily refresh
  account_id TEXT NOT NULL, day INTEGER NOT NULL, n INTEGER NOT NULL, offers TEXT NOT NULL, PRIMARY KEY (account_id, day, n)
);
CREATE TABLE arena_attacks (                  -- one row per attack: both snapshots and the seed are locked at start, the result is the server's replay
  id INTEGER PRIMARY KEY AUTOINCREMENT, attacker TEXT NOT NULL, defender TEXT NOT NULL, bot INTEGER NOT NULL,
  day INTEGER NOT NULL, week INTEGER NOT NULL, seed INTEGER NOT NULL,
  att_snapshot TEXT NOT NULL, def_snapshot TEXT NOT NULL, att_rating INTEGER NOT NULL, def_rating INTEGER NOT NULL,
  issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER,
  result TEXT, delta_att INTEGER, delta_def INTEGER, forfeit INTEGER NOT NULL DEFAULT 0,
  UNIQUE (attacker, seed)
);
CREATE INDEX idx_arena_attacks_day ON arena_attacks(attacker, day);
CREATE INDEX idx_arena_attacks_def ON arena_attacks(defender, used_at);
CREATE TABLE arena_payouts (kind TEXT NOT NULL, key INTEGER NOT NULL, players INTEGER NOT NULL, finalized_at INTEGER NOT NULL, PRIMARY KEY (kind, key));  -- 'week' | 'day'

-- Live events -----------------------------------------------------------------------------------------------------
CREATE TABLE events (                         -- the server-side schedule: every start and end is in SERVER time; the device clock is never consulted
  id        TEXT PRIMARY KEY,                -- 'calendar' | 'wheel' | 'lantern' | 'weekend:<week>' | 'merchant:<day>' | 'cshop:<week>' | 'fban:<window>' | 'bossrush:<week>'
  type      TEXT NOT NULL,                   -- login_calendar | weekend_double | ember_wheel | wandering_merchant | lantern_chest | cinder_shop | featured_banner | boss_rush
  start_ms  INTEGER NOT NULL, end_ms INTEGER NOT NULL,
  config    TEXT NOT NULL,                   -- JSON copied into every claim and compared with this row
  enabled   INTEGER NOT NULL DEFAULT 1       -- the owner can switch any row off
);
CREATE INDEX idx_events_window ON events(start_ms, end_ms);
ALTER TABLE auth_state ADD COLUMN synced_at INTEGER NOT NULL DEFAULT 0;   -- server time of the last claim batch: a lower bound for the next one

-- Boss Rush (events batch 2, part 3) -------------------------------------------------------------------------------
CREATE TABLE boss_rush_runs (                 -- one row per attempt: the squad snapshot (from the server's own state) and the seed are locked at start
  id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL, event_id TEXT NOT NULL, day INTEGER NOT NULL, seed INTEGER NOT NULL,
  snapshot TEXT NOT NULL, issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER,
  stages INTEGER, turns INTEGER, score INTEGER,  -- the server's replay; NULL until finished (an unfinished run still uses its attempt)
  UNIQUE (account_id, seed)
);
CREATE INDEX idx_boss_rush_runs_day ON boss_rush_runs(account_id, event_id, day);
CREATE TABLE boss_rush_best (                 -- best replayed run per player per window: milestones are checked against `stages`, placement uses `score`
  event_id TEXT NOT NULL, account_id TEXT NOT NULL, stages INTEGER NOT NULL, score INTEGER NOT NULL, turns INTEGER NOT NULL, submitted_at INTEGER NOT NULL,
  PRIMARY KEY (event_id, account_id)
);
CREATE INDEX idx_boss_rush_best_rank ON boss_rush_best(event_id, score DESC, submitted_at);
CREATE TABLE boss_rush_payouts (event_id TEXT PRIMARY KEY, players INTEGER NOT NULL, paid INTEGER NOT NULL, finalized_at INTEGER NOT NULL);   -- also '_rewards_from' (first time the switch was seen on)
