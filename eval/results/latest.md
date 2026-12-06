# Spambot Guard — eval results

> ⚠️ **All labeled records are synthetic.** These numbers are a regression check for the
> scoring logic, not an accuracy claim. Add real labeled snapshots (see eval/README.md).

Generated 2026-12-06T04:50:39.589Z · 2 file(s) · 169 records (169 labeled: 48 bot / 121 human, 0 unlabeled) · ROC-AUC 0.964

95% confidence intervals are Wilson score intervals. "Rule of 3" is the 95% upper bound on the human
false-positive rate when no human was flagged (3 ÷ humans): the most a zero can honestly claim.

## Threshold: `likely-automated`

suspicionLevel = high (trust < 40, red "Likely automated" badge)

| | n | TP | FP | FN | TN | Precision (95% CI) | Recall (95% CI) | F1 | Human FPR (95% CI) | Rule of 3 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Overall** | 169 | 26 | 0 | 22 | 121 | 100.0% (87.1%–100.0%) | 54.2% (40.3%–67.4%) | 70.3% | **0.0%** (0.0%–3.1%) | 2.5% |
| reddit | 66 | 6 | 0 | 4 | 56 | 100.0% (61.0%–100.0%) | 60.0% (31.3%–83.2%) | 75.0% | **0.0%** (0.0%–6.4%) | 5.4% |
| steam | 11 | 3 | 0 | 2 | 6 | 100.0% (43.9%–100.0%) | 60.0% (23.1%–88.2%) | 75.0% | **0.0%** (0.0%–39.0%) | 50.0% |
| tiktok | 8 | 2 | 0 | 1 | 5 | 100.0% (34.2%–100.0%) | 66.7% (20.8%–93.9%) | 80.0% | **0.0%** (0.0%–43.4%) | 60.0% |
| twitter | 16 | 1 | 0 | 3 | 12 | 100.0% (20.7%–100.0%) | 25.0% (4.6%–69.9%) | 40.0% | **0.0%** (0.0%–24.2%) | 25.0% |
| youtube | 68 | 14 | 0 | 12 | 42 | 100.0% (78.5%–100.0%) | 53.8% (35.5%–71.2%) | 70.0% | **0.0%** (0.0%–8.4%) | 7.1% |
| source: synthetic-adversarial | 94 | 15 | 0 | 16 | 63 | 100.0% (79.6%–100.0%) | 48.4% (32.0%–65.2%) | 65.2% | **0.0%** (0.0%–5.7%) | 4.8% |
| source: synthetic-seed | 75 | 11 | 0 | 6 | 58 | 100.0% (74.1%–100.0%) | 64.7% (41.3%–82.7%) | 78.6% | **0.0%** (0.0%–6.2%) | 5.2% |

## Threshold: `caution-or-worse`

suspicionLevel ≠ low (trust < 70, yellow or red badge)

| | n | TP | FP | FN | TN | Precision (95% CI) | Recall (95% CI) | F1 | Human FPR (95% CI) | Rule of 3 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Overall** | 169 | 44 | 0 | 4 | 121 | 100.0% (92.0%–100.0%) | 91.7% (80.4%–96.7%) | 95.7% | **0.0%** (0.0%–3.1%) | 2.5% |
| reddit | 66 | 9 | 0 | 1 | 56 | 100.0% (70.1%–100.0%) | 90.0% (59.6%–98.2%) | 94.7% | **0.0%** (0.0%–6.4%) | 5.4% |
| steam | 11 | 5 | 0 | 0 | 6 | 100.0% (56.6%–100.0%) | 100.0% (56.6%–100.0%) | 100.0% | **0.0%** (0.0%–39.0%) | 50.0% |
| tiktok | 8 | 3 | 0 | 0 | 5 | 100.0% (43.9%–100.0%) | 100.0% (43.9%–100.0%) | 100.0% | **0.0%** (0.0%–43.4%) | 60.0% |
| twitter | 16 | 3 | 0 | 1 | 12 | 100.0% (43.9%–100.0%) | 75.0% (30.1%–95.4%) | 85.7% | **0.0%** (0.0%–24.2%) | 25.0% |
| youtube | 68 | 24 | 0 | 2 | 42 | 100.0% (86.2%–100.0%) | 92.3% (75.9%–97.9%) | 96.0% | **0.0%** (0.0%–8.4%) | 7.1% |
| source: synthetic-adversarial | 94 | 30 | 0 | 1 | 63 | 100.0% (88.6%–100.0%) | 96.8% (83.8%–99.4%) | 98.4% | **0.0%** (0.0%–5.7%) | 4.8% |
| source: synthetic-seed | 75 | 14 | 0 | 3 | 58 | 100.0% (78.5%–100.0%) | 82.4% (59.0%–93.8%) | 90.3% | **0.0%** (0.0%–6.2%) | 5.2% |

