# Spambot Guard — eval results

> ⚠️ **All labeled records are synthetic.** These numbers are a regression check for the
> scoring logic, not an accuracy claim. Add real labeled snapshots (see eval/README.md).

Generated 2026-12-06T07:57:36.978Z · 2 file(s) · 176 records (176 labeled: 50 bot / 126 human, 0 unlabeled) · ROC-AUC 0.965

95% confidence intervals are Wilson score intervals. "Rule of 3" is the 95% upper bound on the human
false-positive rate when no human was flagged (3 ÷ humans): the most a zero can honestly claim.

## Threshold: `likely-automated`

suspicionLevel = high (trust < 40, red "Likely automated" badge)

| | n | TP | FP | FN | TN | Precision (95% CI) | Recall (95% CI) | F1 | Human FPR (95% CI) | Rule of 3 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Overall** | 176 | 26 | 0 | 24 | 126 | 100.0% (87.1%–100.0%) | 52.0% (38.5%–65.2%) | 68.4% | **0.0%** (0.0%–3.0%) | 2.4% |
| reddit | 67 | 6 | 0 | 4 | 57 | 100.0% (61.0%–100.0%) | 60.0% (31.3%–83.2%) | 75.0% | **0.0%** (0.0%–6.3%) | 5.3% |
| steam | 12 | 3 | 0 | 3 | 6 | 100.0% (43.9%–100.0%) | 50.0% (18.8%–81.2%) | 66.7% | **0.0%** (0.0%–39.0%) | 50.0% |
| tiktok | 8 | 2 | 0 | 1 | 5 | 100.0% (34.2%–100.0%) | 66.7% (20.8%–93.9%) | 80.0% | **0.0%** (0.0%–43.4%) | 60.0% |
| twitter | 17 | 1 | 0 | 3 | 13 | 100.0% (20.7%–100.0%) | 25.0% (4.6%–69.9%) | 40.0% | **0.0%** (0.0%–22.8%) | 23.1% |
| youtube | 72 | 14 | 0 | 13 | 45 | 100.0% (78.5%–100.0%) | 51.9% (34.0%–69.3%) | 68.3% | **0.0%** (0.0%–7.9%) | 6.7% |
| source: synthetic-adversarial | 101 | 15 | 0 | 18 | 68 | 100.0% (79.6%–100.0%) | 45.5% (29.8%–62.0%) | 62.5% | **0.0%** (0.0%–5.3%) | 4.4% |
| source: synthetic-seed | 75 | 11 | 0 | 6 | 58 | 100.0% (74.1%–100.0%) | 64.7% (41.3%–82.7%) | 78.6% | **0.0%** (0.0%–6.2%) | 5.2% |

## Threshold: `caution-or-worse`

suspicionLevel ≠ low (trust < 70, yellow or red badge)

| | n | TP | FP | FN | TN | Precision (95% CI) | Recall (95% CI) | F1 | Human FPR (95% CI) | Rule of 3 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Overall** | 176 | 46 | 0 | 4 | 126 | 100.0% (92.3%–100.0%) | 92.0% (81.2%–96.8%) | 95.8% | **0.0%** (0.0%–3.0%) | 2.4% |
| reddit | 67 | 9 | 0 | 1 | 57 | 100.0% (70.1%–100.0%) | 90.0% (59.6%–98.2%) | 94.7% | **0.0%** (0.0%–6.3%) | 5.3% |
| steam | 12 | 6 | 0 | 0 | 6 | 100.0% (61.0%–100.0%) | 100.0% (61.0%–100.0%) | 100.0% | **0.0%** (0.0%–39.0%) | 50.0% |
| tiktok | 8 | 3 | 0 | 0 | 5 | 100.0% (43.9%–100.0%) | 100.0% (43.9%–100.0%) | 100.0% | **0.0%** (0.0%–43.4%) | 60.0% |
| twitter | 17 | 3 | 0 | 1 | 13 | 100.0% (43.9%–100.0%) | 75.0% (30.1%–95.4%) | 85.7% | **0.0%** (0.0%–22.8%) | 23.1% |
| youtube | 72 | 25 | 0 | 2 | 45 | 100.0% (86.7%–100.0%) | 92.6% (76.6%–97.9%) | 96.2% | **0.0%** (0.0%–7.9%) | 6.7% |
| source: synthetic-adversarial | 101 | 32 | 0 | 1 | 68 | 100.0% (89.3%–100.0%) | 97.0% (84.7%–99.5%) | 98.5% | **0.0%** (0.0%–5.3%) | 4.4% |
| source: synthetic-seed | 75 | 14 | 0 | 3 | 58 | 100.0% (78.5%–100.0%) | 82.4% (59.0%–93.8%) | 90.3% | **0.0%** (0.0%–6.2%) | 5.2% |

## Per-flag precision

Sorted by how many humans each flag fired on — the top rows are the false-positive sources.

| Flag | Fires | On bots | On humans | Precision | Fires on % of humans | Fires on % of bots |
|---|---:|---:|---:|---:|---:|---:|
| Excessive emojis | 12 | 0 | 12 | 0.0% | 9.5% | 0.0% |
| Repetitive characters | 9 | 1 | 8 | 11.1% | 6.3% | 2.0% |
| All caps content | 6 | 0 | 6 | 0.0% | 4.8% | 0.0% |
| Spam phrase | 12 | 10 | 2 | 83.3% | 1.6% | 20.0% |
| Very short comment | 2 | 0 | 2 | 0.0% | 1.6% | 0.0% |
| Repeated words | 2 | 1 | 1 | 50.0% | 0.8% | 2.0% |
| Contact handoff | 23 | 23 | 0 | 100.0% | 0.0% | 46.0% |
| Investment testimonial pattern | 10 | 10 | 0 | 100.0% | 0.0% | 20.0% |
| Obfuscated spam text | 8 | 8 | 0 | 100.0% | 0.0% | 16.0% |
| Link-in-bio lure | 7 | 7 | 0 | 100.0% | 0.0% | 14.0% |
| Username ends with digits | 6 | 6 | 0 | 100.0% | 0.0% | 12.0% |
| Near-identical comments detected | 5 | 5 | 0 | 100.0% | 0.0% | 10.0% |
| Reply swarm detected | 5 | 5 | 0 | 100.0% | 0.0% | 10.0% |
| Suspicious username clustering | 5 | 5 | 0 | 100.0% | 0.0% | 10.0% |
| Repeated-advisor testimonial ring | 4 | 4 | 0 | 100.0% | 0.0% | 8.0% |
| Adult profile lure | 3 | 3 | 0 | 100.0% | 0.0% | 6.0% |
| Lookalike domain | 3 | 3 | 0 | 100.0% | 0.0% | 6.0% |
| Vouching reply chain | 3 | 3 | 0 | 100.0% | 0.0% | 6.0% |
| Excessive links | 2 | 2 | 0 | 100.0% | 0.0% | 4.0% |
| Fake support account threat | 2 | 2 | 0 | 100.0% | 0.0% | 4.0% |
| Generic username pattern | 2 | 2 | 0 | 100.0% | 0.0% | 4.0% |
| Recovery scam | 2 | 2 | 0 | 100.0% | 0.0% | 4.0% |
| Wallet drainer or airdrop phishing | 2 | 2 | 0 | 100.0% | 0.0% | 4.0% |
| Fake giveaway handoff | 1 | 1 | 0 | 100.0% | 0.0% | 2.0% |
| Payout shill | 1 | 1 | 0 | 100.0% | 0.0% | 2.0% |
| Randomized username pattern | 1 | 1 | 0 | 100.0% | 0.0% | 2.0% |
