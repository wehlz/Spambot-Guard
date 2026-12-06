-- =============================================================================
-- Spambot Guard: risk analytics over eval runs
-- Portable SQL: runs unchanged on DuckDB (0.10+) and SQLite (3.25+).
--
-- 1. npm run analytics:export          -> analytics/out/*.csv
-- 2. Load the tables with ONE of:
--      duckdb  analytics/out/spambot_guard.duckdb -c ".read analytics/load_duckdb.sql" -c ".read analytics/schema_and_queries.sql"
--      sqlite3 analytics/out/spambot_guard.sqlite ".read analytics/load_sqlite.sql" ".read analytics/schema_and_queries.sql"
--
-- Tables (see analytics/README.md for the data dictionary):
--   comments_scored  fact    1 row per scored comment
--   comment_flags    bridge  1 row per comment x flag
--   signal_catalog   dim     1 row per scoring signal (incl. never-fired)
--
-- Portability rules used throughout: ratios multiply by 1.0 (SQLite integer
-- division), NULLIF guards every denominator, no engine-specific functions,
-- and ORDER BY never sorts on a nullable column.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- Analysis layer
-- -----------------------------------------------------------------------------

-- Ground-truth rows only (unlabeled snapshots are excluded from accuracy KPIs).
DROP VIEW IF EXISTS v_labeled;
CREATE VIEW v_labeled AS
SELECT *
FROM comments_scored
WHERE is_labeled = 1;

-- Every flag hit on a labeled comment, with its label and outcome attached.
DROP VIEW IF EXISTS v_labeled_flag_hits;
CREATE VIEW v_labeled_flag_hits AS
SELECT
  f.record_id,
  f.flag,
  f.category,
  f.points,
  c.platform,
  c.is_bot,
  c.trust_score,
  c.outcome_likely_automated,
  c.outcome_caution_or_worse
FROM comment_flags AS f
JOIN v_labeled AS c
  ON c.record_id = f.record_id;


-- =============================================================================
-- Q1. Platform flag trigger rates
-- How often does each signal fire on each platform (all scored comments,
--     labeled or not)? Silent signals are kept (LEFT JOIN onto the catalog) so
--     dead rules are visible. RANK() orders signals within each platform.
-- =============================================================================
-- @query q1_platform_flag_trigger_rates
WITH platform_totals AS (
  SELECT platform, COUNT(*) AS comments
  FROM comments_scored
  GROUP BY platform
),
platform_signal_grid AS (
  SELECT p.platform, p.comments, s.flag, s.category, s.points
  FROM platform_totals AS p
  CROSS JOIN signal_catalog AS s
),
hits AS (
  SELECT c.platform, f.flag, COUNT(DISTINCT f.record_id) AS fires
  FROM comment_flags AS f
  JOIN comments_scored AS c ON c.record_id = f.record_id
  GROUP BY c.platform, f.flag
)
SELECT
  g.platform,
  g.flag,
  g.category,
  g.points,
  g.comments,
  COALESCE(h.fires, 0)                                   AS fires,
  ROUND(COALESCE(h.fires, 0) * 1.0 / g.comments, 4)      AS trigger_rate,
  RANK() OVER (
    PARTITION BY g.platform
    ORDER BY COALESCE(h.fires, 0) DESC
  )                                                      AS rank_in_platform
FROM platform_signal_grid AS g
LEFT JOIN hits AS h
  ON h.platform = g.platform AND h.flag = g.flag
ORDER BY g.platform, rank_in_platform, g.flag;


-- =============================================================================
-- Q2. Precision and human false-positive rate by signal
-- For each signal on labeled data: precision (share of hits that are bots),
--     lift over the base bot rate, human fire rate (share of ALL humans it
--     fires on), and how often a human carrying it ends up yellow-or-red.
--     fp_risk_rank = 1 is the signal hurting real people most.
-- =============================================================================
-- @query q2_signal_precision_and_human_fpr
WITH base AS (
  SELECT
    COUNT(*)                     AS labeled,
    SUM(is_bot)                  AS bots,
    SUM(1 - is_bot)              AS humans,
    SUM(CASE WHEN outcome_caution_or_worse = 'FP' THEN 1 ELSE 0 END) AS false_positives
  FROM v_labeled
),
per_signal AS (
  SELECT
    s.flag,
    s.category,
    s.points,
    SUM(CASE WHEN h.is_bot = 1 THEN 1 ELSE 0 END)                       AS fires_on_bots,
    SUM(CASE WHEN h.is_bot = 0 THEN 1 ELSE 0 END)                       AS fires_on_humans,
    SUM(CASE WHEN h.is_bot = 0 AND h.outcome_caution_or_worse = 'FP'
             THEN 1 ELSE 0 END)                                         AS humans_flagged_with_it
  FROM signal_catalog AS s
  LEFT JOIN v_labeled_flag_hits AS h
    ON h.flag = s.flag
  GROUP BY s.flag, s.category, s.points
),
scored AS (
  SELECT
    p.*,
    p.fires_on_bots + p.fires_on_humans                                 AS fires,
    ROUND(p.fires_on_bots * 1.0
          / NULLIF(p.fires_on_bots + p.fires_on_humans, 0), 4)          AS precision_rate,
    ROUND((p.fires_on_bots * 1.0
           / NULLIF(p.fires_on_bots + p.fires_on_humans, 0))
          / NULLIF(b.bots * 1.0 / NULLIF(b.labeled, 0), 0), 3)          AS lift,
    ROUND(p.fires_on_humans * 1.0 / NULLIF(b.humans, 0), 4)             AS human_fire_rate,
    ROUND(p.humans_flagged_with_it * 1.0 / NULLIF(p.fires_on_humans, 0), 4)
                                                                        AS human_flagged_when_fired,
    ROUND(p.humans_flagged_with_it * 1.0 / NULLIF(b.false_positives, 0), 4)
                                                                        AS share_of_false_positives
  FROM per_signal AS p
  CROSS JOIN base AS b
)
SELECT
  flag,
  category,
  points,
  fires,
  fires_on_bots,
  fires_on_humans,
  precision_rate,
  lift,
  human_fire_rate,
  human_flagged_when_fired,
  share_of_false_positives,
  RANK() OVER (ORDER BY fires_on_humans DESC, humans_flagged_with_it DESC) AS fp_risk_rank
FROM scored
ORDER BY fp_risk_rank, fires DESC, flag;


-- =============================================================================
-- Q3. Score distribution buckets
-- How are trust scores distributed for bots vs humans? Share within label
--     plus a running (cumulative) share from the riskiest band upward, which
--     shows how much of each class sits below any given band.
-- =============================================================================
-- @query q3_score_distribution_buckets
WITH bands AS (
  SELECT
    label,
    score_band,
    score_band_floor,
    COUNT(*)                        AS comments,
    ROUND(AVG(trust_score * 1.0), 1) AS avg_trust
  FROM v_labeled
  GROUP BY label, score_band, score_band_floor
),
label_totals AS (
  SELECT label, SUM(comments) AS total
  FROM bands
  GROUP BY label
)
SELECT
  b.label,
  b.score_band,
  b.comments,
  b.avg_trust,
  ROUND(b.comments * 1.0 / t.total, 4)                         AS share_of_label,
  ROUND(SUM(b.comments) OVER (
          PARTITION BY b.label
          ORDER BY b.score_band_floor
          ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
        ) * 1.0 / t.total, 4)                                  AS cumulative_share_at_or_below,
  CASE
    WHEN b.score_band_floor < 40 THEN 'red: Likely automated'
    WHEN b.score_band_floor < 70 THEN 'yellow: Caution'
    ELSE 'green: Safe'
  END                                                          AS badge
FROM bands AS b
JOIN label_totals AS t ON t.label = b.label
ORDER BY b.label, b.score_band_floor;


-- =============================================================================
-- Q4. Top false-positive culprits
-- The lowest-scoring HUMANS per platform (ROW_NUMBER top 5) and, for each,
--     the single heaviest signal that pushed them down. These rows are where
--     real people get hurt first and what to fix next.
-- =============================================================================
-- @query q4_top_false_positive_culprits
WITH human_rank AS (
  SELECT
    c.record_id,
    c.platform,
    c.trust_score,
    c.suspicion_level,
    c.flag_count,
    c.flags_joined,
    ROW_NUMBER() OVER (
      PARTITION BY c.platform
      ORDER BY c.trust_score ASC, c.flag_count DESC, c.record_id
    ) AS rn
  FROM v_labeled AS c
  WHERE c.is_bot = 0
    AND c.trust_score < 100
),
heaviest_flag AS (
  SELECT
    f.record_id,
    f.flag,
    f.points,
    ROW_NUMBER() OVER (
      PARTITION BY f.record_id
      ORDER BY f.points DESC, f.flag
    ) AS rn
  FROM comment_flags AS f
)
SELECT
  h.platform,
  h.rn                               AS culprit_rank,
  h.record_id,
  h.trust_score,
  h.suspicion_level,
  COALESCE(top.flag, '(coordination only)') AS heaviest_signal,
  COALESCE(top.points, 0)            AS heaviest_points,
  h.flag_count,
  h.flags_joined
FROM human_rank AS h
LEFT JOIN heaviest_flag AS top
  ON top.record_id = h.record_id AND top.rn = 1
WHERE h.rn <= 5
ORDER BY h.platform, h.rn;


-- =============================================================================
-- Q5. Threshold sensitivity analysis
-- If the "flagged" cut-off were trust < T, what would precision, recall, F1
--     and human FPR be? The shipped badges are T = 40 (red) and T = 70
--     (yellow or red). LAG() shows the marginal humans each step adds;
--     RANK() finds the best F1 with the lowest human FPR as tie-breaker.
-- =============================================================================
-- @query q5_threshold_sensitivity
WITH thresholds(t) AS (
  VALUES (10), (20), (30), (35), (40), (45), (50), (60), (70), (80), (90)
),
confusion AS (
  SELECT
    th.t                                                              AS threshold,
    SUM(CASE WHEN c.is_bot = 1 AND c.trust_score <  th.t THEN 1 ELSE 0 END) AS tp,
    SUM(CASE WHEN c.is_bot = 0 AND c.trust_score <  th.t THEN 1 ELSE 0 END) AS fp,
    SUM(CASE WHEN c.is_bot = 1 AND c.trust_score >= th.t THEN 1 ELSE 0 END) AS fn,
    SUM(CASE WHEN c.is_bot = 0 AND c.trust_score >= th.t THEN 1 ELSE 0 END) AS tn
  FROM thresholds AS th
  CROSS JOIN v_labeled AS c
  GROUP BY th.t
),
metrics AS (
  SELECT
    threshold, tp, fp, fn, tn,
    ROUND(tp * 1.0 / NULLIF(tp + fp, 0), 4)            AS precision_rate,
    ROUND(tp * 1.0 / NULLIF(tp + fn, 0), 4)            AS recall,
    ROUND(2.0 * tp / NULLIF(2 * tp + fp + fn, 0), 4)   AS f1,
    ROUND(fp * 1.0 / NULLIF(fp + tn, 0), 4)            AS human_fpr
  FROM confusion
)
SELECT
  threshold,
  tp, fp, fn, tn,
  precision_rate,
  recall,
  f1,
  human_fpr,
  fp - LAG(fp, 1, 0) OVER (ORDER BY threshold)          AS humans_added_vs_prev,
  -- RANK (not ROW_NUMBER): thresholds with identical F1 and human FPR tie.
  RANK() OVER (ORDER BY COALESCE(f1, 0) DESC, COALESCE(human_fpr, 1) ASC)
                                                         AS f1_rank,
  CASE threshold
    WHEN 40 THEN 'shipped: red badge'
    WHEN 70 THEN 'shipped: yellow or red'
    ELSE ''
  END                                                    AS shipped
FROM metrics
ORDER BY threshold;
