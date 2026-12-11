# Changelog

All notable changes to Spambot Guard. Releases up to v1.1.5 are described on
the [GitHub releases page](https://github.com/wehlz/Spambot-Guard/releases).

## v1.2.0 (unreleased)

Detection is frozen at `f1f3ddb` on the `v1.2` branch. The manifest version
stays `1.1.5` on this branch until the release is cut.

### Protection on the page

- **Likely scams are hidden by default.** `collapseScams` is now on: a red
  account with a concrete scam mechanism (lookalike domain, disguised link,
  off-platform contact handoff, wallet drainer or fake-support threat) is
  folded behind **Likely scam hidden** with **Show anyway** and **Not a
  scam**. Other flagged comments stay visible with their badge.
- **Click-Guard.** Clicking a link that leaves the site from inside a red or
  scam-pattern comment first shows an inline **Check this link** bar naming
  the real destination, with redirectors unwrapped (and the lookalike or
  text-vs-destination mismatch when that is the evidence), with **Open
  anyway** and **Cancel**. Middle-click and Ctrl / Cmd / Shift-click are
  guarded too, and **Open anyway** keeps the new-tab intent. Those links get
  a faint amber outline; author names, timestamps and in-site mentions are
  left alone.
- **Copy notices.** Copying a handle or link from such a comment shows
  "Copied from a flagged comment — verify handles and links first." for 3.5
  seconds. Copying is never blocked or modified.
- **Evidence UI.** The details panel lists **Matched evidence** (every flag
  that fired); folded comments and the Click-Guard bar show a one-line
  evidence summary. Cross-account vouching, repeated-advisor and finance
  destination flags get their proper reason chip instead of "Bot-like
  account".
- **Local allow / hide controls.** **Not a scam (trust account)** and **Hide
  this account** in the details panel, and **Not a scam** on folded comments.
  Choices are stored in `storage.local` only, change what you see but never
  the scoring, and can be cleared in the popup under **Advanced → Local
  account choices**. Hiding an account also folds comments you had revealed
  with **Show anyway**, labelled **Hidden by you**; a trusted account's
  details say so instead of claiming nothing was found.
- **Monthly counters.** The popup shows this month's local totals (comments
  checked, scams flagged, comments hidden) with **Reset**. Each comment is
  counted once per page view, and updates from several tabs are serialized
  in the background worker so none are lost. No usernames or page details
  are stored with them.

### Detection

- **Self-reply monologue joining.** A top-level comment plus its author's own
  follow-up replies are also scored as one combined message, so a pitch
  split into story, mentor praise and handoff is judged as a whole. Replies
  addressed to another participant are not joined.
- **3-cue reply-chain handoffs.** The vouching-chain check now requires three
  distinct accounts in one reply chain to cover a profit claim, a mentor or
  expert vouch, and an off-platform app plus a concrete handle, phone number
  or messaging link. Only the accounts that play a role are flagged.
- **Hard-capped finance destination rule.** A finance pitch pointing to two
  or more off-platform destinations, or to one alongside account or support
  language, is flagged, but the flag only floors trust at 40 (yellow). It
  never produces red and never changes which comment represents an account.
  Warnings, negations, platform links and reference sites don't count.

### Evaluation

- Frozen eval identity `canonical-v1` for label joins, independent of the
  live detection normalizers.
- Zero-fallback release gate: an eval run fails if any labeled record can't
  be rescored from its raw page (`--exploratory-fallback` for non-gating
  runs only).
- Frozen holdout: 92 comments, 84 accounts, 11 threads, SHA-256
  `48c4a112810873752c9a6da09f9acad6bc5d78f15dcccc703323b2c002152f55`.
  Red human accounts: 0/84 for v1.1.5 and v1.2.0. Across all 530 labels,
  random-stratum red humans are 0/303 for both, a one-sided 95%
  Clopper–Pearson upper bound of 0.984%. Recall is not established (7 scam
  accounts). Full tables: [docs/METHODOLOGY.md](docs/METHODOLOGY.md#5-labeled-evaluation-v115-vs-v120).
- 50,000-comment YouTube Shorts stress test (text only, single comments):
  0 red and 0 yellow, down from 16 red for v1.1.5.

### Permissions

- **Zero new permissions.** Still `storage` plus host access to the same
  seven domains as v1.1.5.
