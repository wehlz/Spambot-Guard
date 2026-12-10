# Privacy Policy

_Last updated: 10 December 2026_

Spambot Guard is a browser extension that shows trust badges next to
commenters. **All analysis happens locally in your browser. Spambot Guard
does not transmit, sell or share any user data or page content.**

## What the extension reads

On the five supported sites only (YouTube, Reddit, X/Twitter, TikTok and
Steam), the extension reads what is **visible on the page you are viewing**:

- commenter usernames,
- comment text,
- comment timestamps,
- the destinations of links inside comments (to spot a link whose text names
  one site while it opens another),
- the page author's name (the channel, post author or tweet author),
- the main post's text where the page has one (a Reddit post, a tweet, a
  TikTok description, a Steam post).

This information is used **strictly to provide protection on your screen**.
It is processed in memory on your device and is never logged, uploaded or
sent anywhere. Visible page content is not stored; only a username you
explicitly trust or hide is saved locally as described below. The extension
does not run on any other website.

## What is stored on your device

Using the browser's local extension storage (`storage` permission), and
never synced to a server by the extension:

- your settings: the switches in the popup, and the names of any of the five
  supported sites you turned it off for ("youtube", "reddit"…),
- account choices you make with **Not a scam (trust account)** or **Hide this
  account**. These store the selected username together with its supported
  platform so the choice can be applied on later pages; the popup lets you
  clear either list,
- local totals for the current calendar month: comments checked, scams
  flagged and comments hidden. The counters reset automatically when the
  month changes and can also be reset from the popup,
- a cached copy of the selector configuration (see below).

No browsing history is stored, and comment text is never stored. Usernames
are stored only when you explicitly trust or hide an account, and monthly
totals contain no usernames or page details. All of this data remains in
`storage.local` on your device and is never transmitted by Spambot Guard. The optional "State media"
/ "Satire" source labels are matched against a list bundled inside the
extension; nothing is looked up online.

## The only network request

To keep working when sites change their page layout, the extension
periodically downloads a **declarative selector configuration**: a small JSON
file of CSS selector hotfixes, with no code. It comes from this project's public
GitHub repository (`raw.githubusercontent.com`):

- It's fetched at most once every 24 hours (6 hours after a failed attempt).
- It's sent **without cookies** and carries **no information about you or
  the pages you visit**.
- It's validated against a strict schema before use; anything invalid is
  ignored.

As with any web request, GitHub receives your IP address when this file is
downloaded. GitHub's handling of that is covered by the
[GitHub Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).
Spambot Guard receives nothing from it.

## Optional snapshot export

The popup offers **Download JSON** and **Copy**. These
only run when you click them. They save the comments analyzed on the current
page (usernames, comment text, timestamps, scores, any source-context
matches, the links inside comments with their query strings removed, and the
page author's handle, plus the site's hostname and the kind of page, such as
"watch" or "post", with no full page URL) to a file or your clipboard **on your device**.
The extension never uploads a snapshot. What you do with the file is up to
you.

## What the extension does not do

- No analytics, telemetry, tracking or crash reporting is sent anywhere.
  The only usage totals are the local monthly counters described above.
- No accounts or sign-in.
- No advertising, and no sale or transfer of data to third parties.
- No remote code: the downloaded configuration contains selectors only.
- No access to sites other than the five listed above. The selector download
  needs no site access: GitHub serves that public file to anyone.

## Limited Use

Use of information received complies with the Chrome Web Store User Data Policy, including the Limited Use requirements.
The page content Spambot Guard reads is used only for its single purpose,
showing the trust badges described above, and never leaves your device.

## Permissions

| Permission | Purpose |
|---|---|
| `storage` | Save settings, user-chosen account lists, monthly counters and the cached selector configuration locally. |
| Host access to the five supported sites | Read visible comments and draw badges on those sites only. |

## Changes and contact

Changes to this policy will be committed to this file in the public
repository, so the full history is visible. For questions, open an issue on
the [GitHub repository](https://github.com/wehlz/Spambot-Guard/issues). For
anything sensitive, use its private reporting form
([Security → Report a vulnerability](https://github.com/wehlz/Spambot-Guard/security/advisories/new)).
