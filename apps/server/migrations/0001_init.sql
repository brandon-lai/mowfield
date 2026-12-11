-- Mowfield's only persistent data: daily boards, the stripe gallery and a
-- first-party event log. Written to port to Postgres unchanged except for
-- types noted inline (no AUTOINCREMENT, no SQLite-only functions; upserts use
-- ON CONFLICT ... DO UPDATE, which both support). Times are epoch ms (BIGINT).
-- No column holds an IP address: client_key is a salted, daily-rotating hash.

CREATE TABLE daily_board (
  day TEXT NOT NULL,            -- YYYY-MM-DD (UTC); Postgres: date
  mode TEXT NOT NULL,           -- classic | zen
  player TEXT NOT NULL,         -- random anonymous id from the browser
  name TEXT NOT NULL,
  best_tier INTEGER NOT NULL DEFAULT 1,
  reseeds INTEGER NOT NULL DEFAULT 0,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (day, mode, player)
);
CREATE INDEX daily_board_tier ON daily_board (day, mode, best_tier DESC);
CREATE INDEX daily_board_reseeds ON daily_board (day, mode, reseeds DESC);

CREATE TABLE gallery (
  id TEXT PRIMARY KEY,
  created_at BIGINT NOT NULL,
  name TEXT NOT NULL,
  w INTEGER NOT NULL,
  h INTEGER NOT NULL,
  grid TEXT NOT NULL,           -- base64 of deflate-raw tile bytes; Postgres: bytea
  client_key TEXT NOT NULL,
  reports INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0, -- 0 shown, 1 hidden by reports, 2 hidden by admin; Postgres: smallint
  shares INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX gallery_list ON gallery (hidden, created_at DESC);
CREATE INDEX gallery_client ON gallery (client_key, created_at);

CREATE TABLE gallery_reports (
  drawing_id TEXT NOT NULL,
  client_key TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (drawing_id, client_key)
);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  anon TEXT NOT NULL,
  session TEXT NOT NULL,
  day TEXT NOT NULL,
  ts BIGINT NOT NULL,
  kind TEXT NOT NULL,           -- session_start | session_end | tier | share | reseed
  mode TEXT NOT NULL,
  value REAL NOT NULL DEFAULT 0 -- Postgres: double precision
);
CREATE INDEX events_kind_day ON events (kind, day);
CREATE INDEX events_anon_day ON events (anon, day);

CREATE TABLE rate_limit (
  client_key TEXT NOT NULL,
  bucket TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (client_key, bucket)
);
