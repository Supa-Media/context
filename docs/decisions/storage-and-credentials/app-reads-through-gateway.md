# The app's note reads go through the gateway, for everyone (2026-12-02)

Follows [app-saves-through-gateway](./app-saves-through-gateway.md) and the 2026-11-06 rule that a note's body does not
pass through the control plane even in transit ([no-convex-for-notes](./no-convex-for-notes.md)).

## Why now

The Convex usage read for the cycle ending 2026-12-12 put `files.runFileOperation` at 91.3 of 95.8 GB of egress, and
the team about $54.83 over its plan. The app's reads outside the editor (`files.readNote`) and every batch read
(`files.readNotes`: the offline copy, folder Lists, the console's own batches) still ran through that action for
everyone but staff: each one reached the workspace object through the door, ran the editing-history engine there over
the network, and carried the bodies through Convex. Signed off by Steve Jobs and Architect on 2026-12-02 as PR 1 of the
Convex overage cut.

## What changed

- **`POST /files/read-many`** (`apps/mcp/src/live/noteReadManyRoute.js`): up to 50 paths, each judged as one
  `/files/read` is (`readOneInObject` in `noteReadRoute.js`): the session's scope and names over the held rules first,
  then the row looked up for every reader, then the object asked for the words of a note that passed. Nothing is
  started or counted: these are copies, not opens. `plain` answers the Markdown as stored.
- **Held back and missing are one answer, `not_served`**, at one cost (the same calls to the object), and the app asks
  `files.readNotes` for those paths alone. So are a picture, a Tex note and a row gone on the way. A workspace the
  object cannot answer for is 409 `not_object`, and the whole batch goes to Convex as before.
- **Bounded** (Architect's conditions): 50 paths and a request-size cap; at most 8 MB of words an answer, the rest
  `deferred` for the app to ask again (the first note always goes); at most 120 batches a minute per grant in an
  isolate, then 429, which the app treats as a dropped connection rather than a Convex batch; one log line of counts.
- **`files.app-reads-in-objects` is launched**: the flag is deleted and `useReadNote` and `useReadNotes` are
  gateway-first for every person. Rollback is one revert.

## No read goes to Convex (2026-12-31)

Dev2, 2026-12-30: "take an Axe to convex except for auth ... we dont even need to fall back to convex". Convex's
`files.readNote` and `files.readNotes` are deleted, and the app has no second reader.

- **What the object's one call leaves, the gateway reads from the request's own store**
  (`apps/mcp/src/live/storedNoteRead.js`): a sheet or another file opened as text, a Tex note, a workspace whose object
  does not serve it yet and, for an open alone, a renamed note's old address. The address is followed only after it has
  missed, and the reader is judged again where it lands.
- **A note held back and one that is missing are both 404 `not_found`** (in a batch, a `FILE_NOT_FOUND` error), at one
  cost. 409 `not_object` is gone from both routes.
- **A grant the app cannot mint is that failure**: a network error opens the device's copy, a person who is not a
  member is told so. A grant the gateway refuses twice is `STORAGE_UNSAFE`, which never closes an open note.
- **A person's open of a Shopify source's sheet** is logged by the gateway under `.context/sheet-opens/`.
- **A lookup that fails is 503 `unavailable`, never "missing"**: the app drops its copy of a missing note, so a busy
  object must not read as one. In the app that is `STORAGE_UNSAFE` for one note, which keeps it open and asks again, and a
  network error for a batch, as a 429 and a spent grant allowance are.
- **A person who is not a member of the pinned workspace** (`@context-lc`) reads it with their own workspace's grant and
  its name in the address (`pinnedReach.ts`): a grant is minted for members alone, and the gateway already reaches the
  pin for every connection. The slug selects; the gateway's rules still judge the reader.
- **Accepted costs.** An app from before this asked Convex again on a 404. That function is gone, so it shows the
  device's own copy, or a plain error, until it updates; while a deploy is half out, sheets, Tex notes and old addresses
  fail for a few minutes. A held-back note sitting at an address another note moved from answers as missing where a
  vacant address would forward: that it exists can be inferred, never its name or words, as with `read_note`.

Putting a second reader back is how the app once closed a note under the person typing in it
([collaboration](../collaboration.md)). The checks are the cases named below, and "a renamed note's old address opens it
where it is now, and only for a reader who may see it there".

## No listing goes to Convex (2026-12-31)

`files.listFiles`, `files.syncManifest`, `files.notePaths`, `nodesListing.listFolder`, `nodesFeed` and
`treeChanges` are deleted. The sidebar, folder pages, link targets, the offline copy and exports list through the
gateway's `/files/tree`, and nothing else.

- **Those functions read Convex's tree rows, which stopped changing on 2026-12-26** for every workspace on its object.
  A fallback was a stale tree and stale access, never a safe one. "Download as folders" was filtering its notes and
  writing `access.md` from those rows; both now come from the object (`ws.share.settings`,
  `lib/filesFns/exportAccess.ts`).
- **A list that cannot be read is said to be unread.** A busy answer is `STORAGE_UNSAFE`, as for a note: the sidebar
  keeps what is drawn, the folder is asked again for about fifteen seconds and a whole walk every minute. An export stops
  rather than leave notes out.
- **`access.md` waits for a change that is still landing** (`marks.js`), and fails rather than name what was just hidden.

The checks: `apps/mcp/test/treeManifestRoute.test.mjs`, `apps/mcp/test/shareReads.test.mjs`,
`apps/convex/__tests__/exportAccess.test.ts` and `apps/mobile/__tests__/workspaceExport.test.ts`.

## What a "simplification" would cost

Reading the batch with `start: true` starts an editing history for every note the offline copy touches. Answering a
held-back note differently from a missing one, or skipping the row lookup for it, tells a reader which notes exist that
they may not open. Falling back to Convex on a 429 moves the load straight back onto the bill.

The checks: `apps/mcp/test/noteReadRoute.test.mjs` (the read-many cases, sabotage-tested) and
`apps/mobile/__tests__/useReadNote.test.ts` ("a batch").
