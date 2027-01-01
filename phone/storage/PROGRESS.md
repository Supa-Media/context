# Phone storage

All seven open steps passed on their first proof. Nothing is parked.

## What works now

- Reads can pass unrelated writes. The phone reuses its parsed list and records delays without note content.
- SQLite finds notes by path and version. Older builds use files. Merge ancestors, pictures and pending upload records stay in files.
- Migration copies notes before removing files. If interrupted, a files-only start downloads missing notes even at unchanged versions.

## What review found

The first review found nine faults involving interrupted sync, stale data after sign-out and risks to unsent work. The phone now publishes the first list atomically and protects repairs from stale drafts.

The second review found that forgetting one workspace could stop all syncs. Other workspaces now keep saving, and conflicting list updates retry up to three attempts. Locked and deleted notes lose old copies. Reading an ancestor requires a listed, available, unlocked note.

Failed sign-out blocks database access until restart. Failed workspace removal blocks only that workspace. Either failure or detected corruption schedules a reset. A busy log cleanup can wait.

## Checks and limits

The latest proof passed 314 targeted tests, 922 broader tests and the app typecheck. The groups overlap. A real SQLite test damaged a body page and checked that old text disappeared from the database and log after restart.

Expo and phone files were mocked. Device latency, battery cost and native recovery remain unmeasured. Files-only use forces a fresh download on return to SQLite. After damage, an inaccessible old file may remain until workspace removal. Desktop and release work remain outside this run.
