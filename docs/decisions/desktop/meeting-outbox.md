# The meeting queue in Rust, and where it differs from Electron's

_Part of [the desktop shell](../desktop.md)._

`apps/desktop-tauri/crates/outbox` reads and writes the Electron app's
`outbox.json`, so either app can finish the other's queue. A write is
acknowledged only once it is on disk. (Claude, for Dev, 2026-12-24.)

It was ported by reading `core/sync/outbox*.ts`. Four rules changed, because in
each case the old one could lose or strand a meeting. They were found by reading
and were not reproduced in the Electron app.

### Only the gateway can refuse a meeting

A meeting ended while offline could be marked failed because its last step was
old. It now fails only on refusals the gateway itself gave, never on a 401, a
429 or no network, and only when nothing else of that meeting is waiting.

### A proxy's 403 is not the gateway's

A hotel sign-in page answers 403 too. A refusal without the gateway's own code
is tried again, where Electron parked the entry for good.

### A queue that cannot be read is kept

The damaged file is renamed `outbox.json.damaged-<ms>` and a new queue starts.
An empty queue written over it would delete the only copy of a meeting.

### Order is a counter and not a clock

Two changes in one millisecond had the same timestamp, so an answer could be
taken for the older of the two. Each entry carries a revision.

### Each meeting keeps its owner

Every entry says whose meeting it is (`owner`), and is sent on that person's
connection. The owner is set by a meeting's first entry and later ones do not
change it. It is two hashes: one of the connection, one of the account the
gateway names in a token answer (`account`). A new connection by the same person
matches on the second. An entry with no owner, or one that cannot be read, stays
in the queue, and the log says how many meetings are waiting that way.

Meetings the Electron app had waiting name no owner, because that app never
recorded one. They stay in the queue, even when its connection is imported with
them.

Whose a meeting is stays in the file (`owners`) after its last write has gone, and after somebody deletes it. The page
can write to a meeting again at any time, also after a restart, and may still be signed in as one person while the
computer is connected as another. A recording's owner is written down when it starts, before it has anything to send.
Nothing is taken out of the list: a meeting that is not in it would be taken for the person's who is connected.

A meeting the queue has not heard of was typed and not recorded. It begins with its row, and belongs to who is connected
then. The page sends the row again when a meeting ends, so a row counts as a beginning only if the meeting started after
this file began to keep owners (`ownersSince`). Everything else for such a meeting is the rest of an earlier one: it
stays in the queue, because nobody can say whose it is. The page files its own copy of those as below.

A meeting written while no one is connected stays in the queue too. The page still files its own
copy ten minutes after such a meeting ended (`SHELL_HOLD_LIMIT_MS`), as it does
for any meeting the queue holds that long. (Claude, for Dev, 2026-12-25.)

Redirects are refused, so a machine's grant is never sent on to another
address. Held by `tests/queue.rs` and `tests/sending.rs`.
