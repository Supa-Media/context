# Paths are built on read; a move is one row change

## The tree is parent pointers, and note files need not work outside Context

*Decided by the owner, 2026-10-25* ("The files do not need to work outside of
context ... editing, changing the name of a folder with a million items in it,
should be one row change ... Moving all of a project into another folder
should be one row change, changing the parent of a row"; "make sure you are
able to properly backfill or make this migration").

**Why.** [Notes by id](./notes-by-id.md) moved note bodies to
`notes/<noteId>.md`, so a move stopped copying bytes, but three things were
still filed by path and followed every note a move touched: each tree row's
stored `path`, each note's collaboration head, and the path text of links in
other notes. A folder move rewrote all three for every note beneath it, so it
was paged (`ROW_MOVE_MAX`), capped (`COLLABORATION_RENAME_MAX`), and slow
enough for an agent's move to time out.

**What it is.**

- A row's identity is its id; its place is its parent and its name. A path is
  computed from the rows when something is read (an agent, a person, an
  export) and never stored as the truth. Renaming or moving a folder of any
  size changes that folder's row and nothing else.
- Everything that points at a note points at its note id: editing history,
  links, pins and recents, routines, shares, the change log.
- People and agents are always shown paths, never ids. A link in a note is
  shown with the target's current path, worked out when the note is read.
- **Download as folders** still gives a complete copy with real names, built
  from the rows at the moment of export (non-negotiable 1 is unchanged). What
  is given up is that a bucket's raw keys or a note's raw link text read
  correctly outside Context; nobody may rely on that.

**Where paths come from (2027-01-01).** The [workspace object](./workspace-object-rows.md)
owns the names and access rules from the first storage binding. Only tests use the old
Convex tree helpers in `apps/convex/__tests__/standIn/`. The test setting
`CONTEXT_TREE_PATHS=built` exercises parent-based paths in those fixtures.

What a "simplification" would cost: storing any path as truth again brings
back a write per descendant on every folder move, and a cap on how big a
folder may be before its move is paged or refused.

## Editing history is filed by note id

*Stage 1, built 2026-10-25* (`packages/collaboration/src/address.js`).

- In a keyed workspace a note's collaboration head is
  `.context/collaboration/v1/heads/notes/<noteId>.json`. The engine asks the
  store for the note id of the row at a path (`noteIdAt`), once per operation
  (`scoped`), and files the head there. A move of the note, or of a folder
  above it, leaves the head where it is: nothing is carried, and the
  document is found at whatever name the note has. A head filed by id is read
  at the note's current name; the state's own `path` is then informational,
  and validation does not compare it (`byNote`).
- Where the store can name no id (no row, plumbing, a trash location, a store
  with no id layer) the head is the path's, as before, so trash and restore of
  a path-filed head behave exactly as they did.
- **A path head is filed by id on its first read** (`adoptPathHead`): copied
  create-only to the id key, then fenced `moved` with `migrated: true`, so no
  read or move carries it again. A path head made for another note id is never
  taken. An id-less one (made before heads recorded ids) is, and `load.js`
  proves it is this note's (`adoptUnstampedHead`) before using it.
- **The backfill** (`fileHeadsByNote`, run per workspace; finished, its job
  removed 2026-12-31) listed the bucket's path heads a page at a time and
  filed each the same way.
- **A document records its note** (`documents/<documentId>/note.json`). An
  editor that typed at the old name before it heard of a move sends its update
  there with its document id; the collaboration route finds that note's
  current name (`pathOfNoteId`) and commits there,
  judged by `canSee` like any destination. A name the member cannot see is a
  404, as a hidden moved head always was.
- **The move carry is now one read per note, and usually nothing else.** The
  gateway (`moves/keyedCollaboration.js`) and the console
  call `renameDocument` only where the old name still holds a live path head
  (`pathHeadLive`, one read, no lookup). `renameDocument` does nothing when
  both names file to the same head, so a stale name can never fence the note's
  own head. Rooms of a move of up to `ANNOUNCE_MOVES_MAX` notes are told where
  each went; a bigger move's rooms learn it when they reconnect.
- **Emptying the trash** erases a note's id-filed head and history by the id
  in its key (`historyIdsOf`), since its row is gone by then.

**The carry is gone** (2026-10-25, after the backfill reported every keyed
workspace done in production): a move calls no `renameDocument`, and the
gateway only tells the rooms of a small move where their notes went
(`announceMoves`).

What a "simplification" would cost: filing heads by path again makes every
move carry each note's history and strands an offline editor whenever the
carry fails. `packages/collaboration/test/noteHeads.mjs` fails for each part
(the move, the first-read filing, another note's head, the stale-name rename,
the erase, the backfill), `apps/mcp/test/collaborationByNoteId.test.mjs` for
the route's forward and its `canSee`.

## Links follow a move in the background

*Stage 2, built 2026-10-25* (`apps/convex/functions/linkRepairs.ts`,
`functions/lib/nodes/linkRepair.ts`).

- A keyed move queues the files it carried (`linkRepairs`, a page of
  `REPAIR_PAIRS` to an entry) when its rows have moved, and answers. A pass
  takes a workspace's entries oldest first, one pass per workspace at a time
  (a lease on the entry it holds), and runs each through the credential
  barrier as the `repairLinks` operation: the console's `rewriteReferences`,
  reading only the notes the link facts name. An entry that fails waits for
  the half-hourly cron; after `REPAIR_ATTEMPTS` it is dropped, and the
  forwarding ledger the move wrote keeps sending old links on, as it does
  until the pass lands.
- **A note that could not be read or saved keeps its entry waiting**
  (2026-12-22). The rewrite used to skip it and the entry was finished, so its
  links were never tried again. Now the entry remembers those notes (`only`)
  and its next pass takes them alone. Never the whole entry again: a moved
  note's relative links are read as written from its old place, so a second
  rewrite of one already done would point them somewhere else.
- **An AI client's move follows only the links to the files** (`inbound`,
  2026-12-24, SUPA-346). Its notes move one at a time, an entry each, and more
  moves can land before a pass runs. Nothing records which folder a note's text
  was written in, or where the note stood when a queued move was made, so every
  rule that read a moved note's relative links named a wrong note for some order
  of moves (four reviews of #1539). So an `inbound` pass has one rule,
  `movedNotes` in `fileOps/references.ts`: in a note that has moved, by this
  entry, by the forwarding ledger or by a move still queued (`claim` hands
  the pass both ends of each), a relative link keeps its text. That is what these moves did before. In a note that never
  moved a relative link follows, and is written as a path from the root: kept
  relative, it would break when the note holding it moved next, as linked notes
  moved one by one do. Paths from the root and bare names follow
  anywhere. A link is only written if it reads back as its note among every name
  after the move: a bare name another note also has becomes the path from the
  root, and a link whose new path has no spelling (a wikilink to `C# notes`, a
  top folder called `Q1: plans`) keeps its text. The app's own moves, and folders past `ROW_MOVE_MAX` rows, still read a moved
  note from its old place, and still have that weakness.
  `inboundLinks.test.ts` runs random moves and passes against the rule.
- **With `CONTEXT_MOVE_LOG` on, no folder is guessed** (2026-12-24, SUPA-378): the workspace's object logs every move,
  and a pass follows each link by it, in moved notes and big folders too
  ([moved-note-links](./moved-note-links.md)). The two rules above then hold only for a workspace not served from its
  object, and go with the switch.
- **A pass looks up what it needs** (2026-12-26, SUPA-476). It used to list
  every file in the workspace, to know whether a bare name could mean another
  note, and to open every front note when one moved, in case its `area:` line
  named the folder. On 2026-12-26 one busy workspace's moves opened 43,000
  notes in fifty minutes and quadrupled its file listings. Now the workspace
  object answers all of it in one ask, `moveLinks`
  (`apps/mcp/src/workspaceStore/moveLinks.js`): the notes linking to what
  moved, the notes whose name a bare link could read as one that moved, and
  the notes whose `area:` or `works_in` names a folder that moved, each from
  an index. Only names that moved, old or new, matter: a bare link to any
  other note is left as it is. The answers are supersets and the pass judges
  each path and reads each note as before. Where the object cannot be sure
  (its facts are behind, a name SQLite cannot fold, too many names, a
  workspace not on its object) it says so and the pass lists.
- **Why not paths filled in on read.** That was the first plan for this
  stage. A note's text is a collaboration document that every editor, the
  search index, the website and the export all read; showing other text than
  it holds means every one of them learning to rewrite, and an editor typing
  over text it was never sent. A rewrite in the note itself, behind the move,
  keeps one text for everyone. What a move costs is unchanged by it, which is
  what the owner asked for: the move is the rows.
- **The pass runs as the owner,** so a private note's link follows too, which
  a member's move never reached. Nothing about what was rewritten goes back to
  the person who moved, so the count is no inference channel. A link is never
  pointed at a name narrower than its own note (`reachableRenames` in
  `fileOps/references.ts`, the gateway's rule): a `team` note's link to a note
  moved into a private folder keeps its old name.
- Before this a move in the app did not rewrite links at all (the console's
  `rewriteReferences` was no longer called), and a move through the gateway
  rewrote them in the request, the read of every note that could hold one.
  Both now go through the queue. There is nothing new stored to backfill;
  links an earlier app move left stale still forward to where the note went.

What a "simplification" would cost: rewriting links in the request again
makes a move's time grow with the notes that point into it, and an agent's
move time out. `apps/convex/__tests__/nodes/linkRepair.test.ts` fails for the
queueing, the narrowing rule, the notes left for the next pass, and the queue's
lease and attempts, `inboundLinks.test.ts` for a looked-up pass that lists,
`apps/mcp/test/moveLinks.test.mjs` for a lookup that answers short, and
`apps/mcp/test/keyedFolderMove.test.mjs` for a gateway move writing a note.

## A folder move is one row change

*Stage 4c, built 2026-10-25, for the control plane's rows; since 2026-12-31 only the workspace object moves rows
([object-row-writes](./object-row-writes.md))).*

- On built paths a move patches the moved row's parent and name and writes no
  row beneath it, in one transaction, whatever the folder holds: no cap, no
  pages, no move in flight. Only the root's name can be taken at the
  destination, since everything beneath keeps its name beneath it.

What a "simplification" would cost: reading every row of a big folder again
brings back a move whose time grows with the folder, which is what the owner
asked to be rid of.
