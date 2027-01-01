# Phone integration review

**Hold the merge.** All 15 steps passed their branch proofs. The combined mobile precheck and unfiltered typecheck failed. The four branches and one round of fixes merged cleanly on `codex/phone-together` through `76918d00f`.

## What works now

- The editor sets the opening palette before startup in a simulated WebView.
- Connected apps hides the count until all member workspaces answer.
- Work can preview a complete Projects folder at the current access level while the server answers.
- The SDK and server share matching and ordering. Unsupported queries defer to the server.
- Note reads can pass unrelated queued writes. Stall reports omit note text and paths.
- SQLite builds migrate in batches. Older builds retain file storage.
- Offline list edits to existing notes survive restart and retry on reconnect. Conflicting values stay queued.

## What is parked

No steps were parked. A move visible only in a private index can delay a queued edit until that workspace opens. The conflict screen, waiting indicator and offline creation remain outside this run.

## What Dev2 must decide

- Should sign-out warn when the phone cannot list any queue keys? I recommend a warning. The current contract counts zero if listing fails entirely.
- When should SQLite ship? I recommend waiting for device checks of migration, sign-out, recovery and tap latency.

## Is it safe to merge?

The lead rechecked all three fixes on the combined branch. All 12 targeted checks passed, including five temporary checks outside the repository.

- Storage `e75faaf3f` covered failed open and delete across sign-out or workspace removal, pending pictures, interrupted sync and damaged rows.
- Changes `c9ce9fcf2` covered a failed removal after undo, an unreadable listed queue and another person's edit after a refused save.
- SDK `e2992f280` covered cancellation, late denial and new or delayed front reads after denial. The live gateway path was reviewed in code. Access after recreating the source still needs a device check.

### Combined checks

- Phone Jest passed 118 tests. Query parity and device-first passed 13.
- Full types failed only at `waitingWired.test.ts:76` with TS2345. The planner accepted this one error and will correct the locked assertion.
- Precheck passed gateway integration, 1,457 gateway tests and 617 Convex tests. The earlier `storedNoteWrite.test.mjs:88` failure passed alone and in the final run.
- Mobile precheck passed 204 of 207 suites. SQLite retry and spelling passed alone. The draft-lock suite hit the same five-second timeout on the starting commit and the merged branch. All seven draft-lock tests passed together on a later isolated run. No time limit changed.
- Architecture passed with 171 warnings. Precheck selected a subset of the repository tests.

Nobody tested this work on a real iPhone. Native storage and first paint were simulated. The current App Store build and actual speed remain unverified.
