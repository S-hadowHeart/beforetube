## Summary

<!-- What does this PR change, and why? Link related issues with "Closes #123". -->

## Type of change

- [ ] Bug fix
- [ ] New feature or UI improvement
- [ ] Extraction / YouTube parser update
- [ ] Documentation, SEO, or launch material
- [ ] Android app or build tooling
- [ ] Refactor or tests only (no behavior change)

## How has this been tested?

<!-- Commands, test cases, browser/device checks. Screenshots welcome for UI changes. -->

- [ ] `npm test` passes (offline)
- [ ] `node --check` passes for changed JS files
- [ ] Manually checked UI at desktop and narrow/mobile widths (if UI changed)
- [ ] Confirmed a pre-cutoff video still works and a post-cutoff video is still blocked (if extraction or cutoff-adjacent code changed)

## Cutoff checklist

- [ ] This PR does not weaken or bypass the `2022-11-30` publish-date cutoff.
- [ ] Any new surface that lists or plays videos re-verifies publish dates server-side and fails closed.
- [ ] No new npm dependencies were added for the web app/server (or this was discussed in an issue first).

## Notes for reviewers

<!-- Tradeoffs, follow-ups, deployment or Android signing notes, anything unusual. Remember: never include secrets, keystores, or passwords. -->
