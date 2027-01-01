# Phone storage

All five open steps passed on the first proof. Nothing is parked.

## What changed

- A note can open ahead of unrelated queued writes. The phone reuses its parsed list. A late timer records which operation took longest without recording note names or text.
- Builds with Expo SQLite can read one note by path and version. Older builds keep using files. The database uses one connection, secure deletion and a log checkpoint after clearing.
- Existing notes move in batches of eight. Files remain readable during the move. Unlisted files such as merge ancestors stay accessible through the file store. Sign-out and workspace removal cover both stores.

## Review and checks

Review caught a mislabeled titles write, a removal that affects two files, and migration risks around restarts, failed clears and session changes. We corrected those and timed the optional native module lookup.

The lead's integration review found three more cases. Files now keep pending pictures and their upload index. A reset marker survives file fallback and sign-out, so SQLite must clear before reuse. Multi-batch syncs publish completeness with their final rows. Damaged lists keep readable entries and replace rejected rows on repair.

The app typecheck and tests passed in the initial run. Earlier proofs covered stall timing, interruption during migration and a real SQLite file checked for leftover words after sign-out.

## Still unverified

Expo and the phone filesystem were mocked. Device latency, native recovery and battery cost remain unmeasured. No desktop changes, app build or release were made.
