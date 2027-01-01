# Phone storage

All six open steps passed on their first proof. Nothing is parked.

## What changed

- Reads can pass unrelated writes. The phone reuses its parsed list and records delays with fixed labels that contain no note content.
- SQLite answers individual notes by path and version. Older builds use files. Merge ancestors, pictures and pending upload records stay in files.
- Migration copies a workspace’s notes before removing any of its files, with up to eight copy or removal operations per turn. Missing bodies are marked for download.

## Review and checks

Review found interrupted syncs, stale data after sign-out, and risks to unsent work. The phone now replaces the first list atomically. Later updates cannot start a list or restore a forgotten workspace. A stale draft cannot overwrite a repair.

Only SQLite corruption triggers deletion and retry. If the reset marker fails, files stay usable. A build with SQLite retries the marker when clearing and reports failure if it still cannot invalidate old rows. Log cleanup runs after a burst of removals or replacements and on reopening.

The nine reported faults reproduced before the fixes. All 17 new tests passed, including real database and log checks. The proof passed 301 targeted tests, 854 broader tests and the app typecheck. The test groups overlap.

## Still unverified

Expo and the phone filesystem were mocked. Device latency, native recovery and battery cost remain unmeasured. No desktop changes, app build or release were made.
