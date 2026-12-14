<p align="center"><img src="assets/spambot-guard-logo.png" alt="Spambot Guard logo: a blue shield with a three-eyed robot head" width="112"></p>

<h1 align="center">Spambot Guard</h1>

<p align="center">
<a href="https://chromewebstore.google.com/detail/spambot-guard/jfnnooglobhfkaoglmagoklebmlmhhbi"><img src="https://img.shields.io/chrome-web-store/v/jfnnooglobhfkaoglmagoklebmlmhhbi?label=Chrome%20Web%20Store&logo=googlechrome" alt="Chrome Web Store"></a>
<a href="https://addons.mozilla.org/firefox/addon/spambot-guard/"><img src="https://img.shields.io/amo/v/spambot-guard?label=Firefox%20Add-ons&logo=firefoxbrowser" alt="Firefox Add-ons"></a>
<a href="https://github.com/wehlz/Spambot-Guard/actions/workflows/ci.yml"><img src="https://github.com/wehlz/Spambot-Guard/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-22c55e.svg" alt="License: MIT"></a>
</p>

**Spambot Guard flags scam comments on YouTube, Reddit, X, TikTok and
Steam.** It looks for crypto "mentor" testimonials, Telegram and WhatsApp
handoffs, fake support accounts, creator impersonators and copy-paste reply
rings. In the default mode it collapses red, high-confidence scams behind
**Show anyway**, and Click-Guard asks for confirmation before a link in a
red or scam-pattern comment takes you off the site. Other flagged comments
stay visible with a yellow or red badge, and nothing is removed from the
page.

- **It explains every badge.** Click one to see exactly which checks fired.
- **It slows you down at the risky moment.** A link in a scam comment asks
  before it opens, and copying a handle or link out of one shows a reminder.
