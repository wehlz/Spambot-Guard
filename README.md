# Spambot Guard

[![CI](https://github.com/wehlz/Spambot-Guard/actions/workflows/ci.yml/badge.svg)](https://github.com/wehlz/Spambot-Guard/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE)

**See which commenters look automated, scored locally in your browser on YouTube, Reddit, X, TikTok and Steam. No account, no servers, no telemetry.**

> **Scope.** Spambot Guard targets **scams, phishing links, creator
> impersonators and coordinated reply swarms**. It's designed for near-zero
> false positives on real people: every scam rule needs two specific cues, and
> the test suite fails if any hand-written "hard negative" human gets flagged.
> It **deliberately ignores** self-promotion, ads and opinions, so most
> ordinary comments get no badge at all (or, if you choose "All comments", a
> neutral ✓ that means "no signals", not a vouch).
> It is **not a fact-checker**: it never judges whether a post is true.
>
> **One network request:** about once a day (6 hours after a failed attempt)
> it fetches a small, schema-validated file of selector hotfixes from
> `raw.githubusercontent.com`. No cookies and no user data are sent, nothing
> in it is executed as code, and the built-in selectors always keep working
> whether or not the fetch succeeds.

Spambot Guard puts a small trust badge next to the commenters worth a second
look, and a summary in the corner of the page when something is flagged ("3 flagged ↓"). Hover a badge
to see exactly which signals fired and why. Every rule is listed in this
README, and every rule runs on your machine.

## Highlights

- **100% local.** All scoring runs in the browser. No page content, username or URL is ever uploaded.
- **5 platforms.** YouTube, Reddit (new and old), X / Twitter, TikTok and Steam, in Chrome, Brave and Firefox.
- **Zero accounts, zero telemetry.** No sign-up and no analytics. The only network request is the selector config (below).
- **Transparent scoring.** Each badge shows the flags behind it, and [every signal and weight](#how-scoring-works) is documented and covered by tests.
- **Catches modern scams.** Telegram/WhatsApp contact handoffs, "Mrs X helped me reach $41k" testimonial chains, typo-squatted Steam/Discord links and link-in-bio lures, including stylized, homoglyph and `c.h.e.c.k`-spaced versions written to dodge filters.
- **Coordination detection.** Near-identical comments across 3+ accounts, vouching reply chains, content-backed swarms and bursts, and username clusters, with **per-account evidence**: nobody is penalized for what someone else on the page did, and timing alone never counts.
- **Schema-validated selector hotfixes.** When a site changes its layout, a new selector can ship as a config update instead of a store release. Hotfix rules are only a fallback, used when the built-in selectors find nothing, so they can never disable them.
- **Careful wording.** The worst label is "Likely automated", and every tooltip says *"A signal, not a verdict."*

## Using it

- **Badges on flagged accounts only** (the default) or on every commenter
  ("All comments", a neutral ✓ on unflagged accounts), from the popup.
- **Page summary.** The corner pill appears only when something is flagged and
  says how many accounts are; the toolbar icon shows the same count (amber for
  caution only, red once a high-suspicion account is flagged). Click **↓** to scroll to the next flagged
  comment, then use **j / k** to move between them (**Esc** gives j / k back to
  the site, which uses them for its own shortcuts). **×** hides the pill until
  the page reloads.
- **Disguised links.** Each link's real destination is read from the link
  itself, with YouTube, Steam, Reddit, Google and Facebook redirectors
  unwrapped locally, so `[paypal.com](https://paypa1-login.example)` is
  caught even though the visible text looks right.
- **Collapse likely scams** (off by default). Comments with a lookalike
  domain, disguised link, off-platform contact handoff, wallet-drainer or
  fake-support pattern fold behind one line with a **Show anyway** button.
  Score-only signals (digits in a name, emoji) never fold anything.
- **Per-site switch.** Turn Spambot Guard off for the current site from the
  popup, or everywhere with the main switch.

## Install

**Stores:** Chrome Web Store and Firefox Add-ons listings are coming soon.

**From a release (about 1 minute):** download `spambot-guard-<version>-chrome.zip` or `-firefox.zip` from
[Releases](https://github.com/wehlz/Spambot-Guard/releases) and unzip it, then:

1. **Chrome / Brave:** open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the unzipped folder.
2. **Firefox:** open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and pick `manifest.json` from the unzipped folder.

**From source:** see [Build from source](#build-from-source).

## Build from source

These steps rebuild the exact packages uploaded to the stores (AMO reviewers:
run them inside the unpacked `spambot-guard-<version>-sources.zip`).

**Requirements:** Node.js **22** (the version in `.nvmrc`; Node 20 also works)
and npm 10+. Any OS. No other tools, no network access beyond `npm ci`.

```bash
npm ci                   # exact dependency versions from package-lock.json
npm run build:firefox    # Firefox (MV2) → dist/firefox-mv2/
npm run build            # Chrome / Brave (MV3) → dist/chrome-mv3/
```

`npm run build-for-amo` is an alias for `npm run build:firefox`. The output in
`dist/firefox-mv2/` is the content of the Firefox package; `npm run zip:firefox`
packs it (and the sources zip) into `dist/`. The build bundles and minifies the
TypeScript in `src/` with [WXT](https://wxt.dev) 0.19 / Vite; nothing is
downloaded or generated at build time. CI rebuilds from the sources zip on every
push and fails if any output file differs.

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
| Vouching reply chain | high | −25 | 2+ accounts in one reply thread (3+ page-wide where threads aren't available) naming the same contact handle or advisor that a scam comment is pushing. Someone warning about it ("Mrs X is a scam, report them") is never counted |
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
repeated-advisor ring (trust 65), and two independent signals (for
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

> These tables are tested: `tests/readme.test.ts` checks every row against the
> constants in `src/core`, so a change to a weight fails CI until this README
> is updated.

### Source context (neutral labels)

Some sources get a small grey **ℹ State media** or **ℹ Satire** pill next to
the badge: when the account *is* a listed outlet (`@rt_com`, `@TheOnion`), or a
comment *links* to one (`rt.com`, `theonion.com`).

- **Not a risk signal.** Labels never change the trust score, the colour or the
  flags. Sharing a state-media or satire link is not suspicious, and the
  tooltip says so: *"Source context only — does not affect bot score."*
- **Not a truth judgment.** "State media" is a fact about ownership
  (government-controlled outlets such as RT, Sputnik, TASS, Xinhua, CGTN,
  Global Times, Press TV, teleSUR), and "Satire" means the publication calls
  itself satire (The Onion, The Babylon Bee, ClickHole, Duffel Blog, …). Neither
  says anything about whether a post is accurate.
- **Local and exact.** The list is bundled in
  [`src/core/data/source-context.ts`](src/core/data/source-context.ts); nothing
  is looked up online, and only exact handles and domains match. Changes go
  through a PR with a public source.
- **Optional.** Turn it off in the popup: *Source context labels (state media /
  satire)*.

Clicking or hovering a neutral ✓ also lists **what was checked**: scam, handoff
and impersonation checks (0 signals), how many links were checked for spoofed
domains, and whether coordination ran ("Checked across 12 authors" or "Single
author on page — swarm checks require 3+ accounts"). These lines are computed
in memory for the tooltip only and never change a score.

## Privacy & permissions

| Permission | Why |
|---|---|
| `storage` | Saves your settings and the cached selector hotfixes, locally only. |
| Host access to `youtube.com`, `reddit.com`, `twitter.com`, `x.com`, `tiktok.com`, `steamcommunity.com`, `steampowered.com` | Runs the content script that reads comments and draws badges, on these sites only (never `<all_urls>`). |

No other permissions are requested: there's no `tabs`, `activeTab`, `scripting`,
`downloads`, `clipboardWrite` or `<all_urls>`. The popup talks to the current
tab only by sending a message to Spambot Guard's own content script.

**The one network request:** the background worker fetches `config.json`
from this repo's `config` branch, without cookies. It needs no host
permission: GitHub serves the file to any origin, and the request is a plain
CORS GET with no custom headers, so `raw.githubusercontent.com` never appears
on the install screen.
- A valid response is cached for **24 hours**.
- If the fetch fails (404, offline, invalid document), the extension runs on
  its built-in selectors and **waits 6 hours** before trying again, so a
  missing file costs one request rather than one per page.
- The request sends nothing about you or the page you're on.

**Never collected or sent:** page content, usernames, URLs, browsing
history, analytics or crash reports. The full policy is in [PRIVACY.md](PRIVACY.md).

**Snapshot export** (popup → *Download page snapshot* / *Copy JSON*) creates a
local file on request. It contains only the extracted comments (with their
scores, any source-context labels and their links, query strings removed),
the page author's handle, the platform, the hostname and the page kind, with
no full page URL or commenters' profile links. It's used to build labeled
test data, and it's never uploaded.

## Evaluation

Accuracy is measured by `npm run eval`, which scores labeled comments through
the same `src/core` pipeline the extension runs. It reports precision, recall,
F1 and **human false-positive rate**: how often a real person gets wrongly
flagged, the number this project optimizes for. Details: [eval/README.md](eval/README.md).
For SQL / Power BI / Tableau analysis of eval runs, see [analytics/](analytics/README.md).

<!-- eval:start (generated by `npm run eval:readme` — do not edit by hand) -->
> **Seed benchmark — synthetic data.** These numbers come from hand-written regression cases (hard-negative humans, obvious bots, and subtle bots the heuristics are *expected* to miss). They show the scoring logic behaves as designed; they are **not** a real-world accuracy claim. Real labeled snapshots will replace them.

**176 labeled comments** (50 bot / 126 human) · ROC-AUC **0.965**

| Threshold | Precision | Recall | F1 | Human false-positive rate |
|---|---:|---:|---:|---:|
| Red badge — "Likely automated" (trust < 40) | 100.0% | 52.0% | 68.4% | **0.0%** (0 of 126 humans; 95% upper bound 3.0%) |
| Yellow or red (trust < 70) | 100.0% | 92.0% | 95.8% | **0.0%** (0 of 126 humans; 95% upper bound 3.0%) |

Upper bounds are Wilson 95% intervals. Zero flagged humans in a sample this size is not a 0% rate: ruling out a 0.5% rate needs roughly 770 real humans with none flagged.

Signals that most often fire on humans in this set: Excessive emojis (12 of 126), Repetitive characters (8 of 126), All caps content (6 of 126).
<!-- eval:end -->

**Help make these numbers real:** export snapshots of threads you know well,
label them (`npm run eval:import`), and share what you're comfortable sharing
in a [false-positive report](https://github.com/wehlz/Spambot-Guard/issues/new/choose).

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

Every item below has to keep the same rules: no human false positives,
everything on-device, and no new permissions.

- **Opt-in cross-page campaign memory.** Remember salted local hashes of contact
  handles that were *already* pushed by flagged comments, for 14 days in
  `storage.local`, to catch campaigns that post one comment per video. Off by
  default; it changes what [PRIVACY.md](PRIVACY.md) promises, so it ships only
  with an updated policy.
- **Page-topic weighting.** Weigh existing scam signals by context: a profit
  testimonial on a cooking video counts more than on a finance video. Never a
  signal on its own.
- **Human-positive dampeners.** Creator hearts, video timestamps ("2:31") and
  on-topic replies cancel weak signals (never scam signals), once real data
  shows a weak signal misfiring.
- **Real-data ML / on-device AI.** A compact local model trained only on real
  labeled snapshots (not the synthetic sets), plus an optional Chrome built-in
  AI second opinion that can only *downgrade* a yellow badge, never raise one.

## Support this project

[![GitHub Sponsors](https://img.shields.io/badge/Sponsor-GitHub-ea4aaa?logo=github)](https://github.com/sponsors/wehlz)
[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-ffdd00?logo=buy-me-a-coffee&logoColor=black)](https://www.buymeacoffee.com/wehlz)

Spambot Guard is free and open source. If it helps you, you can
[sponsor on GitHub](https://github.com/sponsors/wehlz) or
[buy me a coffee](https://www.buymeacoffee.com/wehlz). The same links are in the
extension popup.

## License

[MIT](LICENSE) © 2026 Spambot Guard contributors
