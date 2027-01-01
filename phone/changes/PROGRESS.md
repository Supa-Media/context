# Offline changes

All four open steps passed. Nothing is parked.

On a phone, list edits to existing notes survive a restart and appear in other lists. Reconnecting sends the open workspace first. Each save checks the note ID and version. If someone else changed the same field, their value stays visible and the phone keeps both values. Signing out counts pending and conflicted fields.

## Review findings

Fixed stale conflict flags, superseded edits during reads, and undo during a save or after a lost reply. A retry now remembers a confirmed earlier save. A second edit follows a moved note by ID and can undo a value while a list is catching up.

Undo now persists an empty queue before cleanup. A refusal or version conflict clears the attempted value, even during a second edit. A lost reply keeps it. Sign-out counts each unreadable listed queue once. If the store cannot list keys at all, the existing sign-out policy still counts zero.

Background workspaces use the team index and the queued path. If only the private index knows a move, the edit can wait until the owner opens that workspace. The sender refuses a different note at the old path.

## Checks and limits

The final proof passed 21 focused tests, 156 phone, list and sign-out tests including those 21, and 655 offline tests. An earlier run warned about Jest worker teardown. The final offline run completed cleanly. No physical phone was tested.

The branch typecheck passed. The unfiltered check reports TS2345 in the locked waitingWired.test.ts assertion at line 76. The planner confirmed the test needs a correction.

The conflict screen, waiting indicator, offline creation, folder status definitions, descriptions and SDK app support are still outside the open steps.
