# Spambot Guard — eval results

> ⚠️ **All labeled records are synthetic.** These numbers are a regression check for the
> scoring logic, not an accuracy claim. Add real labeled snapshots (see eval/README.md).

Generated 2026-12-06T03:12:16.499Z · 2 file(s) · 139 records (139 labeled: 37 bot / 102 human, 0 unlabeled) · ROC-AUC 0.953

## Threshold: `likely-automated`

suspicionLevel = high (trust < 40, red "Likely automated" badge)

| | n | TP | FP | FN | TN | Precision | Recall | F1 | Human FPR |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Overall** | 139 | 26 | 0 | 11 | 102 | 100.0% | 70.3% | 82.5% | **0.0%** |
| reddit | 61 | 6 | 0 | 3 | 52 | 100.0% | 66.7% | 80.0% | **0.0%** |
| steam | 10 | 4 | 0 | 1 | 5 | 100.0% | 80.0% | 88.9% | **0.0%** |
| tiktok | 6 | 2 | 0 | 1 | 3 | 100.0% | 66.7% | 80.0% | **0.0%** |
| twitter | 16 | 1 | 0 | 3 | 12 | 100.0% | 25.0% | 40.0% | **0.0%** |
| youtube | 46 | 13 | 0 | 3 | 30 | 100.0% | 81.3% | 89.7% | **0.0%** |
| source: synthetic-adversarial | 64 | 13 | 0 | 7 | 44 | 100.0% | 65.0% | 78.8% | **0.0%** |
| source: synthetic-seed | 75 | 13 | 0 | 4 | 58 | 100.0% | 76.5% | 86.7% | **0.0%** |

## Threshold: `caution-or-worse`

suspicionLevel ≠ low (trust < 70, yellow or red badge)

| | n | TP | FP | FN | TN | Precision | Recall | F1 | Human FPR |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Overall** | 139 | 33 | 0 | 4 | 102 | 100.0% | 89.2% | 94.3% | **0.0%** |
| reddit | 61 | 8 | 0 | 1 | 52 | 100.0% | 88.9% | 94.1% | **0.0%** |
| steam | 10 | 5 | 0 | 0 | 5 | 100.0% | 100.0% | 100.0% | **0.0%** |
| tiktok | 6 | 3 | 0 | 0 | 3 | 100.0% | 100.0% | 100.0% | **0.0%** |
| twitter | 16 | 3 | 0 | 1 | 12 | 100.0% | 75.0% | 85.7% | **0.0%** |
| youtube | 46 | 14 | 0 | 2 | 30 | 100.0% | 87.5% | 93.3% | **0.0%** |
| source: synthetic-adversarial | 64 | 19 | 0 | 1 | 44 | 100.0% | 95.0% | 97.4% | **0.0%** |
| source: synthetic-seed | 75 | 14 | 0 | 3 | 58 | 100.0% | 82.4% | 90.3% | **0.0%** |

## Per-flag precision

Sorted by how many humans each flag fired on — the top rows are the false-positive sources.

| Flag | Fires | On bots | On humans | Precision | Fires on % of humans | Fires on % of bots |
|---|---:|---:|---:|---:|---:|---:|
| Username ends with digits | 15 | 9 | 6 | 60.0% | 5.9% | 24.3% |
| Excessive emojis | 3 | 0 | 3 | 0.0% | 2.9% | 0.0% |
| Spam phrase | 11 | 9 | 2 | 81.8% | 2.0% | 24.3% |
| All caps content | 2 | 0 | 2 | 0.0% | 2.0% | 0.0% |
| Repeated words | 2 | 1 | 1 | 50.0% | 1.0% | 2.7% |
| Repetitive characters | 2 | 1 | 1 | 50.0% | 1.0% | 2.7% |
| Very short comment | 1 | 0 | 1 | 0.0% | 1.0% | 0.0% |
| Contact handoff | 13 | 13 | 0 | 100.0% | 0.0% | 35.1% |
| Obfuscated spam text | 8 | 8 | 0 | 100.0% | 0.0% | 21.6% |
| Investment testimonial pattern | 7 | 7 | 0 | 100.0% | 0.0% | 18.9% |
| Link-in-bio lure | 7 | 7 | 0 | 100.0% | 0.0% | 18.9% |
| Near-identical comments detected | 5 | 5 | 0 | 100.0% | 0.0% | 13.5% |
| Reply swarm detected | 5 | 5 | 0 | 100.0% | 0.0% | 13.5% |
| Suspicious username clustering | 5 | 5 | 0 | 100.0% | 0.0% | 13.5% |
| Adult profile lure | 3 | 3 | 0 | 100.0% | 0.0% | 8.1% |
| Lookalike domain | 3 | 3 | 0 | 100.0% | 0.0% | 8.1% |
| Vouching reply chain | 3 | 3 | 0 | 100.0% | 0.0% | 8.1% |
| Excessive links | 2 | 2 | 0 | 100.0% | 0.0% | 5.4% |
| Generic username pattern | 2 | 2 | 0 | 100.0% | 0.0% | 5.4% |
| Recovery scam | 2 | 2 | 0 | 100.0% | 0.0% | 5.4% |
| Wallet drainer or airdrop phishing | 2 | 2 | 0 | 100.0% | 0.0% | 5.4% |
| Fake giveaway handoff | 1 | 1 | 0 | 100.0% | 0.0% | 2.7% |
| Fake support account threat | 1 | 1 | 0 | 100.0% | 0.0% | 2.7% |
| Payout shill | 1 | 1 | 0 | 100.0% | 0.0% | 2.7% |
| Randomized username pattern | 1 | 1 | 0 | 100.0% | 0.0% | 2.7% |
