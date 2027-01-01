# Offline changes

All nine open steps passed. Nothing is parked.

Status and owner edits survive a restart on the phone. They belong to the signed-in account. Reconnecting sends them across workspaces, checking the note ID and version before each save.

Rows, board cards, the header and the sync sheet now show waiting changes. A note in both queues counts once. Choose answers one field at a time. Dismiss drops a refused field. Browsers keep no queue.

## What review caught

An undo could disappear during a delayed save. Sync now waits for that field’s original request to finish. We also fixed stale answers, interrupted retries, local renames hiding a question and a rename press dismissing a refused field. Browser pictures caught the choice crossing a row divider. Marked rows now grow to fit.

An undo now survives a lost reply even if the signal returns first. Ordinary online edits skip the extra folder read. The list stays mounted when its source arrives. At 390 pixels the choice fits below the status and face. Only a long value shortens.

## Checks and limits

The runner repeated all nine steps, including 733 offline tests, 348 related UI and status tests and the mobile typecheck. The Chromium pictures use the real components with sample data. No physical phone was tested.

Rows match by path. A move during a direct save can be tracked when the list supplied a note ID. A sheet without a mounted row uses fallback names and colors. After a lost reply, a reset to the exact original value can still be overwritten once. If storage cannot list keys at all, sign-out counts zero.

Offline note creation, descriptions, folder status definitions and SDK apps remain outside these steps.
