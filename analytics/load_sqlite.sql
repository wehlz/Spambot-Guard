-- =============================================================================
-- Spambot Guard analytics: SQLite loader (sqlite3 CLI 3.32+)
-- Run from the repository root after `npm run analytics:export`:
--
--   sqlite3 analytics/out/spambot_guard.sqlite \
--     ".read analytics/load_sqlite.sql" \
--     ".read analytics/schema_and_queries.sql"
--
-- Tables are created with explicit types BEFORE .import so numeric columns
-- compare numerically. Column order must match analytics/bi_tables.ts.
-- =============================================================================

DROP TABLE IF EXISTS comments_scored;
CREATE TABLE comments_scored (
  run_id                   TEXT,
  record_id                TEXT PRIMARY KEY,
  page_id                  TEXT,
  dataset_file             TEXT,
  source                   TEXT,
  platform                 TEXT,
  label                    TEXT,
  is_labeled               INTEGER,
  is_bot                   INTEGER,
  is_op                    INTEGER,
  username_pseudonym       TEXT,
  content_chars            INTEGER,
  content_tokens           INTEGER,
  has_timestamp            INTEGER,
  timestamp_precision_s    DOUBLE,
  trust_score              INTEGER,
  suspicion_points         INTEGER,
  suspicion_level          TEXT,
  score_band               TEXT,
  score_band_floor         INTEGER,
  pred_likely_automated    INTEGER,
  pred_caution_or_worse    INTEGER,
  outcome_likely_automated TEXT,
  outcome_caution_or_worse TEXT,
  flag_count               INTEGER,
  heuristic_flag_count     INTEGER,
  coordination_flag_count  INTEGER,
  is_coordinated           INTEGER,
  flags_joined             TEXT
);
.import --csv --skip 1 analytics/out/comments_scored.csv comments_scored

DROP TABLE IF EXISTS comment_flags;
CREATE TABLE comment_flags (
  run_id          TEXT,
  record_id       TEXT,
  flag            TEXT,
  flag_raw        TEXT,
  category        TEXT,
  points          INTEGER,
  is_page_context INTEGER
);
.import --csv --skip 1 analytics/out/comment_flags.csv comment_flags

DROP TABLE IF EXISTS signal_catalog;
CREATE TABLE signal_catalog (
  flag       TEXT PRIMARY KEY,
  category   TEXT,
  points     INTEGER,
  confidence TEXT,
  trigger_rule TEXT
);
.import --csv --skip 1 analytics/out/signals.csv signal_catalog
