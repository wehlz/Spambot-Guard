# Eval harness

Measures how well the detection core separates bots from humans, using the
**same pipeline the extension runs** (`src/core`: per-comment heuristics →
per-user map → page coordination). Runs in plain Node with no DOM.

```bash
npm run eval                          # all datasets → eval/results/latest.{json,md}
npm run eval -- --data path/to/dir    # a specific folder
npm run eval -- --out /tmp/eval       # write results elsewhere
```

## Metrics

Reported at two thresholds, matching what users see:

| Threshold | Positive means |
|---|---|
| `likely-automated` | red badge (trust < 40) |
| `caution-or-worse` | yellow or red badge (trust < 70) |

For each threshold: precision, recall, F1 and **human false-positive rate**
(the share of real people wrongly flagged), overall and per platform. Per-flag
precision shows which signals fire on humans, so those rows are what to fix
first. ROC-AUC uses raw suspicion (100 − trust).

## Dataset format

`eval/datasets/**/*.jsonl` holds one record per line. Lines starting with `//`
are comments.

```json
{"id":"rd-q-0","platform":"reddit","pageId":"thread-1","username":"spokes","content":"What paint did you use?","timestamp":"2026-11-30T12:10:00Z","label":"human","source":"snapshot"}
```

| Field | |
|---|---|
| `id` | unique across all files |
| `pageId` | records sharing it (in one file) are scored as one page, which enables coordination signals |
| `isOp` | page subject (video owner / post author), exempt from burst detection |
| `label` | `"bot"`, `"human"`, or `null` (not labeled yet: skipped, but counted) |
| `source` | provenance, e.g. `synthetic-seed`, `snapshot` |
| `timestamp` | as shown on the page (ISO or "3 hours ago"); precision matters |

`seed-synthetic.jsonl` is **hand-written**. It's a regression check (hard-negative
humans, obvious bots, a few subtle bots the heuristics should miss), not an
accuracy claim. The Markdown output says so whenever it's the only labeled data.

`adversarial-probe.jsonl` is also hand-written. It holds 31 scams (homoglyph
domains, recovery, fake support, drainer, giveaway, payout shills, adult lures,
a repeated-advisor testimonial ring, and Instagram / Telegram-shorthand /
Spanish / Portuguese / Russian / Turkish / Indonesian / Hindi handoffs) and 63
humans, including hard negatives: finance, crypto troubleshooting, real
giveaways, people describing being hacked, platform-default handles typing in
caps and emoji, small creators plugging their channel, gamers sharing Discord,
and ordinary Russian, Greek, Spanish, Portuguese, Turkish, Indonesian and Hindi
comments. The rules that catch these scams were written **after** seeing them,
so it is a regression set, not a held-out accuracy measure.
`tests/adversarial.test.ts` gates it at recall ≥ 85% and zero humans below green.

Every metric comes with a **Wilson 95% confidence interval**, and when no human
was flagged the report also gives the rule-of-three upper bound (3 ÷ humans).
Read the upper bound, not the point estimate: 0 of 121 humans flagged supports
"at most about 3%", nothing tighter.

## Real 2026 benchmark: ingest → sample → label → split

The toolkit for a labeled set of 1,500–2,000 real comments across all five
sites. Everything it reads and writes stays in `eval/datasets/private/`
(git-ignored, excluded from the AMO sources zip; `tests/private-data-guard.test.ts`
fails if either changes or a non-synthetic record is ever committed).

| Step | Command | Writes (under `eval/datasets/private/`) |
|---|---|---|
| Export | popup → **Download page snapshot (JSON)**, saved into `raw/` | `raw/*.json` |
| Ingest | `npm run eval:ingest` | `pool.jsonl` (rebuilt each run), `.salt` (first run) |
| Sample | `npm run eval:sample` | `queue.jsonl` (topped up each run) |
| Label | `npm run eval:label` | `labeled-2026.jsonl` (append-only) |
| Split | `npm run eval:split` | `splits/{train,val,holdout}.jsonl`, `splits/manifest.json` |
| Evaluate | `npm run eval -- --dataset private/splits/holdout.jsonl` | `results/holdout/latest.{json,md}` |

- **Ingest** merges exports of the same page (same post text, or 3+ identical
  comments), deduplicates comments by (platform, thread, author, normalized
  text) and scores every page with the current engine. Handles become a
  salted hash (`.salt` is random and local: keep it, or every hash changes)
  plus shape traits: default handle, trailing digits, generic, random hex,
  script, length.
- **Sample** fills two tagged strata per site: `random` (default 200, uniform,
  at most 20 per thread) and `active` (default 150: borderline 40–79 scores
  nearest the cut-offs, flagged comments, scam-magnet threads, default
  handles, non-English, caps / emoji; at most 5 per thread). Only `random`
  estimates the everyday false-positive rate. Flags: `--random`, `--active`,
  `--seed`, `--max-per-thread`, `--active-per-thread`.
- **Label** keys: `h` human, `s` scam / bot, `u` uncertain, `b` undo,
  `v` peek at the engine (hidden by default, re-hidden on every comment),
  `q` save & quit. Each key is saved immediately; rerun to resume.
