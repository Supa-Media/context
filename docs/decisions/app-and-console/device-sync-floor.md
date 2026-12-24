# A moved head syncs its own context, at most once every five minutes (2026-12-24)

Part of [the mirror](./offline-mirror-and-tree.md#every-note-on-the-device-the-mirror).

A context's head moves whenever something a reader may see changes there, and
the device used to answer each move with a pass over every context, at once. A
workspace served by its object has no change-log cursor on the device's road
(`gatewayTree.ts`), so every pass listed its whole tree again and rewrote the
device's index. Measured on 2026-12-23 against a copy the size of the largest
workspace: 6.6 MB of listing and about 0.3 s of work per pass, with the page
frozen for up to 70 ms each time; in production the busiest connections
listed that workspace again about every six seconds.

So a move syncs the context whose head moved and no other, and at most once
per `FEED_PASS_FLOOR_MS`, five minutes (`feedPasses.ts`). A move inside the
floor is kept and runs when the floor ends. A browser tab's walk has waited the
same five minutes for the tree signal since 2026-12-16 (`TREE_SIGNAL_FLOOR_MS`).

The floor was a minute for its first day. On 2026-12-24 bots writing to the
largest workspace all day still had an open app list all of it up to once a
minute, and whole lists for tabs and apps together were 18 to 30% of its
object's computing (SUPA-203). The tree
signal also listed the open context at once on a device, with no floor. Both
now share the one five-minute floor (`moved`).

A person's own change does not wait: the sidebar draws it before the server
answers, and the app then asks for a list at once (`RefreshRequest.own`), which
is what brings Home up to date. Before this, Home heard of it through the tree
signal.

What the floor does not hold back: the folders on screen (live from the
server), an open note (read from the server), opening a context (listed at
once), an open project folder (`folderFreshener`), and the passes at mount,
on reconnecting and on returning to the foreground. Once a project folder has
been opened in a context, the tree signal still freshens it at once, so an open
List or Board stays current. What the floor can delay, by up to five minutes,
is other people's changes in the device's copy: Home's list, the switcher and
the saved bodies. That includes a note this person may no longer read: its
copy leaves an open app within five minutes, or on the next return to it.

Removing the floor brings the six-second walks back; syncing every context on
one context's move makes a quiet workspace pay for a busy one. Held by
`offlineFeedPasses.test.ts`, `nodeFeedSync.test.ts` and
`fileTreeMetadata.test.ts`.
