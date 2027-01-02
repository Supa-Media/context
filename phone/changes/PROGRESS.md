# Offline changes

All 12 open steps passed. Nothing parked.

Status and owner edits survive restart for the signed-in account. Reconnecting checks note ID and version before saving. Rows, cards, headers and the sync sheet show pending edits. Resolve conflicts by field. Browsers keep no queue.

## Folder reads

Removed the unused flag and scheduler. Reads start immediately, honor cancellation and share pending lists by change epoch. Flag updates leave the source intact.

Dropped scheduler-only tests for job sharing, waiter transfers, priority, aging, concurrency, dropping queued work, global cancellation, slots and counters. All required the flag on. Combined duplicate on/off cases and dropped comparisons with the removed mode. Direct reads still cover timing, permissions, aborts, retries, sign-out, renames and partial lists.

## Review and checks

Review caught ordering and reconnect races, lost replies, focus after a move and ambiguous stale-read tests. Tests now verify the newer result stays cached when an older read returns last.

Switch passed 97 focused, 789 related, 28 project lifecycle and 25 flag tests, ESLint and the mobile typecheck. Earlier layout checks used Chromium at 390 pixels. No physical phone was tested.

## Limits

Rows match by path. Tracking a move during save needs a note ID. Sheets may use fallback labels and colors. A reset to the original value after a lost reply can still be overwritten once. If storage cannot list keys, sign-out counts zero.

Offline creation, descriptions, folder status definitions and SDK apps remain outside these steps.