- **It keeps your data in the browser.** Comment text and browsing data
  never leave it, and there is no account or tracking. The background worker
  makes one network request: an optional selector-config update from
  `raw.githubusercontent.com` ([details](#privacy--security)). It asks only
  for local storage and access to these five sites.
- **It's measured on real people.** 0 of 84 real commenters in the frozen
  holdout were marked red (95% upper bound 3.5%). Across all 303 randomly
  sampled real commenters it is also 0, an upper bound under 1%, but that
  pool includes the data v1.2 was developed on
  ([details](#labeled-results-v120)).

**Install:** **[Chrome Web Store](https://chromewebstore.google.com/detail/spambot-guard/jfnnooglobhfkaoglmagoklebmlmhhbi)**
(Chrome, Edge, Brave) or **[Firefox Add-ons](https://addons.mozilla.org/firefox/addon/spambot-guard/)**.
v1.2.0 is live on Firefox Add-ons; the Chrome Web Store update is in review,
so Chrome, Edge and Brave stay on v1.1.5 until it's approved and then update
automatically.
Seeing a badge on a real person?
[Report it](https://github.com/wehlz/Spambot-Guard/issues/new/choose).

<!-- Store badge: add to the badge row at the top once this listing is live.
[![Edge Add-ons](https://img.shields.io/badge/Edge%20Add--ons-available-0078d7)](https://microsoftedge.microsoft.com/addons/detail/EXTENSION_ID)
-->

<p align="center"><img src="docs/media/demo.gif" alt="Demo on a sample YouTube-style thread: Spambot Guard flags an impersonator's giveaway reply and a crypto-scam testimonial, shows why on click, then folds them behind Show anyway" width="720"><br>
<sub>Demo on a sample thread made for these screenshots. The channel and accounts are made up.</sub></p>

<p align="center"><img src="docs/media/live-capture.png" alt="Spambot Guard running on the real YouTube page for Me at the zoo, logged out, with Badges set to All: grey check marks on each commenter and the details for the pinned San Diego Zoo comment open, listing the checks that ran and found nothing" width="720"><br>
<sub>Unedited capture on a live YouTube page, with <b>Badges</b> set to <b>All</b>. A normal thread like this gets no badges in the default mode.</sub></p>

<p align="center"><img src="docs/media/before-after.png" alt="The sample thread without and with Spambot Guard, with Badges set to All" width="720"><br>
<sub>The same sample thread with and without the extension. <b>Badges</b> is set to <b>All</b> here, so real people get a grey ✓; in the default <b>Flagged</b> mode only the two scams get a badge.</sub></p>

> [!NOTE]
> **Silence is normal.** In the default mode most pages show nothing at all.
> A badge appears only when an account trips a scam, impersonation or
> coordination check: on a real 5,045-comment run across 33 threads that
> was 18 comments from 4 accounts. Expect badges under crypto, trading and
> giveaway content and in Steam trading threads, not on every video. To see
> that it is working, open the toolbar popup: **Accounts checked** counts
> every commenter it read on the page, and **Flagged** stays at 0 on a clean
> thread.

**Contents:**
[What's new in v1.2.0](#whats-new-in-v120) ·
[What it detects](#what-it-detects) ·
[How to use it](#how-to-use-it) ·
[Privacy & security](#privacy--security) ·
[Evaluation](#evaluation--benchmark-discipline) ·
[How it works](#how-it-works) ·
[Build from source](#build-from-source--reproducibility) ·
[Fix a selector](#fix-a-broken-selector-in-5-minutes) ·
[Development](#development)

## What's new in v1.2.0

Release notes for every version are in [CHANGELOG.md](CHANGELOG.md).

**Protection on the page**

- **Likely scams are collapsed by default on new installs.** A red account
  with a concrete scam mechanism (lookalike domain, disguised link,
  off-platform contact handoff, wallet drainer or fake-support threat) is
  folded behind **Likely scam hidden**, with **Show anyway** and **Not a
  scam** buttons. Nothing is removed from the page, other flagged comments
  stay visible with their badge, and **Collapse likely scams** in the popup
  turns folding on or off. Updating from v1.1.x keeps your saved setting,
  which is off unless you turned it on, so most existing users turn it on in
  the popup.
- **Click-Guard.** Clicking a link that leaves the site from inside a red or
  scam-pattern comment (middle-click and Ctrl / Cmd-click included) opens an
  inline **Check this link** bar first. It names the real destination,
  redirectors unwrapped, and the lookalike or text-vs-destination mismatch
  when that is the evidence, with **Open anyway** and **Cancel**. Shorteners
  such as `t.co` and `bit.ly` can't be resolved offline, so for those the bar
  names the shortener. Those links get a faint amber outline. The
  commenter's name, timestamps and in-site mentions behave as usual.
- **Copy notices.** Copying a handle or link out of such a comment shows
  "Copied from a flagged comment — verify handles and links first." for a
  few seconds. Copying is never blocked or changed.
- **Evidence UI.** The details panel lists the **Matched evidence** (every
  flag that fired), and folded comments and the Click-Guard bar carry a
  one-line evidence summary.
- **Local allow / hide controls.** **Not a scam (trust account)** and **Hide
  this account** in the details panel, plus **Not a scam** on a folded
  comment. The choice is kept only in this browser, changes only what you
  see (never the scoring), and can be cleared under **Advanced → Local
  account choices**.
- **Monthly counters.** The popup shows this month's local totals (comments
  checked, scams flagged, comments hidden) with a **Reset** button. They hold
  no usernames or page details and never leave the device.

**Detection**

- **Self-reply monologues.** A top-level comment and its author's own
  follow-up replies are also scored together, so a scam pitch split across
  a story, a mentor recommendation and a handoff is judged as one message.
  Replies addressed to another person in the thread are not joined.
- **3-cue reply-chain handoffs.** A coordinated reply chain is flagged only
  when three different accounts split the roles: one makes a profit claim,
  another vouches for a mentor or expert, and a third gives an off-platform
  app plus a concrete handle, phone number or messaging link. Only the
  accounts that play a role are flagged.
- **Hard-capped finance destination rule.** A finance pitch pointing to two
  or more off-platform destinations, or to one alongside account or support
  language, is flagged, but this flag can at most make an account yellow. It
  never makes anything red and never decides which comment represents an
  account. Warnings, negations, platform links and reference sites
  (government, education, major news) don't count.

**Zero new permissions.** v1.2.0 requests exactly what v1.1.5 did:
`storage` plus host access to the same seven domains, enforced by
`tests/manifest-permissions.test.ts`. Results on labeled real comments are in
[Labeled results](#labeled-results-v120).

## What it detects

### Supported platforms

| Platform | Where it runs |
|---|---|
| **YouTube** | Comments and replies under videos (`youtube.com`) |
| **Reddit** | Post comment threads on new Reddit and old Reddit (`reddit.com`) |
| **X** | Replies on post pages, plus author headers on timelines (`x.com`, `twitter.com`). Logged-out X hides most replies, so sign in to see them checked |
| **TikTok** | Comments under videos (`tiktok.com`) |
| **Steam** | Steam Community comment threads such as Workshop items and profiles (`steamcommunity.com`, `steampowered.com`) |

It runs on these sites only. Everywhere else the extension does nothing and
can't read the page.

### What it catches

| Kind of scam | What it looks like |
|---|---|
| Crypto and investment | "Mrs X helped me turn $3k into $41k" testimonials, payout shills, recovery scams, wallet-drainer links |
| Off-platform handoffs | Telegram, WhatsApp or Signal handles and links, "message her on WhatsApp", `+CC` phone numbers, including fancy-font, lookalike-letter and `c.h.e.c.k`-spaced versions written to dodge filters |
| Suspicious links | Typo-squatted and mixed-script domains (`steamcomrnunity.com`, `stеamcommunity.com`), spoofed news sites, link text that names one site while the link opens another |
| Creator impersonators | Lookalike or name-stuffed handles like `@MrBeast.Giveaway` replying under a MrBeast video, fake "support" accounts threatening your account |
| Coordinated rings | The same comment pasted from 3+ accounts, reply swarms, strict profit → vouch → contact handoff chains, repeated-advisor rings |

Each account is judged on what it posted and the rings it actually took part
in, so nobody gets marked because of someone else's comment. Hover a badge to
see which checks fired. Every rule is [listed below](#how-scoring-works).

### What it leaves alone

It's deliberately narrow. Anything real people do all the time is capped so it
can't flag anyone by itself: digits in a handle, emoji, all caps, one-word
replies and heated arguments never produce a badge on their own.

It also doesn't try to catch generic AI-written filler ("Great point! This
really highlights…"), since plenty of people write like that. The same goes for
reply bots that post on-topic non-scam replies, Reddit karma farms and repost
bots, and ordinary self-promotion and ads. It doesn't fact-check anything.
State-affiliated outlets and satire sites can get an optional grey **ℹ State
media** or **ℹ Satire** label for context, which has no effect on the score
([details](#source-context-neutral-labels)).

It only sees what's on the page, with no account history, so a convincing scam
from a single account with no shared script or link can get through.

## How to use it

### Install

**Chrome, Edge, Brave:** install from the
**[Chrome Web Store](https://chromewebstore.google.com/detail/spambot-guard/jfnnooglobhfkaoglmagoklebmlmhhbi)**.
It updates itself. v1.2.0 is in Chrome Web Store review; until it's
approved the store serves v1.1.5. To try v1.2.0 in Chrome now, load the
`spambot-guard-1.2.0-chrome.zip` from the
[v1.2.0 release](https://github.com/wehlz/Spambot-Guard/releases/tag/v1.2.0)
unpacked (see below).

**Firefox (142 or newer, desktop):** install from
**[Firefox Add-ons](https://addons.mozilla.org/firefox/addon/spambot-guard/)**.
It updates itself.

**After installing, reload any tab that was already open** on a supported
site. The browser only adds the extension to pages loaded after installation.

<details>
<summary>Manual installation from a GitHub release zip</summary>

Download `spambot-guard-<version>-chrome.zip` (Chrome, Edge, Brave) or
`spambot-guard-<version>-firefox.zip` (Firefox) from the
[latest release](https://github.com/wehlz/Spambot-Guard/releases/latest) and
unzip it, then:

1. **Chrome / Edge / Brave:** open `chrome://extensions` (Edge:
   `edge://extensions`, Brave: `brave://extensions`), turn on
   **Developer mode**, click **Load unpacked** and pick the unzipped folder.
2. **Firefox:** open `about:debugging#/runtime/this-firefox`, click
   **Load Temporary Add-on** and pick `manifest.json` from the unzipped
   folder. Temporary add-ons are removed when Firefox restarts.
3. Reload any supported-site tab that was already open.

</details>

**From source:** see [Build from source](#build-from-source--reproducibility).

### Screenshots

The YouTube shot uses the sample thread from the demo above. The X, Steam and
Reddit shots are live pages, with other people's names and faces blurred.

<table>
  <tr>
    <td align="center" width="50%"><a href="assets/store/screenshots/01-scam-detection.png"><img src="assets/store/screenshots/01-scam-detection.png" alt="Sample YouTube thread: an impersonator's scam reply flagged with a red badge and the evidence popover open, human comments unbadged"></a><br><sub>YouTube (sample thread): a scam reply and why it was flagged</sub></td>
    <td align="center" width="50%"><a href="assets/store/screenshots/02-x-replies.png"><img src="assets/store/screenshots/02-x-replies.png" alt="Live X post: a grey 80 badge on an account whose handle ends in digits, with the popover reading Minor signals only, not enough to flag this account"></a><br><sub>X: digits in a handle stay grey, never flagged</sub></td>
  </tr>
  <tr>
    <td align="center" width="50%"><a href="assets/store/screenshots/03-steam-community.png"><img src="assets/store/screenshots/03-steam-community.png" alt="Live Steam Workshop comments with a grey check on each commenter and the popover listing the checks that ran, including Checked across 8 authors"></a><br><sub>Steam Community: every check explained</sub></td>
    <td align="center" width="50%"><a href="assets/store/screenshots/04-reddit.png"><img src="assets/store/screenshots/04-reddit.png" alt="Live Reddit thread with a grey check popover reading Checked across 25 authors, no coordination by this account, and a grey 80 badge further down"></a><br><sub>Reddit: checks across the whole thread</sub></td>
  </tr>
</table>

### Understanding badges

Badges appear at the end of each comment's author and timestamp line, never
in front of a name. By default only flagged accounts get one.

| What you see | Meaning |
|---|---|
| **✓** in a grey outline | No scam or bot signals detected. Shown only when **Badges** is set to **All** |
| **Grey number** (70–100) | Minor signals only, for example digits in a handle. Not flagged |
| **Yellow number** (40–69) | **Caution:** worth a second look. Weak cues stacked up, or one scam cue |
| **Red number** (0–39) | **Likely automated:** a concrete scam mechanism or coordination across accounts |

The number is a trust score: 100 minus suspicion points. Hover a badge for the
details, or click it to pin them open. **Escape**, a click elsewhere or
moving the pointer away closes the details. They show:

- a headline (**Likely scam** when a scam mechanism fired, **Likely
  automated**, **Worth a second look** or **Minor signals only**) and the
  trust score,
- plain-language categories such as **Off-platform contact**, **Crypto / money
  scam**, **Scam link**, **Impersonator** or **Bot swarm**,
- every signal that fired, and for a ✓ the checks that ran and found nothing,
- the reminder *"A signal, not a verdict."*

Badges and details take on each site's own font and its light, dark or dim
theme. When anything is flagged, a small **"N flagged"** pill appears in the
page corner and the toolbar icon shows the same count: amber for caution
only, red once a likely-automated account is flagged. Click **↓** on the pill
to jump to the next flagged comment, then use **j / k** to move between
them. **Esc** gives j / k back to the site, which uses them for its own
shortcuts. **×** hides the pill until the page reloads.

### Popup controls

Click the toolbar icon to open the popup. The header shows whether it is
active on the current site, with a switch to turn it off for that site only.
Below that:

- **Accounts checked / Flagged:** commenters read on this page and how many
  of them are flagged, with a "likely automated · caution" breakdown when any
  are.
- **This month:** local totals of comments checked, scams flagged and
  comments hidden, with a **Reset** button.
- A one-line privacy note linking to [PRIVACY.md](PRIVACY.md).

| Setting | What it does |
|---|---|
| **Spambot Guard on** | Main switch. Off pauses checks on every site |
| **Badges: Flagged / All / Off** | **Flagged** (default) badges only yellow and red accounts; **All** also puts a neutral ✓ or grey score on everyone checked; **Off** hides badges and the page pill |
| **Collapse likely scams** | On by default for new installs (updates from v1.1.x keep the saved setting, off unless you turned it on). Folds red accounts with a lookalike domain, disguised link, off-platform contact handoff, wallet drainer or fake-support pattern behind one line with **Show anyway** and **Not a scam** buttons. Score-only signals (digits in a name, emoji) never fold anything |
| **Coordination checks** | Reply swarms and copy-paste bot rings across accounts on the page |
| **Source context labels** | The neutral **ℹ State media** / **ℹ Satire** pills. Never scored |
| **Appearance: System / Light / Dark** | Theme for the popup and on-page badges. **System** follows each site's own light or dark theme |

**Advanced** (collapsed by default):

- **Page snapshot:** **Download JSON** or **Copy** the analyzed comments
  as local JSON (hostname only, no profile links). Nothing is uploaded. See
  [what a snapshot contains](#privacy--security).
- **Selector rules:** **Built-in**, or **Hotfix revision N** when a selector
  fix from this repository is active. **Check for fixes** fetches it now
  instead of waiting for the daily check.
- **Local account choices:** how many accounts you trusted or hid, with
  **Clear trusted** and **Clear hidden**.
- **Version:** the installed version.

### FAQ and troubleshooting

**Why does every page say 0 Flagged?** That's expected. Most threads are
clean, and Spambot Guard only flags strong signals, never just because a
handle has digits or a comment uses emoji. If **Accounts checked** is above 0, it is
working. Set **Badges** to **All** to see a ✓ on every account it checked.

**The popup says "Not active on this page" or "Reload the tab to start
scanning".** Either the tab isn't one of the five supported sites, or it was
already open when you installed the extension. Reload the tab.

**Accounts checked stays at 0 on a supported site.** Scroll down until the comments
load: most sites only load them when you reach them. On X, sign in, because
logged-out X hides most replies. If it still shows 0, the site may have
changed its page layout. Open **Advanced → Check for fixes** and reload the
tab. If that doesn't help,
[open an issue](https://github.com/wehlz/Spambot-Guard/issues/new/choose).

**What are "selector hotfixes"?** Sites rename their HTML often. When that
breaks comment detection, a fix can ship as a small static JSON file of CSS
selectors from this repository's `config` branch, without a store update.
It contains no code, it is checked against a strict schema, and it is used
only when the built-in rules find no comments at all
([details](#privacy--security)).

**Can a badge be wrong?** Yes. It's tuned to keep false positives on real
people near zero (see [Evaluation](#evaluation--benchmark-discipline)), but it
will sometimes be wrong. If you see one on a real person, please
[report it](https://github.com/wehlz/Spambot-Guard/issues/new/choose).

## Privacy & security

Comments are read and scored in memory on your device. Comment text and
browsing data never leave the browser: they are never stored, logged or
sent anywhere, and a username is stored, locally only, just when you choose to
trust or hide that account. There are no analytics, crash reports or ads. The
only network traffic is the background worker fetching an optional
selector-config update from `raw.githubusercontent.com` (see below), a small
JSON file of CSS selectors that is passed to `querySelector` and never
executed. Every store package can be rebuilt byte-for-byte from this source
([how](#build-from-source--reproducibility)). The full policy is in
[PRIVACY.md](PRIVACY.md).

| Permission | Why |
|---|---|
| `storage` | Saves your settings, your trust / hide choices, the monthly counters and the cached selector hotfixes, locally only. |
| Host access to `youtube.com`, `reddit.com`, `twitter.com`, `x.com`, `tiktok.com`, `steamcommunity.com`, `steampowered.com` | Runs the content script that reads comments and draws badges, on these sites only (never `<all_urls>`). |

No other permissions are requested: there's no `tabs`, `activeTab`, `scripting`,
`downloads`, `clipboardWrite` or `<all_urls>`. The popup talks to the current
tab only by sending a message to Spambot Guard's own content script.

**The one network request:** the background worker fetches `config.json`
from this repo's `config` branch on `raw.githubusercontent.com`, without
cookies. It sends nothing about you or the page you're on, though GitHub
sees your IP address as with any request.
A valid response is cached for **24 hours**. If the fetch fails (404, offline,
invalid document), the extension keeps using its built-in selectors and
**waits 6 hours** before trying again.

<details>
<summary>Why this request needs no extra permission</summary>

The fetch is in [`src/utils/remote-config.ts`](src/utils/remote-config.ts). It needs no host
permission: GitHub serves the file to any origin, and the request is a plain
CORS GET with no custom headers, so `raw.githubusercontent.com` never appears
on the install screen. The 6-hour wait after a failure means a missing file
costs one request, not one per page.

</details>

**Snapshot export** (popup → **Advanced** → **Page snapshot** → **Download
JSON** / **Copy**) creates a local file or clipboard copy, only when you click.
It contains only the extracted comments (with their scores, any
source-context labels and their links, query strings removed), the page
author's handle, the platform, the hostname and the page kind, with no full
page URL or commenters' profile links. It's used to build labeled test data,
and it's never uploaded.

## Evaluation & benchmark discipline

The number Spambot Guard is tuned for first is **how often it flags a real
person**, with recall second. That's why red needs a concrete scam mechanism
or coordination and weak cues stop at yellow. The full threat model, data provenance, train/serving-skew controls, labeling protocol,
frozen eval identity, zero-fallback release gate and model ship gate are in **[docs/METHODOLOGY.md](docs/METHODOLOGY.md)**.

### Real-world results

On a real December 2026 audit of **5,045 comments from 4,147 accounts across
33 threads** (YouTube, Reddit and Steam, deliberately including crypto and
trading threads), scored with **v1.1.0**:

| | Human accounts flagged | 95% upper bound (one-sided Clopper–Pearson) |
|---|---:|---:|
| **Red** ("Likely automated") | **0** of ≈4,143 | 0.072% |
| **Yellow** ("Caution") | **3** of ≈4,143 (0.072%) | 0.19% |

18 comments from 4 accounts were flagged, all yellow: three humans (weak cues
stacking, never red) and one account running a Telegram "mentor" script.
Three more accounts ran the same script as replies to their own comments and
went unflagged, under every duplicate minimum; v1.2.0's self-reply monologue
check targets that pattern, but its recall on them isn't measured. This is an
audit of false positives: flagged accounts were checked by hand, and the
other authors are presumed human rather than individually labeled. The
labeled results below replace that presumption with human labels and score
v1.2.0.

### Labeled results (v1.2.0)

530 hand-labeled real comments (YouTube and Reddit, 477 accounts-in-thread,
110 of them labeled blind) were rescored from their raw pages with both
v1.1.5 and v1.2.0. Every record was rescored live, with no fallback to stored
scores. The holdout (92 comments, 84 accounts, 11 threads) is frozen by
SHA-256. Bounds are exact 95% Clopper–Pearson.

| | v1.1.5 | v1.2.0 |
|---|---|---|
| **Red humans, frozen holdout** | 0 of 84 accounts | **0 of 84** (one-sided bound 3.5%) |
| **Red humans, random stratum, all labels (includes training data)** | 0 of 303 accounts | **0 of 303** (one-sided bound 0.98%; holdout alone: 0 of 84, 3.5%) |
| Yellow-or-red humans, all labels | 9 of 470 accounts (1.9%) | 7 of 470 (1.5%) |
| Scam accounts flagged red / yellow or red | 0 / 1 of 7 | 1 / 2 of 7 |
| 50,000 YouTube Shorts comments, text only, red / yellow | 16 / 0 | **0 / 0** |

Read these with their limits. The holdout has no scam labels, so it measures
false positives only, and 0 of 84 bounds the red rate below 3.5%, not 1%. The
sub-1% bound comes from the full labeled set, which includes the data v1.2
was developed on. With 7 scam accounts, recall is not measured: 2 of 7 has a
95% interval of 3.7–71%. The Shorts run scores text alone, so it doesn't test
link destinations or multi-account coordination. Details, per-split tables
and the comment-level numbers are in
[methodology section 5](docs/METHODOLOGY.md#5-labeled-evaluation-v115-vs-v120).

### Regression test suite

`npm run eval` scores hand-written cases through the same `src/core`
pipeline the extension runs: hard-negative humans, obvious bots, and subtle
bots the heuristics are *expected* to miss. It reports precision, recall, F1
and **human false-positive rate**, and it guards the scoring logic in CI.
Because the cases are hand-written, treat the table below as a regression
check rather than an accuracy figure; the real-world numbers are
[above](#real-world-results). The table is generated by `npm run eval:readme`
and its bounds are two-sided Wilson intervals, while the real-world audit uses
one-sided Clopper–Pearson bounds, as in the methodology. Details:
[eval/README.md](eval/README.md). For SQL / Power BI / Tableau analysis of
eval runs, see [analytics/](analytics/README.md).

<!-- eval:start (generated by `npm run eval:readme` — do not edit by hand) -->
> **Seed benchmark — synthetic data.** These numbers come from hand-written regression cases (hard-negative humans, obvious bots, and subtle bots the heuristics are *expected* to miss). They show the scoring logic behaves as designed; they are **not** a real-world accuracy claim. Real labeled snapshots will replace them.

**166 labeled accounts-in-thread** (49 bot / 117 human), collapsed from **176 labeled comments** · ROC-AUC **0.953**

| Threshold | Precision | Recall | F1 | Human false-positive rate |
|---|---:|---:|---:|---:|
| Red badge — "Likely automated" (trust < 40) | 100.0% | 51.0% | 67.6% | **0.0%** (0 of 117 humans; 95% upper bound 3.2%) |
| Yellow or red (trust < 70) | 100.0% | 91.8% | 95.7% | **0.0%** (0 of 117 humans; 95% upper bound 3.2%) |

Upper bounds are Wilson 95% intervals. Zero flagged humans in a sample this size is not a 0% rate: ruling out a 0.5% rate needs roughly 770 real humans with none flagged.

Signals that most often fire on humans in this set: Excessive emojis (12 of 117), Repetitive characters (8 of 117), All caps content (6 of 117).
<!-- eval:end -->

**Help make these numbers real:** export snapshots of threads you know well,
label them (`npm run eval:import`), and share what you're comfortable sharing
in a [false-positive report](https://github.com/wehlz/Spambot-Guard/issues/new/choose).

## How it works

```mermaid
flowchart LR
  subgraph page["Host page: YouTube · Reddit · X · TikTok · Steam"]
    dom[("Page DOM")]
  end

  subgraph content["Content script"]
    adapters["Comment scanner<br/>+ page subject"]
    ui["Badges + tooltips"]
  end

  subgraph core["src/core (pure TypeScript, no DOM)"]
    heur["Heuristics<br/>username + content"]
    coord["Coordinator<br/>per-account evidence"]
    scorer["Scorer<br/>trust 0–100"]
  end

  subgraph config["Selectors"]
    builtin["Built-in rules"]
    remote["Hotfix JSON<br/>(config branch)"]
    validate{"Strict schema<br/>validation"}
    cache[("storage.local cache<br/>24 h")]
  end

  dom --> adapters
  adapters -->|"comments: username, text, timestamp"| heur
  adapters --> coord
  heur --> scorer
  coord --> scorer
  scorer --> ui
  ui --> dom

  remote -->|"background fetch<br/>(no cookies)"| validate
  validate -->|valid| cache
  cache -->|"hotfix rules, fallback only"| adapters
  builtin -->|rules| adapters
```

1. **The scanner** reads each comment's username, text and timestamp with built-in CSS selectors (plus any hotfix rules), and finds the page's subject: the video channel, post author or tweet author.
2. **`src/core`** scores every comment (heuristics and scam patterns), keeps each account's most suspicious one, then runs coordination checks over the whole page, including reply threads. It has no DOM or extension dependencies: the same code runs in Node for the [eval harness](eval/README.md).
3. **Badges** show the trust score: neutral grey ≥ 70 (never green, so no badge reads as a vouch), yellow 40–69, red < 40 ("Likely automated"). They follow the site's light, dark or dim theme.

## How scoring works

**Trust = 100 − suspicion points**, shown as neutral grey (≥ 70), yellow
(40–69) or red (< 40). Shape signals alone never flag anyone, weak content
cues stop at yellow, and red needs a scam mechanism or coordination across
accounts. Every weight below is checked against `src/core` by
`tests/readme.test.ts`.

<details>
<summary><b>Every signal, weight and threshold</b></summary>

**Trust = 100 − suspicion points** (suspicion is capped at 100). Every comment
is scored; each account's badge shows its **most suspicious comment on the
page**, so spam can't hide behind a harmless first comment. The account's own
coordination evidence (if any) is then subtracted.

All text rules run **after normalization**: stylized letters (𝐛𝐨𝐥𝐝, 𝓈𝒸𝓇𝒾𝓅𝓉,
ｆｕｌｌｗｉｄｔｈ), zero-width characters and spaced-out letters (`c.h.e.c.k`,
`t . me`, `anna underscore invest`) are folded back to plain text first.
Lookalike Cyrillic/Greek letters are folded only where they disguise Latin text
(inside a word that mixes scripts, like `сheck`); genuine Russian or Greek
comments are left as written.

| Trust | Badge | Label |
|---|---|---|
| 70–100 | ⚪ neutral (✓, or the score if a minor signal fired) | Safe |
| 40–69 | 🟡 yellow | Caution |
| 0–39 | 🔴 red | Likely automated |

**How far each kind of evidence can go:**

- **Username and comment shape alone never flag anyone.** Digits, generic
  handles, caps, emoji, repeated letters and short comments stop at trust 70
  (unflagged) however many fire: that is how people laugh and cheer.
- **Weak content cues stop at yellow.** Spam phrases, link counts, LLM
  boilerplate, account metadata, username clustering and shock framing can
  reach trust 40, never below.
- **Red needs real evidence:** a scam mechanism (contact handoff, lure,
  testimonial, lookalike or disguised link, and the other scam families
  below) or coordination across accounts.

Platform-assigned handles (TikTok `user8273649182`, YouTube `@user-…`, Reddit
`Adjective_Noun_1234`) and handles ending in a year (`mike1987`, 1930–2029)
carry no username weight at all.

### Per-comment heuristics

| Signal | Points | Scope | Fires when |
|---|---:|---|---|
| Username ends with digits | +20 | username | username ends in 4+ digits, except a year (`1930`–`2029`) or a platform-default handle; a generic `user1234` counts once, as generic |
| Randomized username pattern | +15 | username | letters + `_` + 6+ hex chars containing a digit (`user_4f9a3b`) |
| Generic username pattern | +20 | username | `user` / `guest` / `account` / `player` followed only by digits (not on TikTok, where `user` + digits is the default handle) |
| Very short comment | +5 | content | fewer than 10 characters |
| Excessive emojis | +10 | content | 4+ emoji (counted as visible characters) in under 100 characters |
| All caps content | +10 | content | over 20 characters, all upper-case |
| Repeated words | +15 | content | one non-stopword appears 4+ times **and** makes up 30%+ of content words |
| Excessive links | +15 | content | 3+ `http(s)` links |
| Repetitive characters | +10 | content | the same character 5+ times in a row |
| LLM boilerplate text | +15 | content | verbatim self-disclosure such as "as an AI language model" |
| Spam phrase | +20 | content | whole-word "click here", "free money", "dm me", "limited time offer" |
| Link-in-bio lure | +25 | content | "check my bio/pfp", "link in bio", "🍑 in bio", including spaced-out "c.h.e.c.k m.y b.i.o". "Check out my channel / page / profile / link" is self-promotion and only counts next to a suggestive or money cue ("check my profile 🍑", "make $5k a week, check my page"). |
| Contact handoff | +40 | content | `t.me` / `wa.me` / `signal.me` links, an `@handle` next to Telegram/WhatsApp/…, "message her on WhatsApp", "dm me on tg", `tg: anna_invest`, or a `+CC` international phone number. Instagram / Facebook / Discord need a third-person pointer ("contact her on IG"), "search her name on …" or a handle, **plus** a money context (earnings, investing, crypto): "add me on discord", "my ig is @…" and "contact her on instagram for commissions" never count. Spanish, Portuguese, Russian, Turkish, Indonesian and Hindi (Latin script) need a third-person contact verb + app ("escríbele por WhatsApp", "пишите ей в телеграм") **plus** an earnings claim. A bare mention of "Telegram", a date or a statistic never counts. |
| Investment testimonial pattern | +35 | content | a profit claim in money or crypto ("$3k → $41k", "made $12,000", "grew 1.5 BTC to 6 BTC", "withdrew 3,000 USDT", €/£ too) **plus** a named advisor, "helped me", a vouch ("she's legit") or a credential ("a licensed broker"); or a named advisor vouched for or credentialed in a finance context. A profit claim alone doesn't count. |
| Lookalike domain | +65 | content | a typo-squatted brand domain such as `steamcomrnunity.com`, `steam-community.ru`, `dlscord.gift`, `paypa1.com`, or a **mixed-script** host such as `stеamcommunity.com` with a Cyrillic "е" (checked on the raw text, before normalization folds it back to the real domain). One link is enough. |
| Lookalike / spoofed news domain | +50 | content | a news or reference outlet faked with Cyrillic or Greek letters (`wаshingtonpost.com`), Punycode (`xn--…`, decoded and compared), digit tricks (`reuter5.com`) or the exact outlet name on a throwaway TLD (`washingtonpost.pm`, the "Doppelgänger" pattern). Real outlets, their subdomains (`world.reuters.com`) and their country editions (`forbes.it`, `dw.de`) never fire. Counted once when the generic lookalike check sees the same host. |
| Fake support account threat | +45 | content | "your account has been reported / suspended", "pending ban", or "I accidentally reported your account" **plus** "add me", "contact me", a fake admin / support contact ("contact the Steam admin") or a labelled Discord handle (`discord: steamadmin_7731`) |
| Recovery scam | +45 | content | recovering stolen / lost / hacked funds, crypto or accounts **plus** "DM me", a contact cue or an `@handle` ("got my stolen BTC back thanks to @…"). Warning people that lost crypto *can't* be recovered doesn't count. |
| Wallet drainer or airdrop phishing | +50 | content | "wallet out of sync / compromised" **plus** a validate / rectify action or a link, or a `claim` / `airdrop` / `connect-wallet` URL on a high-abuse TLD (`.xyz`, `.top`, `.app`, …) |
| Fake giveaway handoff | +45 | content | "you've been selected as a winner", "claim your prize" **plus** a messaging app or contact cue |
| Payout shill | +40 | content | "got my second payout" **plus** a named person, advisor or vouch ("she is amazing"), the reply-chain half of an investment scam |
| Finance/crypto destination pitch | +60 | content | a real off-platform destination **plus** a finance/crypto cue **plus** either an account/support action or 2+ distinct registrable sites. Destinations come from text URLs and real link targets, with local redirects unwrapped; the page's own platform, government / education sites and established news sites don't count, and multiple destinations alone never fire. Warnings, negations and reference framing veto it. Its 60 is a floor, not an addition: after every other signal, trust becomes at most 40, so it can never create red and never changes an account that is already red. |
| Adult profile lure | +45 | content | "where Twitter can't see", "uncensored pics", or a profile pointer / bio lure (`👉 my profile`) **plus** a suggestive cue |
| Disguised link | +45 | content | a link whose text is a bare URL for one site (`paypal.com`) while the link itself opens another. The real target is read from the link, with YouTube, Steam, Reddit, Google and Facebook redirect wrappers unwrapped locally (no network). Shorteners such as `t.co` and `bit.ly` and archive mirrors are skipped, since their target can't be checked offline. A typo-squatted host hidden behind innocent link text counts as a lookalike domain. |
| Obfuscated spam text | +40 | content | a lure, spam phrase or contact handoff that is **only** visible after normalization, i.e. deliberate filter evasion |
| Creator impersonation | +45 | username | the handle contains the page author's name (never their own accounts; names of 5+ characters) **plus** `giveaway` / `winner` / `prize` / `reward` / `promo` / `telegram` / `whatsapp` / `airdrop` / `crypto`, or `support` / `official` / `team` / `help` / `admin` **plus** an action or lure cue ("check your inbox", "claim", 🎁). `@DiscordSupport` answering normally stays silent. |
| Creator lookalike with scam signal | +25 | username | the handle contains the page author's name and the comment already has a scam signal |
| Account less than 7 days old | +30 | account metadata¹ | account age < 7 days |
| Account less than 30 days old | +15 | account metadata¹ | account age < 30 days |
| Very high following/follower ratio | +15 | account metadata¹ | following ÷ followers > 10 |
| High following/follower ratio | +8 | account metadata¹ | following ÷ followers > 3 |

¹ Evaluated only when account metadata is supplied (offline datasets, or a
future adapter). The current logged-out page scrapers don't collect it, so
these never fire in the shipped extension today.

**Deliberately not scored:** generic "AI-sounding" English ("on the other
hand", "in conclusion"), because ordinary people write that way. A signal
only comes back once real labeled data shows it is precise.

### Page-level coordination

Coordination runs over the whole page, but **each account is penalized only for
signals it was part of.**

| Signal | Confidence | Trust penalty | Fires when |
|---|---|---:|---|
| Near-identical comments detected | medium | −15 | near-identical text (Jaccard ≥ 0.7, 8+ words) shared by **3+ accounts** |
| Reply swarm detected | medium | −15 | **similar** comments (5+ words) from 3+ accounts inside a 60 s burst (precise timestamps), or 5 adjacent long comments where similar ones span 3+ accounts |
| Burst activity detected | high | −25 | one account posts 3+ comments within 5 min **and** at least two are similar, or repeats its own template (the page's author is exempt) |
| Suspicious username clustering | low | −8 | 3+ usernames identical except for digits (`sam1`, `sam2`, `sam3`); platform-default handles (TikTok `user123…`) are skipped |
| Cross-account vouching handoff chain | high | −35 | one reply chain where **three distinct accounts** independently supply (1) explicit profit / payout result bait, (2) a mentor / expert recommendation or vouch, and (3) an off-platform app plus a concrete handle, phone number or messaging link. Only accounts contributing one of those roles are penalized; questions, reactions and warnings in the thread are untouched |
| Repeated-advisor testimonial ring | high | −35 | **2+ accounts anywhere on the page** praising the same honorific-named advisor ("Mrs Evelyn Hart", "Dr. Paula") or promoting the same contact handle, where every member praises (vouch, "helped me", profit or payout claim), nobody counted is warning, and at least one comment is itself a testimonial, contact handoff or payout shill. Two fans writing "Mr Beast changed my life" never qualify. The only signal that turns a clean account yellow on its own |
| Coordinated link sharing | medium | −30 | the **exact same link** (www., tracking parameters such as `utm_*` / `fbclid` / `si` / `t`, and trailing slashes removed) from **3+ accounts**. Common destinations (the big platforms, Amazon, Substack, Spotify, Medium, Bluesky, Wikipedia, GitHub, major news outlets…) and links back to the page itself are exempt: on real YouTube threads, genuine viewers paste the same video link. Shorteners, messaging invites and unknown sites are not |
| Coordinated domain push | medium | −25 | **4+ accounts** linking **different pages** of the same site. The same common destinations and the page's own site are exempt. An account already counted for sharing one URL from that site is not counted again here |
| Coordinated manipulative / shock framing | low | −15 | shock framing (`BREAKING`, `SHARE BEFORE THEY DELETE`, repeated 🚨, 40%+ capitals) on an account that **already** has another coordination signal. Added on top of the cap. **On its own it scores 0**: an angry eyewitness typing in capitals stays clear |

**Stacking:** an account takes the penalty of its strongest signal, **+20 for
each additional distinct signal** (capped at **−35**). Two or more independent
signals also raise its confidence one level. Shock framing is the exception: it
is never an independent signal, and only adds its −15 on top of an account
that already has one. In practice, a single signal
leaves an otherwise clean account at trust ≥ 70 (unflagged), except a
strict cross-account handoff chain or repeated-advisor ring (trust 65), and two independent signals (for
example, copypasta plus a reply swarm) put every participant at trust ≤ 65.

**Scale:** coordination analyzes the first 400 comments on the page in DOM
order. The page's author is always included, wherever it appears.

**Threads only:** on X, coordination runs on post pages (a post and its
replies). Home, Search, List and profile timelines are feeds of unrelated
strangers, so no swarm check runs there.

**Timing alone never counts.** A popular post gets dozens of unrelated replies
a minute, and two people arguing reply fast. Swarms and bursts need similar
content *as well as* timing. Timestamps are also only used when they're
precise: "3 hours ago" places a comment somewhere inside an hour, so it can't
support a 60-second window. Minute-level labels ("1 minute ago") and ISO
timestamps can.

### Source context (neutral labels)

Some sources get a small grey **ℹ State media** or **ℹ Satire** pill next to
the badge: when the account *is* a listed outlet (`@rt_com`, `@TheOnion`), or a
comment *links* to one (`rt.com`, `theonion.com`). The pill is context only.
It never changes the trust score, the colour or the flags, because sharing a
state-media or satire link isn't suspicious, and the tooltip says so: *"Source
context only — does not affect bot score."*

"State media" describes ownership (government-controlled outlets such as RT,
Sputnik, TASS, Xinhua, CGTN, Global Times, Press TV, teleSUR), and "Satire"
means the publication calls itself satire (The Onion, The Babylon Bee,
ClickHole, Duffel Blog, …). Neither says whether a post is accurate. The list
is bundled in [`src/core/data/source-context.ts`](src/core/data/source-context.ts)
and matches exact handles and domains only; nothing is looked up online, and
changes go through a PR with a public source. You can turn the labels off in
the popup under **Source context labels**.

Clicking or hovering a neutral ✓ also lists **what was checked**: scam, handoff
and impersonation checks (0 signals), how many links were checked for spoofed
domains, and whether coordination ran ("Checked across 12 authors" or "Single
author on page — swarm checks require 3+ accounts"). These lines are computed
in memory for the tooltip only and never change a score.

</details>

## Build from source & reproducibility

These steps rebuild the exact packages uploaded to the stores.

**Requirements:** Node.js **22** (the version in [`.nvmrc`](.nvmrc); Node 20
also works) and npm 10+. Any OS. No other tools, no network access beyond
`npm ci`.

```bash
npm ci                   # exact dependency versions from package-lock.json
npm run build            # Chrome / Edge / Brave (MV3) → dist/chrome-mv3/
npm run build:firefox    # Firefox (MV2)              → dist/firefox-mv2/
npm run zip              # → dist/spambot-guard-<version>-chrome.zip
npm run zip:firefox      # → dist/spambot-guard-<version>-firefox.zip + -sources.zip
```

The build bundles and minifies the TypeScript in `src/` with
[WXT](https://wxt.dev) 0.19 / Vite. Nothing is downloaded or generated at
build time, and the output is not obfuscated. CI rebuilds from the sources zip
on every push and fails if any output file differs.

<details>
<summary>Notes for Firefox Add-ons (AMO) reviewers</summary>

Run the steps above inside the unpacked `spambot-guard-<version>-sources.zip`.
`npm run build-for-amo` is an alias for `npm run build:firefox`. To lint the
Firefox package the way AMO does:

```bash
npm run lint:firefox     # web-ext lint --warnings-as-errors on dist/firefox-mv2/
```

</details>

## Fix a broken selector in 5 minutes

Sites change their HTML all the time. When badges disappear on one platform,
the fix is almost always one rule in `config.json`, and it ships to users
without a store release.

1. **Find the new selector.** Open the page, right-click a commenter's name and
   choose **Inspect**. Find the element that wraps each comment (the *root*),
   the username link, and the comment text.
2. **Add a rule to `config.json`** → `inlineScanRules.<platform>`:
   ```json
   {
     "root": "ytd-comment-view-model",
     "username": "#author-text",
     "content": "#content-text",
     "timestamp": "#published-time-text a"
   }
   ```
   Hotfix rules are a fallback: they run only when the built-in rules find
   no comments, and the first rule that matches wins. Bump `"version"` (the
   config revision).
3. **Try it locally.** Paste the same rule into the built-in list in
   `src/content/ui/scan.ts`, run `npm run dev`, and reload the page. The dev
   build logs each scan (`scan: 40 comments, 38 authors, 1.2 ms`) to the page
   console, so a selector that misses shows up as `0 comments`.
4. **Check it.** `npm test` validates `config.json` against the strict
   schema (`src/core/config.ts`).
5. **Open a PR** using the *Selector / remote-config fix* checkbox. After merge, a
   maintainer publishes it to the `config` branch and every install picks it
   up within 24 hours. The next release folds the rule into the built-ins and
   empties `config.json` again.

## Development

```bash
npm install
npm run dev              # Chrome with live reload (dev:firefox for Firefox)
npm run compile          # type-check the extension
npm run compile:core     # type-check src/core + eval/ without DOM types
npm test                 # Vitest unit + regression tests
npm run eval             # accuracy harness → eval/results/latest.{json,md}
npm run eval:ingest      # real-data toolkit: ingest → eval:sample → eval:label → eval:split (eval/README.md)
npm run analytics:export # flat CSVs for Power BI / Tableau → analytics/out/
npm run build            # production Chrome build (build:firefox for Firefox)
```

| Path | What lives there |
|---|---|
| `src/core/` | Pure detection: heuristics, coordinator, scorer, config validator, snapshot sanitizer |
| `src/content/index.ts` | Content script: scheduling, SPA navigation, rendering |
| `src/content/subject/` | The page subject per platform (video channel, post or tweet author) |
| `src/content/ui/` | Comment scanner, inline badges, page summary, tooltip (all in closed shadow DOM) |
| `src/content/config-manager.ts` | Remote hotfix fetch → validate → cache |
| `src/entrypoints/popup/` | Settings, page stats, snapshot export |
| `eval/` | Datasets, metrics, eval runner, snapshot importer |
| `analytics/` | SQL (DuckDB / SQLite) and BI exports of eval runs |
| `tests/` | Vitest suites, including positive controls for every detection fix |

Contributions are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md), the
[Code of Conduct](CODE_OF_CONDUCT.md), and [SECURITY.md](SECURITY.md) for
private vulnerability reports.

## Roadmap

None of these gets to relax the current rules: real people stay out of red,
and everything stays on your device with the permissions it has today.

- Remember contact handles across pages, opt-in, so campaigns that post one
  comment per video still get caught. Only salted local hashes of handles
  that flagged comments already pushed would be kept, for 14 days in
  `storage.local`. That changes what [PRIVACY.md](PRIVACY.md) promises, so it
  would ship with an updated policy.
- Weigh scam signals by the page's topic: a profit testimonial under a cooking
  video is more suspicious than one under a finance video. Topic would never
  count as a signal by itself.
- Let human cues such as creator hearts, video timestamps ("2:31") and
  on-topic replies cancel weak signals (never scam signals), once real data
  shows a weak signal misfiring.
- A small on-device model trained only on real labeled snapshots, not the
  synthetic sets, plus an optional second opinion from Chrome's built-in AI
  that can only *downgrade* a yellow badge.

## Support this project

[![GitHub Sponsors](https://img.shields.io/badge/Sponsor-GitHub-ea4aaa?logo=github)](https://github.com/sponsors/wehlz)
[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-ffdd00?logo=buy-me-a-coffee&logoColor=black)](https://www.buymeacoffee.com/wehlz)

Spambot Guard is free and open source. If it helps you, you can
[sponsor on GitHub](https://github.com/sponsors/wehlz) or
[buy me a coffee](https://www.buymeacoffee.com/wehlz). The same links are in the
extension popup.

## License

[MIT](LICENSE) © 2026 Spambot Guard contributors
