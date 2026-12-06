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

`adversarial-probe.jsonl` is also hand-written. It holds 20 evasive scams
(homoglyph domains, recovery, fake support, drainer, giveaway, payout shills,
adult lures) and 40 hard-negative humans (finance, crypto troubleshooting, real
giveaways, non-English, people describing being hacked). The rules that catch
these scams were written **after** seeing them, so it is a regression set, not
a held-out accuracy measure. `tests/adversarial.test.ts` gates it at
recall ≥ 85% and zero humans below green.

## Collecting real threads (this week's loop)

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
