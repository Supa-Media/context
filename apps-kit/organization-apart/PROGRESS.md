# Organization server and removal

Four steps passed on `codex/apps-organization-apart`. The runner parked
`taken-out`. The workflow, browser spec and decision notes still wait on it.

## What works

Context keeps the position record access check in `seats/` and reads charts
in `features/approvals/chart/`. Unreadable answers still throw or return null.
The runner verified that the access and authority code moved unchanged.
Organization fixtures and tests are separate. The plain console keeps the
folder's files and hides Organization pages, routes and seat controls.

## What blocks removal

The starting branch has 11 host declarations that import the console.
All three attempts failed the empty dependency check. The removal script
and checks are saved in [the patch](parked/taken-out.patch), which applies
cleanly. They are inactive on this branch.

In a disposable checkout with the screens contracts at `de3117ad6`, all
12 SDK removal checks passed with the patch. After integration, reopen
`taken-out` with the runner and reapply the patch before proving it.

## Evidence and review

- All 19,340 original test names remain. The repeated proofs passed 1,200
  mobile tests and four fallback tests, plus gateway and architecture checks.
- Extra testing found a missing people mock in the split Areas tests. Restoring
  it made all 68 additional tests pass.
- Review flagged a test shared with Areas. It uses Areas metric mocks and
  leaves with either app, as it already did for Areas. The stripped build
  does not run the full mobile suite.
- With the removal patch applied, a separate full removal run passed mobile
  typechecking, gateway bundling, 147 gateway tests and web export. Chromium
  was unavailable. Browser behavior remains unverified.
