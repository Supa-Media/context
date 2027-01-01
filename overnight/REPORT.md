# Overnight integration · 1 January 2027

**Hold the merge.** All 27 worker steps passed, but one Projects test failed on the combined branch. Keep Organization installed. Removing it can reactivate a superseded delegate or restore a stale position holder.

## What works now

- Metrics (19cd563bd) provides formulas, targets, verdicts, trends, calculations and rows from one package. Existing imports still work.
- Organization (93bc58708) supplies the chart through a registered reader. A malformed provider now fails the read. Position numbers, saved charts and name lookup passed with the app installed.
- Signals (0477d6e58) records note IDs with writes and delivers them in batches, retrying each listener separately. No bundled app uses this yet.
- Screens (d8331cbe2) routes imports through 11 Organization and 20 Mail modules. Splitting three of them removed extra startup imports in static checks.

## What is parked

No worker step remains parked. The sealed plan marked the original Areas page as awaiting design approval. The separate Areas app was outside this run. Signals was the eligible branch.

Organization’s wider check and the Mail imports initially stalled on timing failures. Workers reopened them with updated plans. Metrics also needed a repeat of the Areas cost check. Screens needed both the 45- and 75-minute follow-ups during the Mail move and final review. Its final run passed 3,912 tests in 314 suites. Test limits stayed intact.

## What a person must decide

- Can Organization become optional? Keep it required until removal clears position routines, preserves delegate decisions and invalidates old holders when replacing a snapshot.
- Should incomplete charts replace good ones? Keep the last complete chart and report missing facts or unreadable notes. Review the owner exception that allows a second position memory folder.
- Should apps start listening to Signals? First handle repeat deliveries by signal ID, isolate callbacks that never finish and move the 12 extra cases into the gateway suite. A stalled callback can block its app’s own sends until restart.
- Should the folder check follow re-exports? Yes. It no longer counts two Organization views using Mail’s escape handler.

## Is it safe to merge?

No. At df3e38500 the mobile typecheck passed, the affected-test precheck failed and architecture passed with 0 errors and 179 warnings.

- Mobile passed 3,971 of 3,972 tests in 321 suites. When a browser change arrived during page load, apps/mobile/__tests__/apps/projects/projectIndexLifecycle.test.ts:140 expected “own done” for areas/ops and got “none” after 60 ms. All 28 tests in the file passed alone. Investigate under load and require a clean combined run.
- The first sandboxed precheck reported “isolated.mjs 2/3 FAILED (exit 1)” with no assertion. The sandbox dropped child output, so I stopped that incomplete run. Outside it, all six gateway integration entries and 1,337 gateway tests passed. The first failure remains unexplained.
- All 590 selected Convex tests and 12 additional Signals cases passed. The selector left 769 gateway, 807 mobile and 630 Convex files for full checks.

The four merge commits on codex/overnight-together follow the sealed order from bc9d66ba1. The sole conflict was in overnight/RULES.md. I kept both timing bullets added by Organization and Signals on one side and Screens on the other. No locked tests changed.

Device rendering and visual comparisons remain unchecked. Verify the desktop Metrics highlight, which changed from 5 px to 4 px padding with symmetric margins. No deployment or migration ran.