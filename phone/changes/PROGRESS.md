# Offline changes

All six open steps passed. Nothing is parked.

Phone list edits survive a restart. The queue belongs to the signed-in account. Reconnecting sends changes across workspaces, even when the open list is read only. Each save checks the note ID and version. A private index can supply a path for a background read. The server still checks access and identity.

## Review fixes

A late failure keeps the newer pick. A fresh edit uses the value the person saw. Undo persists even if cleanup fails. Temporary failures retry after 1, 5, 15 and then 30 minutes. Refused edits stay hidden and count at sign-out. A mount or reconnect retries them. Lists refresh when the 15-second display of a saved value ends.

Review also caught path reuse, a clock rollback, interrupted retries and a delayed answer closing a different question. The dialog checks that the exact change still waits before applying either answer.

## Checks and limits

The faults proof passed 79 focused and 182 related tests. The question proof passed 71 tests and the mobile typecheck after correcting a test input type. The TypeScript test entry point imports the TSX cases for Jest discovery. UI tests use a simulated browser. No physical phone was tested.

The dialog, row signs and count are ready for later wiring after the row migration. Offline creation, descriptions, folder status definitions and SDK app support remain separate.

After a lost reply, another person's reset to the exact original value can still be overwritten once. If storage cannot list keys at all, sign-out counts zero. A listed but unreadable queue counts once.
