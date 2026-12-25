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
the saved bodies.

## A note somebody may no longer read does not wait (2026-12-24)

Decided by Product (Steve Jobs, SUPA-203): losing a note must not leave its
saved copy in an open app any longer than it could before the longer floor. So
the head says which kind of change it is. It is 64 characters: a digest of
everything the reader may see, then a digest of the access alone
(`apps/mcp/src/workspaceStore/treeHead.js` `accessMark`), which moves when
what this reader may see is decided differently: a share taken back, a note or
folder made private, a note moved somewhere fewer may read, a group left or
deleted. A save, and a change to what other people may see, leave it alone.
The access half also covers a secret the object keeps to itself
(`ws_tree_mark`): it is made from names the reader may not see, and a plain
digest would let them test a guess at one.

- **The access half moved:** the workspace on screen is listed at once, any
  other at once or within `PROMPT_FLOOR_MS`, a minute, of its last such
  listing. The listing is metadata alone, so it never waits behind a download,
  and it removes the lost notes. One that fails, or comes while offline, is
  asked again every minute until one succeeds; a pass made for another reason
  does not cancel it, since that pass may fail too.
- **A download saves only what the newest listing still names**
  (`putMirroredNotes` `listedOnly`), whether it is a pass's or an open project
  folder's. One that had read a lost note just before would otherwise put it
  back, and a catch-up from the change log would never name it again.
- **A listing that downloads nothing leaves the text it names owed**
  (`leavingOwed`). It does not take its place in the change log while a note it
  names is missing or old on the device. Otherwise the next pass would start
  after the change, hear of nothing, and leave the old text there for hours.
- **Leaving a group** now reaches the open socket (`accessWatch.js`
  `judgedAgain`) where the object decides members. Before, only the reconnect
  every five minutes showed it. Where the control plane still decides, the
  reconnect does, and the changed half then lists without a further wait.
- **A gateway that does not say** (older than the app, or a workspace its object
  does not serve) sends no second half. The app then keeps the timing it had
  before the five minutes: the tree signal lists at once, a moved head within a
  minute. So the app is safe to ship before the gateway, and gains nothing until
  the gateway is live.
- **The tree signal is not needed for this.** Where Convex's copy has stopped
  (`files.tree-copy-stopped`) no signal is sent for an access change the object
  made; the head comes from the object itself.

Dropping the second half, or putting access changes behind the five-minute
floor, leaves notes on a device for minutes after their owner took them back.
Held by `accessChangeSync.test.ts` (app) and `treeHeadAccess.test.mjs`
(gateway).

Removing the floor brings the six-second walks back; syncing every context on
one context's move makes a quiet workspace pay for a busy one. Held by
`offlineFeedPasses.test.ts`, `nodeFeedSync.test.ts` and
`fileTreeMetadata.test.ts`.
