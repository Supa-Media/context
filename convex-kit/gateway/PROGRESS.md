# Gateway storage modes

Two of 14 steps passed. Production storage routing is unchanged.

- **Fixture** passed the gateway probe and source guards. The shared setup puts notes and rows into a real workspace object backed by SQLite.
- **Mail** passed all 371 tests and type checking. With the factory temporarily refusing other storage modes, all 53 tests in the four migrated files passed. The factory was restored. Redelivery uses the same object, and read and write failures now come from the object.

## What stopped the migration

After three proofs, files-1 passed 138 tests and failed four. Its changes are saved in `parked/files-1.patch`. Eleven later steps depend on it.

- **datePropertiesWrite** compares the full create and read etags. The versions match, but only the read includes the note ID. Seeding the parent folder did not settle this.
- **historyRoute** compares the index and the fallback when the database fails. For a teammate with group access, the index returns two entries and the fallback returns none. The owner gets six from both. It is unclear whether the fixture models group access fully or the fallback misses visible history.
- **machineRunShares** has two checks for ordinary callers that expect routines to have no store. They now reach the object and get a missing or unreadable routine response. The machine restrictions passed. The expected messages were preserved.

## Review

I built, tested and reviewed the changes sequentially without separate agents. Review caught a fixture waiting on its own queue during a personal note seed and a file being treated as a folder when loading access rules. Both fixes are in the parked patch. No test cases were deleted.
