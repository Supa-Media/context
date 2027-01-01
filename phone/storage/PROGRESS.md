# Phone storage

All five open steps passed on the first proof. Nothing is parked.

## What changed

- A note can open ahead of unrelated queued writes. The phone reuses its parsed list. A late timer records which operation took longest without recording note names or text.
- Builds with Expo SQLite can read one note by path and version. Older builds keep using files. The database uses one connection, secure deletion and a log checkpoint after clearing.
- Existing notes move in batches of eight. Files remain readable during the move. Unlisted files such as merge ancestors stay accessible through the file store. Sign-out and workspace removal cover both stores.

## Review and checks

Review caught a mislabeled titles write, a removal that affects two files, and migration risks around restarts, failed clears and session changes. We corrected those and timed the optional native module lookup. The SQLite review found no further faults.

The app typecheck passed. The final proof passed 18 targeted tests, 232 mirror tests and 609 broader tests, with some overlap. Earlier proofs covered stall timing, interruption during migration and a real SQLite file checked for leftover words after sign-out.

## Still unverified

Expo and the phone filesystem were mocked. Device latency, native recovery and battery cost remain unmeasured. No desktop changes, app build or release were made.