## Per-flag precision

Sorted by how many humans each flag fired on — the top rows are the false-positive sources.

| Flag | Fires | On bots | On humans | Precision | Fires on % of humans | Fires on % of bots |
|---|---:|---:|---:|---:|---:|---:|
| Excessive emojis | 8 | 0 | 8 | 0.0% | 6.6% | 0.0% |
| Repetitive characters | 6 | 1 | 5 | 16.7% | 4.1% | 2.1% |
| All caps content | 4 | 0 | 4 | 0.0% | 3.3% | 0.0% |
| Spam phrase | 12 | 10 | 2 | 83.3% | 1.7% | 20.8% |
| Username ends with digits | 10 | 8 | 2 | 80.0% | 1.7% | 16.7% |
| Repeated words | 2 | 1 | 1 | 50.0% | 0.8% | 2.1% |
| Very short comment | 1 | 0 | 1 | 0.0% | 0.8% | 0.0% |
| Contact handoff | 23 | 23 | 0 | 100.0% | 0.0% | 47.9% |
| Investment testimonial pattern | 9 | 9 | 0 | 100.0% | 0.0% | 18.8% |
| Obfuscated spam text | 8 | 8 | 0 | 100.0% | 0.0% | 16.7% |
| Link-in-bio lure | 7 | 7 | 0 | 100.0% | 0.0% | 14.6% |
| Near-identical comments detected | 5 | 5 | 0 | 100.0% | 0.0% | 10.4% |
| Reply swarm detected | 5 | 5 | 0 | 100.0% | 0.0% | 10.4% |
| Suspicious username clustering | 5 | 5 | 0 | 100.0% | 0.0% | 10.4% |
| Repeated-advisor testimonial ring | 4 | 4 | 0 | 100.0% | 0.0% | 8.3% |
| Adult profile lure | 3 | 3 | 0 | 100.0% | 0.0% | 6.3% |
| Lookalike domain | 3 | 3 | 0 | 100.0% | 0.0% | 6.3% |
| Vouching reply chain | 3 | 3 | 0 | 100.0% | 0.0% | 6.3% |
| Excessive links | 2 | 2 | 0 | 100.0% | 0.0% | 4.2% |
| Generic username pattern | 2 | 2 | 0 | 100.0% | 0.0% | 4.2% |
| Recovery scam | 2 | 2 | 0 | 100.0% | 0.0% | 4.2% |
| Wallet drainer or airdrop phishing | 2 | 2 | 0 | 100.0% | 0.0% | 4.2% |
| Fake giveaway handoff | 1 | 1 | 0 | 100.0% | 0.0% | 2.1% |
| Fake support account threat | 1 | 1 | 0 | 100.0% | 0.0% | 2.1% |
| Payout shill | 1 | 1 | 0 | 100.0% | 0.0% | 2.1% |
| Randomized username pattern | 1 | 1 | 0 | 100.0% | 0.0% | 2.1% |
