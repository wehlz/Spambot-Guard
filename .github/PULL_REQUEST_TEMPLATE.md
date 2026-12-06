## What & why

<!-- One or two sentences. Link the issue: "Fixes #123". -->

## Type

- [ ] Selector / remote-config fix
- [ ] Detection / accuracy change
- [ ] Bug fix
- [ ] Docs / tooling

## Checklist

- [ ] `npm run compile` and `npm run compile:core` pass
- [ ] `npm test` passes (new behavior has a test; detection fixes include a positive control)
- [ ] `npm run build` and `npm run build:firefox` succeed
- [ ] **Detection changes:** ran `npm run eval` + `npm run eval:readme` and pasted the before/after summary below
- [ ] No new network calls, and no page content or usernames leave the browser
- [ ] No new manifest permissions (or explained below)

## Eval diff (detection changes only)

<!-- Paste the Overall rows of eval/results/latest.md before and after. Human FPR matters most. -->

## Manual testing

<!-- Platforms/pages you loaded the unpacked build on. -->
