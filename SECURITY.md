# Security Policy

## Reporting a vulnerability

**Please don't open a public issue for security problems.**

Report privately through GitHub: open the repository's **Security** tab and
choose **Report a vulnerability**. That opens a private advisory visible only
to maintainers. Include:

- what an attacker can do, and on which platform or page,
- steps or a proof of concept,
- the extension version (popup footer, or `chrome://extensions`).

We aim to acknowledge reports within 7 days and to agree on a fix and
disclosure timeline with you. We're glad to credit you in the release notes.

## Supported versions

Only the latest release on the Chrome Web Store / Firefox Add-ons (and the
`main` branch) gets security fixes.

## In scope

Spambot Guard runs on third-party pages and reads untrusted content, so we
care most about:

- **Data leaving the browser.** Any path by which page content, usernames,
  URLs or browsing activity reach a network endpoint. The only network
  request the extension should make is the remote selector config fetch from
  `raw.githubusercontent.com`.
- **Injection into host pages.** Untrusted comment text or usernames being
  rendered as HTML in badges or tooltips (they must only ever be set via
  `textContent`).
- **Remote config abuse.** Ways a malformed or malicious `config.json`
  could do more than change CSS selectors: bypassing validation in
  `src/core/config.ts`, causing script execution, exfiltration or a
  denial of service.
- **Snapshot export leaks.** The page snapshot including anything beyond the
  documented allowlist (`src/core/snapshot.ts`).
- **Permission creep.** Any change that would need broader permissions than
  the manifest declares.

## Out of scope

- Accuracy problems (false positives / negatives). Please file a
  [false-positive issue](../../issues/new/choose) instead.
- Selectors breaking because a platform changed its DOM.
- Issues that need a compromised browser or OS.
