# Old tree and search · 2027-01-01

All four open steps passed. None parked. The full Convex suite passed 8,646 tests with four skipped. Types, scope and the schema comparison passed. Architecture reported 169 warnings and no errors.

## What changed

Workspace objects open with access rules and sealed chat homes. They no longer import old names or grants. A missing home listing now tells the routine sweep that its results are incomplete. Only tests need the old path and access helpers. The unbounded query baseline fell by two reads.

Search runs in the workspace object. Older apps still get a member-only status. Disconnecting storage preserves an owner's explicit opt-out. Account deletion removes the leftover search row. Backup deletion still pages through keys, wipes the workspace index and retries failures.

## Test changes

- Removed firstAccess's pre-storage settings and departed grants, bornKeyed's two bucket cases and existing tree case, and stagingPersonas' ready tree. None of those old rows initialize an object now.
- Removed the competing note and meetings collision checks against stale rows. Kept the retry, earlier object record and spent job checks in workspaceObjectsMove and chatHomeAsked.
- Removed everyOldCopy's count, delete, retry and argument cases, oldDatabase's release, disconnect and rebind cases, and meaningSearch and meaningSwitch index release checks. Those remote services are gone. Kept status, storage location, disconnect and switch coverage.
- Removed the account release scheduling case and both message database cases (retry and SQL statements). No remote database remains to erase.

## Review and follow-up

The first type check exposed a step ordering error. The corrected plan moved handle resolution earlier. Reviewers flagged the new helper and the backup worker reference. The helper is committed. We kept eraseBackupPage because it also handles bucket and gateway erasure, and removed only its old database work.

The schema is unchanged. Table removal waits for deployment and confirmation that the tables are empty.
