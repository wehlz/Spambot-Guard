# Contributing to Spambot Guard

Thanks for helping improve this project. Analysis runs entirely in the browser — keep that privacy boundary intact.

## Development setup

Prerequisites: **Node.js 20+** (see `.nvmrc`) and npm.

```bash
git clone https://github.com/wehlz/Spambot-Guard.git
cd Spambot-Guard
npm install
```

| Command | Purpose |
|---------|---------|
| `npm run dev` | Chrome / Chromium live reload |
| `npm run dev:firefox` | Firefox live reload |
| `npm run compile` | TypeScript type-check (`tsc --noEmit`) |
| `npm run compile:core` | DOM-free type-check of `src/core` + `eval/` |
| `npm test` | Vitest unit + regression tests |
| `npm run eval` | Accuracy harness → `eval/results/latest.{json,md}` (see `eval/README.md`) |
| `npm run eval:readme` | Refresh the README evaluation block from `eval/results/latest.json` |
| `npm run analytics:export` | Flat CSVs for SQL / Power BI / Tableau → `analytics/out/` (see `analytics/README.md`) |
| `npm run build` | Production Chrome (MV3) build → `dist/chrome-mv3` |
| `npm run build:firefox` | Production Firefox (MV2) build → `dist/firefox-mv2` |

Load an unpacked build from `dist/chrome-mv3` (Chrome / Brave) or `dist/firefox-mv2` (Firefox → `about:debugging`).

## How to test

1. Rebuild after your change (`npm run compile` then `npm run build`).
2. Reload the unpacked extension at `chrome://extensions`.
3. Open a Reddit thread and a YouTube video with comments.
4. Confirm:
   - The floating corner badge appears.
   - Inline badges sit next to usernames (not stacked between comments).
   - Hover tooltips show flags and a recommendation.
   - Popup toggles hide/show badges immediately.
   - Console has no new errors on the host page.

If badges are missing, run `npm run dev` for verbose `[Spambot Guard]` logs.

## Code style

- **TypeScript**, no implicit `any` in new code.
- Keep **page reading / detection / UI** separate. Detection lives in `src/core/` and stays pure: no DOM, no extension APIs (`npm run compile:core` and `tests/core-boundary.test.ts` enforce this).
- Never throw into the host page. Selectors that come from remote config can be invalid, so guard those (see `first()` in `src/utils/dom-helpers.ts`); static selectors need no `try/catch`.
- Urgent selector fixes can ship through `config.json` first; the next release moves them into the built-in rules.
- Do not add network calls that send page content or usernames to a third-party API.

## Detection changes need an eval diff

Run `npm run eval` before and after any change to `src/core/`, paste the
**Overall** rows into your PR, and run `npm run eval:readme` so the README's
numbers match (CI checks this). If you change a weight, update the README
scoring tables too: `tests/readme.test.ts` compares them with `src/core`. Human false-positive rate matters most: these
badges sit next to real people's names. See [eval/README.md](eval/README.md)
for the dataset format and the snapshot → label workflow.

## Remote config (selector fixes without a store release)

The extension fetches `config.json` from the **`config` branch**, an orphan
branch that holds nothing else. It validates the file strictly
(`src/core/config.ts`) and ignores it when it is missing, invalid or requires
a newer extension. Hotfix rules are tried **before** the built-in rules and
can never remove them, so an empty `config.json` is the normal state.

1. Add the rule to `config.json` on `main` through a normal PR (CI checks it validates).
2. Bump its `"version"`. This is the **config revision**, independent of the extension version.
3. If the change relies on code only newer builds have, set `"minExtensionVersion"`.
4. A maintainer copies `config.json` to the `config` branch.
5. The next release moves the rule into `src/content/ui/scan.ts` and empties `config.json`.

## Versions and releases

- `package.json` `"version"` is the extension version. The manifest takes it from there.
- To release, bump `package.json` and push a tag `v<version>`. `.github/workflows/release.yml`
  checks that the tag matches, runs the checks, and attaches the Chrome zip, the Firefox zip,
  and the AMO sources zip to a GitHub Release.

## Issues and pull requests

- Search existing issues before opening a new one, and use the issue templates.
- Bug reports should include: **platform**, **logged-in vs logged-out**, **what you expected**, **what happened**, and any `[Spambot Guard]` console warnings.
- For wrong scores, attach a page snapshot (popup → *Download page snapshot* / *Copy JSON*). Review it first, since it contains public usernames and comment text.
- PRs should be focused and stay green on CI (`compile`, `compile:core`, `test`, both builds).
- Please follow the [Code of Conduct](CODE_OF_CONDUCT.md). Report security issues privately, as described in [SECURITY.md](SECURITY.md).

## License

By contributing, you agree that your work is licensed under the MIT License in `LICENSE`.
