# Analytics: SQL and BI over eval runs

Turns Spambot Guard eval runs (labeled datasets **and** unlabeled page
snapshots) into a small star schema for SQL, Power BI or Tableau. It answers
risk questions such as *which signal hurts real people most?* and *what would
moving the red-badge threshold cost?*

```bash
npm run analytics:export     # → analytics/out/*.csv + run_info.json (git-ignored)
```

Every record under `eval/datasets/**/*.jsonl` is scored through the same
`src/core` pipeline the extension runs, so these tables describe what users
would actually see. Unlabeled snapshots appear in the score distributions and
trigger rates but are excluded from accuracy KPIs.

> **Current data is the synthetic seed set** (`source = synthetic-seed`). Treat
> every number as a regression baseline until real labeled snapshots are added
> (see [eval/README.md](../eval/README.md)).

## Files

| File | Grain | Role |
|---|---|---|
| `comments_scored.csv` | 1 row per comment | **Fact.** Label, score, prediction and outcome |
| `comment_flags.csv` | 1 row per comment × flag | **Bridge.** Many-to-many from comments to signals |
| `signals.csv` | 1 row per scoring signal | **Dimension.** Every rule, including ones that never fired |
| `flag_performance.csv` | platform × signal | Pre-aggregated signal KPIs (`platform = ALL` plus each platform) |
| `threshold_curve.csv` | platform × threshold (0–100, step 5) | Pre-aggregated threshold sensitivity |
| `run_info.json` | 1 per export | Run id, timestamp, git commit, datasets, record counts |

**Relationships:**
`comments_scored.record_id` 1 → * `comment_flags.record_id`, and
`signals.flag` 1 → * `comment_flags.flag`.

`comments_scored`, `comment_flags` and `signals` never contain empty cells;
sentinels are listed below. That keeps DuckDB, which reads empty as NULL, and
SQLite, which reads empty as `''`, in agreement. Ratios in the two aggregate
files are left blank when undefined (division by zero).

## Data dictionary

### `comments_scored.csv`

| Column | Type | Description |
|---|---|---|
| `run_id` | text | Export run, e.g. `20261130T060106Z` |
| `record_id` | text | Unique comment id from the dataset |
| `page_id` | text | Page the comment was scored with (coordination is per page) |
| `dataset_file` | text | Source `.jsonl` file |
| `source` | text | Provenance: `synthetic-seed`, `snapshot`, … |
| `platform` | text | `youtube`, `reddit`, `twitter`, `tiktok`, `steam` |
| `label` | text | Ground truth: `bot`, `human`, or `unlabeled` |
| `is_labeled` | 0/1 | 1 if `label` is bot or human |
| `is_bot` | 0/1 | 1 if labeled bot (**0 for unlabeled**, so always filter on `is_labeled`) |
| `is_op` | 0/1 | Page subject (video owner / post author) |
| `username_pseudonym` | text | `sha256(platform + normalized username)`, first 12 hex chars; `none` if there's no username |
| `content_chars` | int | Comment length in characters |
| `content_tokens` | int | Word tokens after punctuation/case normalization |
| `has_timestamp` | 0/1 | A timestamp parsed (ISO or relative) |
| `timestamp_precision_s` | number | Precision of that timestamp in seconds (`60` = "minutes ago"); **`-1` = none** |
| `trust_score` | int 0–100 | Score the badge shows (100 = most trustworthy) |
| `suspicion_points` | int | `100 − trust_score` |
| `suspicion_level` | text | `low` (≥ 70), `medium` (40–69), `high` (< 40) |
| `score_band` / `score_band_floor` | text / int | `0-19`, `20-39`, `40-69`, `70-89`, `90-100` and their lower bounds (for sorting) |
| `pred_likely_automated` | 0/1 | Red badge (trust < 40) |
| `pred_caution_or_worse` | 0/1 | Yellow or red badge (trust < 70) |
| `outcome_likely_automated` | text | `TP` / `FP` / `FN` / `TN` at the red threshold; `UNLABELED` |
| `outcome_caution_or_worse` | text | Same at the yellow threshold |
| `flag_count` | int | Distinct signals on the comment |
| `heuristic_flag_count` / `coordination_flag_count` | int | Split of the above |
| `is_coordinated` | 0/1 | Coordination penalty applied to this account |
| `flags_joined` | text | `Flag A \| Flag B`, or **`none`** |

### `comment_flags.csv`

| Column | Type | Description |
|---|---|---|
| `run_id`, `record_id` | text | Keys to `comments_scored` |
| `flag` | text | Normalized signal name (key to `signals.flag`) |
| `flag_raw` | text | Flag exactly as shown in the tooltip, e.g. `Excessive links (4)` |
| `category` | text | `username`, `content`, `account-metadata`, `coordination`, `other` |
| `points` | int | Suspicion points (heuristics) or trust penalty (coordination) |
| `is_page_context` | 0/1 | 1 for `Page: …` context flags on the page subject (no score impact) |

### `signals.csv`

| Column | Type | Description |
|---|---|---|
| `flag` | text | Signal name, matching the README scoring tables |
| `category` | text | As above |
| `points` | int | Weight from `src/core` (`HEURISTIC_POINTS` / coordination penalties) |
| `confidence` | text | Coordination confidence (`low`/`medium`/`high`); `n/a` for heuristics |
| `trigger_rule` | text | Plain-language trigger condition |

### `flag_performance.csv`

