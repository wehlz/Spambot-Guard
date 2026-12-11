# Methodology

How Spambot Guard decides what to flag, how it is measured on real data,
and what the current numbers do and do not show. Written for data-science
and fraud-engineering reviewers. Every figure below was produced by the
engine in this repository (`src/core`). Section 2 is the v1.1.0 audit of the
dataset described in [Data and provenance](#data-and-provenance); section 5
compares v1.1.5 with v1.2.0 on the labeled, frozen splits.

## 1. Threat model: precision first

The badge sits next to a **real person's name** on a public page. The two
errors cost very different amounts:

| Error | What the user sees | Cost |
|---|---|---|
| False positive (a human flagged) | "Likely automated" next to someone arguing in good faith | Defames a person, teaches the user to distrust every badge, uninstall |
| False negative (a scam missed) | No badge, exactly as without the extension | The status quo: the platform's own filters and the reader's judgment |

A missed scam leaves the user where they started; a flagged human makes the
product actively harmful. So the system is tuned for **human false-positive
rate (FPR) first, recall second**, with a hard asymmetry between levels:

- **Red** ("Likely automated", trust < 40) requires a concrete scam mechanism
  (contact handoff, lookalike or disguised link, testimonial, wallet drainer…)
  or coordination across accounts. Target: **0 humans**.
- **Yellow** (trust 40–69) may come from weaker content cues. Target: well
  under 1% of human accounts.
- **Username and comment shape alone never flag anyone** (capped at trust
  70): digits, emoji and caps are how people type.
- Every scam rule needs **two specific cues** (e.g. a profit claim **and** a
  named advisor), never a keyword alone.

Marginal recall is not worth buying with human FPR: a rule that catches 5%
more scams but puts one real person in red per few thousand accounts is a net
loss for this product.

## 2. Real-world audit (December 2026)

### Data and provenance

5,045 real comments from 4,147 distinct accounts across 33 threads, collected
with the tools in [`eval/`](../eval/README.md), each recording exactly the
fields the browser extension reads:

| Source | Surface | Threads | Comments | Accounts |
|---|---|---:|---:|---:|
| YouTube (`yt-dlp`, top-sorted, replies included) | on-surface | 14 | 2,164 | 1,937 |
| Reddit ([Arctic Shift](https://arctic-shift.photon-reddit.com) archive) | on-surface | 15 | 2,045 | 1,374 |
| Steam store reviews | **off-surface** | 4 | 836 | 836 |
| **Total** | | **33** | **5,045** | **4,147** |

Threads were picked to include scam-magnet topics (crypto, day trading, "where
I'm investing in 2026", altcoin stacking) alongside ordinary ones (tech
layoffs, games), because a benchmark of only clean threads proves nothing
about precision under pressure.

The raw pages stay in `eval/datasets/private/` (git-ignored, excluded from
the AMO sources zip, guarded by `tests/private-data-guard.test.ts`). Handles
are stored as salted hashes plus shape traits; no username or comment text
from this set appears in this repository.

### Results

Each account is scored the way the extension shows it: its most suspicious
comment on the page, with page-level coordination applied.

| | Accounts | Rate | One-sided 95% upper bound (Clopper–Pearson) |
|---|---:|---:|---:|
| **Red** humans | **0** of ≈4,143 | **0%** | 0.072% |
| **Yellow** humans | **3** of ≈4,143 | 0.072% | 0.19% |
| Yellow humans, on-surface only | 3 of ≈3,307 | 0.091% | 0.23% |

Per comment, the three yellow humans account for 13 of ≈5,021 human comments
(0.26%, upper bound ≈0.41%), because one of them posted ten times in one
thread. In total 18 comments from 4 accounts were flagged, all yellow.

**Denominator caveat.** The flagged accounts and the scam thread were audited
by hand; the ≈4,143 "human" accounts are all other authors, presumed human
and not individually labeled. Unflagged scam accounts in that pool (there are
some; see below) would make the true human FPR slightly higher. The blind gold
protocol in [section 4](#4-labeling-protocol) is how this becomes a measured
number rather than an audited one.

### All 18 flagged comments

| Account | Comments | Trust | Signals | Verdict |
|---|---:|---:|---|---|
| A (Reddit, tech-layoffs thread) | 10 | 45 | username ends in digits + repetitive characters + **burst activity** | **Human** (false positive). Ten long replies in one thread, two similar enough to count as a self-template |
| B (Reddit, crypto thread) | 2 | 65 | username ends in digits + 4 links | **Human** (false positive). A joke reply with links |
| C (YouTube, investing video) | 1 | 65 | investment testimonial pattern | **Human** (false positive). Ordinary "take profits if you're up 40%" advice read as a profit claim plus a vouch |
| D (YouTube, day-trading video) | 5 | 65 | investment testimonial pattern | **Scam**. One same-author mentor-script monologue (below) |

All three human false positives are **yellow, never red**: each was produced
by weak cues stacking, which is exactly the case the yellow cap exists for.
Burst activity on long-winded human posters (account A) is the most
actionable source.

### The same-author mentor-script ring

On one day-trading video, four accounts independently ran the same scripted
monologue: a top-level rags-to-riches story, then a sequence of replies that
praises a named mentor and supplies a messaging-app handoff. The raw `yt-dlp`
cache shows that **every reply in each of the four threads has the same
`author_id` as its top-level comment**. These are solo self-reply scripts, not
separate accomplice accounts talking to one another.

- **Caught (yellow, trust 65):** one account's five-comment monologue combines
  a profit claim with a named mentor and a recommendation (investment
  testimonial).
- **Missed (trust 90, unflagged): three other accounts** running the same
  self-reply structure. They slipped through every page-level minimum:
  - each praises a **different** mentor name, with no honorific ("Mr", "Mrs"),
    so no shared advisor target forms a ring;
  - the shared handoff line has 4 words, under the 8-token near-duplicate
    floor and the 5-token swarm floor;
  - their one shared long line is used by only **2** accounts, under the
    3-account duplicate minimum;
  - "TELEGRAMS" (plural) does not match the messaging-app vocabulary.

A fifth account on a separate investing video uses the same solo pattern. Its
four scripted comments share one `author_id`: a dollar-denominated return
story, the handoff phrase "mostly on instagrams", and a bare full name. Two
unrelated authors also replied to that top-level comment, but they are not part
of the script. The scripted account is currently green at trust 75. Names and
handles are deliberately omitted here.

Lowering those minimums would catch this ring and also start flagging
humans who agree with each other. The planned fix is cross-signal, not
looser thresholds: v1.2.0 scores a top-level author's own reply sequence as
one combined monologue (story → praise → handoff). Its human-FPR results on
the labeled splits are in [section 5](#5-labeled-evaluation-v115-vs-v120).

## 3. Train / serving skew controls

The eval harness scores exactly what the browser shows, through the same
code path (`scoreComments` → `coordinatePage` in `src/core/page.ts`;
`tests/eval-parity.test.ts` keeps the two in lockstep).

- **Allowlisted DOM-only fields.** Fetchers fill only what the content script
  can read on the live page: handle, visible text, timestamp label, link text
  and destination, reply position, page author. They never record account
  age, follower counts, votes, flair, moderation state or "is submitter",
  so no offline feature leaks in that the extension could never see.
- **Timestamps as displayed.** Relative labels ("3 hours ago"), not API
  times, so coordination timing is never sharper offline than in the browser.
- **`captureLagSec` holdout gating.** Arctic Shift often archives a Reddit
  comment seconds after it is posted (median 28 s in this set), before
  moderators or Reddit's filters remove it, so archived spam can be spam no
  user ever saw. 1,319 of the 2,045 Reddit comments were captured under an
  hour after posting; such rows never enter the holdout.
- **Off-surface isolation.** Steam store reviews are a surface the extension
  never scores, and reviewers only have letters-only pseudonyms, so username
  signals cannot be tested on them. They are tagged `off-surface`: cheap
  human negatives for training, never holdout. They hold none of the 18 flags.
- **Thread-grouped, frozen holdout.** `eval:split` puts whole threads in one
  split (60/20/20), so a reply chain or campaign never straddles train and
  holdout. The holdout is frozen once written (SHA-256 in the manifest) and
  only accepts human-verified, on-surface, late-captured labels.

## 4. Labeling protocol

- **Blind gold set.** `npm run eval:label -- --gold` presents ~55
  random-stratum comments per site with no engine score, no flags and no LLM
  hint. These `human_gold` labels are the reference for everything else.
- **LLM pre-labels with audit.** Batches go out with comment text and thread
  context only (no score, no flags, no stratum). A pre-label is auto-accepted
  only at high confidence **and** in agreement with the engine; everything
  else, plus a fixed 10% spot-check, goes to a human audit queue.
- **Inter-annotator agreement.** `npm run eval:kappa` reports Cohen's κ of
  LLM labels against the blind gold set, a confusion matrix, accuracy by
  confidence, and the spot-check error rate. Auto-accepted rows are, by
  construction, cases the engine already gets right, so they add volume to
  training but never feed the holdout.
- **Sampling.** A `random` stratum (uniform, capped per thread) estimates the
  everyday FPR; an `active` stratum (borderline scores, flagged comments,
  scam-magnet threads, default handles, non-English) finds the errors.
  Only `random` is used for rate estimates.

Status: the first labeling pass of the private pool (YouTube and Reddit;
it has grown since the section 2 audit) is done. It produced 536 labels:
110 blind gold (104 human, 1 scam, 5 uncertain) and 426 human-reviewed labels
(417 human, 8 scam, 1 uncertain). No LLM auto-accepted (`llm_agreed`) label
is in any split. Uncertain labels are excluded from metrics, leaving 530.
Section 2 remains an audited estimate on the December audit set; section 5
is the labeled measurement.

## 5. Labeled evaluation: v1.1.5 vs v1.2.0

### Frozen eval identity (`canonical-v1`)

Labels are joined to raw comments through salted keys, so the eval can
rescore every labeled comment with whatever engine is under test. If those
keys were built with the live detection normalizers, a detection change (for
example, folding curly quotes) would silently change the keys, orphan the
labels and let the eval fall back to stale ingest-time scores.
[`eval/canonical-v1.ts`](../eval/canonical-v1.ts) freezes the identity
instead:

- **Text:** NFKC, strip zero-width characters, lowercase, fold disguised
  Latin look-alikes, collapse whitespace. No quote folding.
- **Author:** the frozen username canonicalizer applied twice, exactly as
  the original ingest did.
- **Keys:** a comment key is a salted hash of platform, author hash and
  canonical text; the record id adds the thread. A thread id comes from the
  smallest member snapshot key, and a merged export keeps the page aliases of
  every snapshot it absorbed, so newly merged pages can't orphan old labels.

The identity is versioned (`EVAL_CANONICALIZER_VERSION = 1`), not edited in
place: changing it would change every persisted key.
`tests/eval-identity.test.ts` checks that rescoring survives a
detection-normalizer change and a merged snapshot.

### Zero-fallback release gate

A release number must come from live rescoring of **every** labeled record
from its raw page with the engine under test. `npm run eval -- --dataset …`
fails ("Zero-fallback gate failed") if any record can't be rescored.
`--exploratory-fallback` lets such a record use its stored ingest-time score,
but that run is marked exploratory and never counts as a release number.
Records joined only through a comment key that appears on exactly one page
are counted separately. For every split and both engines below: **0
fallbacks and 0 comment-only matches**.

The v1.2.0 release checks, all met:

1. zero fallbacks for both engines on every split;
2. **0 red human accounts on the frozen holdout**, which is also the gate
   for turning on default folding of concrete red scams;
3. v1.2.0 no worse than v1.1.5 on red or yellow-or-red human accounts on any
   split.

### Frozen holdout

`npm run eval:split -- --min-labels 495` (no `--allow-small`) froze the
holdout on 2026-12-11 with seed 2026. The default floor of 1,000 labels was
lowered explicitly to fit this 530-label pool. The split is grouped by
thread, 60/20/20. Holdout rows must be human-verified, on-surface and
captured at least 3,600 s after posting; no eligible label was held back.

| Split | Threads | Comments | YouTube human / scam | Reddit human / scam | Blind gold / reviewed |
|---|---:|---:|---:|---:|---:|
| Train | 32 | 332 | 250 / 6 | 76 / 0 | 71 / 261 |
| Validation | 15 | 106 | 74 / 3 | 29 / 0 | 26 / 80 |
| **Holdout** | **11** | **92** | **74 / 0** | **18 / 0** | **8 / 84** |

Holdout file SHA-256:
`48c4a112810873752c9a6da09f9acad6bc5d78f15dcccc703323b2c002152f55`.
The data stays private; the hash lets later runs prove they used the same
frozen file.

Two caveats, stated up front:

- **The holdout has no scam labels.** It measures human false positives
  only. Recall can't be measured on it.
- **It is a regression guard, not a pristine out-of-sample estimate for
  v1.2.0.** No v1.2 rule was designed on holdout threads (the two videos
  used to design the self-reply rule are pinned to train), but holdout labels
  were part of the 530-label pool whose aggregate results were checked
  during v1.2 development, before the split was frozen. The next release is
  the first that will be measured against this holdout blind.

### Results

Both engines were scored through the same frozen eval harness: v1.1.5 is the
`src/` tree of tag `v1.1.5` (`28cd4c8`), and v1.2.0 is `f1f3ddb`, the
detection freeze. Accounts are accounts-in-thread, each taking its worst
comment, the way the extension badges them. An account with any scam-labeled
comment counts as scam. Intervals are exact two-sided 95% Clopper–Pearson
bounds; "one-sided" marks a one-sided 95% upper bound. They are computed
from the eval's counts (the runner itself prints Wilson intervals).

**Frozen holdout (official).** The two engines produce identical results:

| Holdout, both engines | Red | Yellow or red |
|---|---|---|
| Human accounts | **0/84**: 95% CI [0, 4.30%], one-sided ≤ 3.50% | 2/84 = 2.38% [0.29%, 8.34%] |
| … random stratum | 0/51: [0, 6.98%], one-sided ≤ 5.70% | 1/51 = 1.96% [0.05%, 10.4%] |
| … active stratum | 0/33: [0, 10.6%] | 1/33 = 3.03% [0.08%, 15.8%] |
| Human comments | **0/92**: [0, 3.93%], one-sided ≤ 3.20% | 5/92 = 5.43% [1.79%, 12.2%] |
| Blind-gold human comments (8) | 0/8 | 1/8 |

Zero red humans in 84 accounts rules out a red rate above 3.5%, not above
1%. The sub-1% bound needs the larger pool below.

**All 530 labels (477 accounts).** This pool includes the training split the
v1.2 rules were developed on, so it is in-sample for v1.2:

| All labels | v1.1.5 | v1.2.0 |
|---|---|---|
| Red human accounts | 0/470 [0, 0.78%], one-sided ≤ 0.64% | 0/470 (same) |
| Red human accounts, random stratum | **0/303** [0, 1.21%], **one-sided ≤ 0.984%** | **0/303** (same) |
| Red humans with any random-stratum label | **0/305** [0, 1.20%], **one-sided ≤ 0.977%** | **0/305** (same) |
| Red human accounts, active stratum | 0/167 [0, 2.18%] | 0/167 (same) |
| Yellow-or-red human accounts | 9/470 = 1.91% [0.88%, 3.60%] | 7/470 = 1.49% [0.60%, 3.04%] |
| … random stratum | 3/303 = 0.99% [0.20%, 2.87%] | 3/303 (same) |
| … active stratum | 6/167 = 3.59% [1.33%, 7.66%] | 4/167 = 2.40% [0.66%, 6.02%] |
| Scam accounts red | 0/7 [0, 41.0%] | 1/7 = 14.3% [0.36%, 57.9%] |
| Scam accounts yellow or red | 1/7 = 14.3% [0.36%, 57.9%] | 2/7 = 28.6% [3.67%, 71.0%] |
| Blind-gold humans (104): red / yellow or red | 0/104 (one-sided ≤ 2.84%) / 4/104 | 0/104 / 4/104 (same) |

The 0/303 and 0/305 figures differ only in how mixed accounts are filed: five
human accounts have labels in both strata. 303 counts each account in the
stratum of its first label; 305 counts every human account with any
random-stratum label. Either way, the one-sided 95% upper bound on the red
human rate is under 1.0%. The two-sided upper bounds are about 1.2%.

Per comment, v1.2.0 puts 4 of 521 human-labeled comments in red, against 0
for v1.1.5. All four belong to one account labeled scam: it has one
scam-labeled comment and four human-labeled ones. v1.2.0 catches the whole
account through its combined self-reply monologue (contact handoff plus
investment testimonial) and badges each of its comments. Outside the two
mixed accounts, **0 of 513 human comments are red** for both engines
([0, 0.72%], one-sided ≤ 0.58%). Yellow-or-red human comments go from 18/521
to 16/521; scam comments go from 0/9 to 1/9 red and from 1/9 to 2/9 yellow or
red.

By split: on validation, neither engine flags anything (0/89 human
accounts, 0/2 scam accounts). On training, red human accounts are 0/297 for
both, and yellow-or-red goes from 7/297 to 5/297. Scam accounts on training
go from 0/5 to 1/5 red and from 1/5 to 2/5 yellow or red.

**Recall is not established.** The labeled set holds only 7 scam accounts,
all in training or validation. v1.2.0 catches one more of them than v1.1.5,
but the intervals overlap almost completely (2/7, 95% CI 3.7–71.0%, vs 1/7,
0.36–57.9%), and the gain is in-sample. This is evidence of no regression,
not of a measured recall improvement.

### Stress test: 50,000 YouTube Shorts comments

`npm run eval:stress:shorts` scores a local corpus of 50,000 unlabeled
YouTube Shorts comments, one at a time.

| Engine | Red | Yellow |
|---|---:|---:|
| v1.1.5 | 16 (0.032%, [0.018%, 0.052%]), all from lookalike domain + excessive emojis | 0 |
| **v1.2.0** | **0** (one-sided ≤ 0.0060%) | **0** |

The corpus is unlabeled, so these are flag rates, not measured false-positive
rates, and the 16 v1.1.5 flags were not individually reviewed. **Scope:**
the test scores text only, one comment at a time. Extracted link anchors and
their destinations (disguised links, the finance destination rule) are not
exercised, and neither is anything that needs page context: self-reply
monologues, reply-chain handoffs, impersonation or multi-account
coordination.

## 6. Synthetic regression suite

`eval/datasets/seed-synthetic.jsonl` (176 hand-written cases: hard-negative
humans, obvious bots, and subtle bots the heuristics are expected to miss)
and `eval/datasets/adversarial-probe.jsonl` run in CI. They check that the
scoring logic behaves as designed; they are **not** an accuracy claim, and
the README labels them that way.

## 7. Roadmap: offline calibration

Today's weights are hand-set and documented in the README tables. The next
step replaces judgment with fitted weights while keeping the shipped model
an auditable table of integer points:

1. **Non-negative L2 logistic regression** on the human-verified train split,
   one feature per signal. Non-negativity keeps every signal suspicious-only
   (no signal can ever vouch for an account); L2 keeps correlated signals
   from trading weight wildly.
2. **Integer points.** Coefficients are scaled and rounded to points, so the
   extension keeps its transparent "+20, +40" table and the README tests keep
   working.
3. **Thresholds set on validation for human FPR**, not F1: red at the score
   where the validation human-FPR upper bound stays at 0, yellow where it stays
   under the target.
4. **Offline shrunk n-gram mining.** Mine phrases that separate scam from
   human comments (e.g. scripted handoff lines), shrink their weights toward
   zero by support (empirical Bayes), and promote only those that survive the
   FPR bar as new two-cue rules.
5. **Leave-one-platform-out cross-validation.** Fit on four sites, test on the
   fifth, so no weight depends on one platform's quirks.
6. **Ship gate.** A new model ships only if the frozen holdout shows no
   increase in red human FPR and a non-overlapping improvement in recall.

## 8. Reproducing

```bash
npm run eval                      # synthetic regression suite → eval/results/latest.md
npm run eval:fetch:youtube -- <id>   # real pages (see eval/README.md)
npm run eval:ingest               # score pages, build the private pool
npm run eval:sample && npm run eval:label -- --gold
npm run eval:split -- --min-labels 495     # freezes the holdout on first run
npm run eval -- --dataset private/splits/holdout.jsonl   # zero-fallback gate
npm run eval:stress:shorts        # local text-only stress corpus
```

With the private folder outside the repository, add `--dir <folder>` to
`eval:split` and `eval`, and pass `--dataset` an absolute path.

Real pages never leave your machine: `eval/datasets/private/` is git-ignored
and excluded from every package.
