# Organization server review notes

**Keep Organization installed.** Three independent readers checked the changes from `bc9d66ba1` to `f752a3ebd` with local fixtures. The updated plan reopened the wide check, which passed at `c6616389a`. It calls for two fixes here and defers the other findings. This review does not authorize removal or release.

Paths below start in `apps/mcp/src/`.

## 1. Chart reads

- **Fixed.** At `apps/chart.js:21–24` and `workspaceStore/orgChart.js:43–45,61–67`, a missing provider, reader or seat list previously looked like absence. Registration now requires a starter and a reader with a seats method. Each read requires an array. Only an empty registry means no app. A working app can still return an empty array.
- In `../test/chartApartProvider.test.mjs`, all eight malformed cases failed before the fix and passed afterward. The control passed both times. The existing checks for duplicate registrations and thrown errors still pass.

The following two read failures predate this change. Both need separate decisions under the updated plan.
- `organization/object/chart.js:25–34,54–63`. Missing facts can silently reduce the chart. An oversized position disappeared, and missing card facts made a duplicate name look unique. The resulting chart was cached as current. The old reader also did this. Check completeness before caching, accounting for rows whose text has not arrived or was deleted, and preserve the existing unread-area fallback.
- `organization/organizationFiles.js:116–131`. A listed visible note that fails to open is filtered out. In the mock workspace this let an incomplete chart replace a valid configuration. The behavior predates this move. Report unreadable inputs as issues and hold changes until the read succeeds.

## 2. Behavior without the app

- `workspaceStore/botDirectory.js:96–101`, `workspaceStore/texAssistant.js:14–27`. A card delegate superseded by a chart assistant became active again. A check-in then showed a pending ask for the person. The test used a visible note. The policy for preserving superseded delegates needs a decision before removal.
- `apps/bindings/routines.js:7`, `organization/object/positionRoutines.js:35–37`. Removing the chart and named parts leaves the separately registered position routine source. A plain actor still received a routine. This fixture does not remove all bindings.
- `organization/positionMemory.js:98–103`. The pre-existing owner exception allowed a number-based folder where a canonical folder was previously required. The plan defers position memory. Keep the app required.

Ordinary delegation and direct mail, pending asks, approval and grant refusals, and non-owner memory refusals behaved as expected in the selected fixtures.

## 3. Moved functions and storage

- `workspaceStore/rows.js:495`, `organization/object/actorLinks.js:72–73,101`. Replacing all rows while the app is absent skips invalidation of previous card paths. After restoring the app a linked seat could have the old holder instead of being vacant. Preserve invalidation across snapshot replacement even without a provider.
- **Fixed.** `../test/areaOwners.test.mjs:124` supplied the former callback name. It now passes `seatActorAt` to match the routine source. The focused run of area owners, providers, duplicate registrations and thrown read errors passed all 22 tests.

With Organization installed, position parsing, holder selection, assistant mapping, position paths and numbers, published reads, area filters and routine order matched. In the same in-memory fixture both versions took six SQL statements to read the chart, six after a save and 45 for check-in. Stored position rows matched. No storage migration was run.

A fresh fourth reviewer checked the two fixes and the regression tests against the updated step and found no functional deviations.
