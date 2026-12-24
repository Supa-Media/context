# A moved head syncs its own context, at most once a minute (2026-12-24)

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
per `FEED_PASS_FLOOR_MS`, a minute (`feedPasses.ts`). A move inside the floor
is kept and runs when the floor ends. A browser tab's walk has had the same
kind of floor since 2026-12-13 (`TREE_SIGNAL_FLOOR_MS`).

What the floor does not hold back: the folders on screen (live from the
server), an open note (read from the server), opening a context (listed at
once), an open project folder (`folderFreshener`), and the passes at mount,
on reconnecting and on returning to the foreground. What it can delay, by up
to a minute, is the device's copy of a context nobody opened: Home's list,
the switcher and the saved bodies.

Removing the floor brings the six-second walks back; syncing every context on
one context's move makes a quiet workspace pay for a busy one. Held by
`offlineFeedPasses.test.ts` and `nodeFeedSync.test.ts`.
