# Meetings sits beside Inbox

New recordings create `meetings/` in the owner's personal workspace on first use.
An explicit destination still wins. The `personalInbox` destination identifier stays readable
for recordings already on a device. Discovery accepts the old numbered and plain Inbox paths,
including year/month subfolders. A receipt that names a specific folder still checks that folder.

## Deployment

Deploy the workspace worker and control plane before running the migration. In the manual
**Folder names without numbers** workflow select **meetings** and leave **dry_run** on.
Start with staging. Inspect the counts, then turn off **dry_run** on staging and repeat
the preview. A second pass should have no moves left. Repeat on production after verifying
the staging notes open and their sharing rules still hold.

The workflow pages through `functions/folderNumbers:run` with `migration: "meetings"`.
It only considers personal workspaces without a saved folder preference. It locates the
current Inbox by role, including renamed Inboxes, then moves its `meetings` folder
using the authoritative tree. Object workspaces use a checked move in the workspace
transaction. Older workspaces use the regular row move with pinned byte locations.
The note ids, attachments and edit history stay in place. No other folders are renumbered.

A name collision is left for the owner to resolve. A refusal leaves the source available
and can be retried after the underlying issue clears. The workflow prints counts only.
An older client can still request the former path explicitly. Check for stragglers after
the older builds retire. Merging two occupied folders automatically could combine different
audiences or overwrite notes.
