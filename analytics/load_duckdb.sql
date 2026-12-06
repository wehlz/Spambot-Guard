-- =============================================================================
-- Spambot Guard analytics: DuckDB loader
-- Run from the repository root after `npm run analytics:export`:
--
--   duckdb analytics/out/spambot_guard.duckdb \
--     -c ".read analytics/load_duckdb.sql" \
--     -c ".read analytics/schema_and_queries.sql"
--
-- Column order must match analytics/bi_tables.ts (tests/analytics.test.ts
-- checks this file against the exporter).
-- =============================================================================

-- Fact: one row per scored comment (labeled and unlabeled)
DROP TABLE IF EXISTS comments_scored;
CREATE TABLE comments_scored (
  run_id                   TEXT,
  record_id                TEXT PRIMARY KEY,
  page_id                  TEXT,
  dataset_file             TEXT,
  source                   TEXT,
  platform                 TEXT,
  label                    TEXT,     -- 'bot' | 'human' | 'unlabeled'
  is_labeled               INTEGER,  -- 0/1
  is_bot                   INTEGER,  -- 0/1 (0 when unlabeled; filter on is_labeled)
  is_op                    INTEGER,  -- 0/1 page subject
  username_pseudonym       TEXT,
  content_chars            INTEGER,
  content_tokens           INTEGER,
  has_timestamp            INTEGER,
  timestamp_precision_s    DOUBLE,   -- -1 = no parseable timestamp
  trust_score              INTEGER,
  suspicion_points         INTEGER,
  suspicion_level          TEXT,     -- 'low' | 'medium' | 'high'
  score_band               TEXT,
  score_band_floor         INTEGER,
  pred_likely_automated    INTEGER,  -- trust < 40 (red badge)
  pred_caution_or_worse    INTEGER,  -- trust < 70 (yellow or red)
  outcome_likely_automated TEXT,     -- TP | FP | FN | TN | UNLABELED
  outcome_caution_or_worse TEXT,
  flag_count               INTEGER,
  heuristic_flag_count     INTEGER,
  coordination_flag_count  INTEGER,
  is_coordinated           INTEGER,
  flags_joined             TEXT      -- 'A | B' or 'none'
);
COPY comments_scored FROM 'analytics/out/comments_scored.csv' (HEADER);

-- Bridge: one row per comment x flag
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
COPY comment_flags FROM 'analytics/out/comment_flags.csv' (HEADER);

-- Dimension: every scoring signal, including ones that never fired
DROP TABLE IF EXISTS signal_catalog;
CREATE TABLE signal_catalog (
  flag       TEXT PRIMARY KEY,
  category   TEXT,
  points     INTEGER,
  confidence TEXT,
  trigger_rule TEXT
);
COPY signal_catalog FROM 'analytics/out/signals.csv' (HEADER);

-- Raw eval datasets (DuckDB only: SQLite has no JSONL reader). Gives access
-- to comment text and notes; join on record_id = id.
CREATE OR REPLACE TABLE eval_records AS
SELECT *
FROM read_json_auto('eval/datasets/**/*.jsonl',
                    format = 'newline_delimited',
                    union_by_name = true,
                    filename = true);
