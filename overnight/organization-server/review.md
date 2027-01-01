# Organization server review notes

**Release blocked.** Three independent readers checked the changes from `bc9d66ba1` to `f752a3ebd` with local fixtures while the last wide check ran. These are observations for the handoff. The runner blocked the formal review and fix step on the wide check. No corrections below have been applied or proven.

Paths below start in `apps/mcp/src/`.

## 1. Chart reads

- `apps/chart.js:21`, `workspaceStore/orgChart.js:43,61`. A registered provider returning no reader or no seat list looks like an absent provider. Only zero registrations should mean absence. Reject incomplete provider responses.
- `organization/object/chart.js:25–34,54–63`. Missing facts can silently reduce the chart. An oversized position disappeared, and missing card facts made a duplicate name look unique. The resulting chart was cached as current. The old reader also did this. Check completeness before caching, accounting for rows whose text has not arrived or was deleted, and preserve the existing unread-area fallback.
- `organization/organizationFiles.js:116–131`. A listed visible note that fails to open is filtered out. In the mock workspace this let an incomplete chart replace a valid configuration. The behavior predates this move. Report unreadable inputs as issues and hold changes until the read succeeds.

A genuinely absent provider returned no seats. Duplicate providers were refused and thrown errors propagated.

## 2. Behavior without the app

- `workspaceStore/botDirectory.js:96–101`, `workspaceStore/texAssistant.js:14–27`. A card delegate superseded by a chart assistant became active again. A check-in then showed a pending ask for the person. The test used a visible note. The policy for preserving superseded delegates needs a decision before removal.
- `apps/bindings/routines.js:7`, `organization/object/positionRoutines.js:35–37`. Removing the chart and named parts leaves the separately registered position routine source. A plain actor still received a routine. This fixture does not remove all bindings.
- `organization/positionMemory.js:98–103`. The owner exception allowed a number-based folder where a canonical folder was previously required. The plan defers position memory. Keep the app required.

Ordinary delegation and direct mail, pending asks, approval and grant refusals, and non-owner memory refusals behaved as expected in the selected fixtures.

## 3. Moved functions and storage

- `workspaceStore/rows.js:495`, `organization/object/actorLinks.js:72–73,101`. Replacing all rows while the app is absent skips invalidation of previous card paths. After restoring the app a linked seat could have the old holder instead of being vacant. Preserve invalidation across snapshot replacement even without a provider.
- `../test/areaOwners.test.mjs:124` still supplies the former callback name. Its current fixtures did not exercise the linked case.

With Organization installed, position parsing, holder selection, assistant mapping, position paths and numbers, published reads, area filters and routine order matched. In the same in-memory fixture both versions took six SQL statements to read the chart, six after a save and 45 for check-in. Stored position rows matched. No storage migration was run.
