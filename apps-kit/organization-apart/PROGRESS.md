# Organization server and removal

All eight steps passed on `codex/apps-organization-apart`. Nothing is parked.
The branch includes the screen contracts. The saved removal patch is already
applied.

## What works

Context keeps the position record rules in `seats/positionMemory.js` and
reads chart answers in `features/approvals/chart/`. The access and authority
checks moved unchanged. An unreadable chart still blocks approvals.

A builder can leave Organization out. The folder shows ordinary files, the
rail has no Organization button and the console offers no seat controls.
There is no workspace switch.

## Review and checks

- The combined contracts passed with no Organization exceptions. Review
  found an unused member list after the move. It is gone.
- Splitting the tests exposed a missing people mock in Areas. Restoring it
  fixed both failures. The shared chart test keeps its Areas metric mocks
  with Areas. All 19,340 original test names remain.
- The joined branch passed 327 mobile tests. All four fallback tests and
  24 SDK checks passed. Both builds typechecked.
- With Organization removed, the gateway bundled, 147 gateway tests passed
  and the web export succeeded. All five Chromium tests passed for the
  folder and rail, Bots, a project, Mail and the sidebar.
- Architecture reported zero errors and 174 warnings. Both workflow
  matrices include Organization. The workflow itself has not run here.
