# Metrics moved into its package

The formula engine, target and verdict rules, trend dates and hit areas, metric calculations and row layouts now live in `packages/metrics`. Existing imports still work. The app supplies the sparkline and file icon and keeps the side panel and navigation.

## Checks

Nothing parked. All 22 package tests, the mobile typecheck and gateway integration passed. The affected-test run passed 2,277 mobile tests across 198 files and 1,249 gateway tests across 100 files. The runner left 149 mobile and 550 gateway files for full checks. Architecture reported 0 errors and 179 warnings.

The first combined run failed the Areas cost test. The alarm sent 12 routines, and Run now and the panel exceeded their database limits. An isolated check on the starting commit passed. The entire proof passed on retry without changing code, tests or limits. The planner reported a time-of-day dependency. We did not establish the exact window.

## Review

Ten implementations and all four extracted types matched the original text exactly. Four more files changed only how they import helpers. Reviewers found no changed calculations, broken callers or disallowed dependencies. All 55 formula exports still resolve to the same bindings.

The row checks covered words, roles, trends and presses. The required SDK highlight for an open desktop row uses 4 px horizontal padding and symmetric margins. The old highlight used 5 px and a left margin only. Pixel alignment was not verified on a device.