`platform` (`ALL` or a platform) × `flag`, over **labeled** comments:
`labeled_comments`, `humans`, `bots`, `fires`, `fires_on_bots`, `fires_on_humans`,
`trigger_rate`, `precision`, `lift`, `human_fire_rate`, `bot_fire_rate`,
`share_of_false_positives`, `human_fp_rank`.

### `threshold_curve.csv`

`platform` × `threshold` (positive ⇔ `trust_score < threshold`): `tp`, `fp`,
`fn`, `tn`, `precision`, `recall`, `f1`, `human_fpr`, `flagged_share`,
`is_shipped_threshold` (1 at 40 and 70).

## KPI definitions

All accuracy KPIs use labeled comments only. "Positive" means flagged at the
stated threshold.

| KPI | Definition | Why it matters |
|---|---|---|
| **Human false-positive rate** | FP ÷ (FP + TN) | Share of real people wrongly badged. **The primary KPI**: these badges sit next to real names. |
| Precision | TP ÷ (TP + FP) | When a badge says "Likely automated", how often it's right |
| Recall | TP ÷ (TP + FN) | Share of bots caught |
| F1 | 2·TP ÷ (2·TP + FP + FN) | Balance of precision and recall |
| Flagged share | (TP + FP) ÷ labeled | How much of a thread gets badged |
| Signal trigger rate | comments with signal ÷ comments | Volume. A rate near 0 everywhere is a dead rule; near 1 is noise. |
| Signal precision | bot hits ÷ all hits | How much a single signal can be trusted |
| Lift | signal precision ÷ base bot rate | > 1 means the signal is informative |
| Human fire rate | human hits ÷ all humans | How many real people a signal costs points |
| Share of false positives | flagged humans carrying the signal ÷ all flagged humans | Who to blame for false positives |

## SQL (DuckDB or SQLite)

[`schema_and_queries.sql`](schema_and_queries.sql) holds analysis views plus
five questions, written in portable SQL (CTEs, `LEFT JOIN`, `CASE WHEN`,
`ROW_NUMBER()`, `RANK()`, `LAG()`, running `SUM() OVER`):

| Query | Question |
|---|---|
| `q1_platform_flag_trigger_rates` | How often does each signal fire per platform? Silent signals are kept via `LEFT JOIN`. |
| `q2_signal_precision_and_human_fpr` | Precision, lift, human fire rate and false-positive share per signal, ranked by harm to humans |
| `q3_score_distribution_buckets` | How are bots and humans spread across score bands, with cumulative share? |
| `q4_top_false_positive_culprits` | Lowest-scoring humans per platform (top 5) and the heaviest signal on each |
| `q5_threshold_sensitivity` | Precision / recall / F1 / human FPR at alternative red-badge thresholds |

Run from the repository root after exporting:

```bash
# DuckDB (also loads the raw JSONL datasets as eval_records)
duckdb analytics/out/spambot_guard.duckdb \
  -c ".read analytics/load_duckdb.sql" -c ".read analytics/schema_and_queries.sql"

# SQLite 3.32+ (typed tables, then .import)
sqlite3 -header -column analytics/out/spambot_guard.sqlite \
  ".read analytics/load_sqlite.sql" ".read analytics/schema_and_queries.sql"
```

Each query is marked `-- @query <name>`. `tests/analytics.test.ts` runs every
query on SQLite (Node 22.13+) and checks the results against the CSV exports
and the eval harness. Results have also been compared cell by cell on DuckDB
1.5 and SQLite 3.37.

## Power BI

1. **Get data → Text/CSV:** load `comments_scored`, `comment_flags`, `signals`
   (and optionally `flag_performance` and `threshold_curve`).
2. **Model view:** `comments_scored[record_id]` 1 → * `comment_flags[record_id]`;
   `signals[flag]` 1 → * `comment_flags[flag]`. Set cross-filter to *Both* on the
   bridge if you slice comments by signal.
3. Starter measures:
   ```DAX
   Labeled   = CALCULATE(COUNTROWS(comments_scored), comments_scored[is_labeled] = 1)
   FP @ red  = CALCULATE(COUNTROWS(comments_scored), comments_scored[outcome_likely_automated] = "FP")
   TN @ red  = CALCULATE(COUNTROWS(comments_scored), comments_scored[outcome_likely_automated] = "TN")
   Human FPR @ red = DIVIDE([FP @ red], [FP @ red] + [TN @ red])
   ```
4. Suggested visuals: a threshold line chart (`threshold_curve`, x = threshold,
   lines = precision, recall, human_fpr, filtered to `platform = "ALL"`), a
   signal matrix (`flag_performance`: flag × platform, values =
   `human_fire_rate`), and score-band histograms split by label.

## Tableau

Connect to `comments_scored.csv`, then add `comment_flags.csv` and
`signals.csv` as **relationships** (record_id, flag) rather than joins, so
comment counts aren't duplicated per flag. Example calculated field:

```
// Human FPR @ red
SUM(IF [outcome_likely_automated] = "FP" THEN 1 ELSE 0 END)
/ SUM(IF [outcome_likely_automated] = "FP" OR [outcome_likely_automated] = "TN" THEN 1 ELSE 0 END)
```

## Privacy

`analytics/out/` is git-ignored. Usernames are **pseudonymized, not
anonymized**: anyone can hash a candidate public username and match it.
Comment text isn't exported to CSV (only its length), but DuckDB's
`eval_records` view reads the raw datasets, text included. Share exports
built from real snapshots only after a deliberate review.