- **Split** puts whole threads in one split (60 / 20 / 20, stratified by
  site × label as far as threads allow). The holdout is **frozen** once
  written: later runs keep it and re-split train / val only, holding back new
  labels from holdout threads. It refuses to create a holdout from fewer than
  1,000 human / bot labels (`--allow-small` for a throwaway split, `--force`
  to rebuild everything).
- **Evaluate** rescores the split's pages from `raw/` with the current engine
  (real usernames in memory only), reports per-site precision, recall and
  human FPR with Wilson 95% intervals, and separates `real-random` from
  `real-active`. Keep `raw/`: without it, a record falls back to its
  ingest-time score and the run says how many did.

## Faster labeling: API fetchers, LLM pre-labels, gold and audit

Everything below also stays in `eval/datasets/private/`.

| Step | Command | Notes |
|---|---|---|
| Fetch YouTube | `npm run eval:fetch:youtube -- <id or URL> …` | Needs `YOUTUBE_API_KEY` in the environment or in `.env` at the repo root (git-ignored). Videos come from the arguments or from `youtube-urls.txt`. |
| Fetch Steam | `npm run eval:fetch:steam -- <AppID> …` | Public user reviews, no key needed. AppIDs come from the arguments or from `steam-apps.txt`. |
| Gold (blind) | `npm run eval:label -- --gold` | About 55 `random`-stratum comments per site, labeled with no engine output and no LLM label (`v` is disabled). Saved as `human_gold`. |
| Pre-label out | `npm run eval:prelabel:export` | Writes `prelabel-batches/batch-NNNN.prompt.md` (rubric plus items) and `.input.jsonl`. |
| Pre-label in | `npm run eval:prelabel:import` | Reads each `batch-NNNN.output.jsonl` and routes it (see below). |
| Audit | `npm run eval:label -- --audit` | Walks the audit queue. `v` shows the LLM's label and reason and the engine's flags. Saved as `human_audit`. |
| Agreement | `npm run eval:kappa` | Cohen's kappa and a confusion matrix of LLM labels against `human_gold`, accuracy by confidence, and the spot-check error rate. |

- **Fetchers** write ordinary page snapshots into `raw/youtube/` and
  `raw/steam/`, which `eval:ingest` reads as-is. YouTube uses the channel as
  the page author and the video title as the subject, and keeps reply
  threading. `--full-replies` also fetches replies beyond the 5 that
  `commentThreads` includes inline. Quota errors stop the run, and videos
  already written are kept. Timestamps default to `relative` ("3 hours
  ago"), which is what the page shows, so coordination timing isn't sharper
  than in the browser. `--timestamps iso` keeps exact API times.
  Steam reviews only carry a SteamID, so reviewers get a letters-only
  pseudonym. Username-shape signals are therefore **not** tested on Steam
  reviews. Steam discussion and profile threads still come from browser
  snapshots.
- **Export** reserves the gold set first, then never sends an unlabeled gold
  comment, an already labeled comment, or an already exported one. Batches
  contain the comment, its thread context and handle traits only: no score,
  flags, stratum or engine hints. Once gold comments are labeled, the next
  export includes them, indistinguishable from the rest, so kappa can be
  computed. The prompts contain real comment text (no handles), so only use
  an LLM you are allowed to send it to.
- **Import** rejects any reply file containing a malformed line, so a
  misaligned batch is never half-imported. Routing:
  `confidence: "high"` **and** agreement with the engine (`scam_bot` ⇔
  yellow or red) → appended to `labeled-2026.jsonl` as `llm_agreed`.
  A disagreement, `uncertain`, or lower confidence → `audit-queue.jsonl`.
  `--spot-check` (default 0.1) sends a fixed share of would-be auto rows to
  audit anyway, which measures how often the auto-accept rule is wrong.
  Note that `llm_agreed` rows are, by construction, cases the engine already
  gets right. They add volume, not new information about engine mistakes.
- **Split** keeps the holdout human-verified only (`human`, `human_gold`,
  `human_audit`). Threads are placed by their human labels. `llm_agreed`
  rows follow their thread into train or val, are left out when their
  thread is in the holdout, and never count toward the 1,000-label minimum
  for a new holdout. A human label always beats an `llm_agreed` one.

## One snapshot at a time (older loop)

1. Load the unpacked extension and open a YouTube video or Reddit thread.
   Scroll until the comments you want are loaded.
2. In the popup, click **Download page snapshot (JSON)**. The file contains only
   the extracted comments (username, text, timestamp, the score shown), the
   platform and the **hostname**. No full URL, profile links or ids.
3. Import it as an unlabeled dataset:
   ```bash
   npm run eval:import -- ~/Downloads/spambot-guard-youtube-*.json
   ```
   This writes `eval/datasets/private/<name>.jsonl`.
4. Set each record's `"label"` to `"bot"` or `"human"`. The `hint` field shows
   what the extension displayed, but don't let it bias your label.
5. `npm run eval`.

`eval/datasets/private/` is **git-ignored**. Snapshots hold real usernames and
comment text, and your own name will appear if you commented on the page.
Decide deliberately before publishing any of it (for example, after
pseudonymizing usernames).
