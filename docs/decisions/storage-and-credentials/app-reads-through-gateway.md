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

## What a "simplification" would cost

Reading the batch with `start: true` starts an editing history for every note the offline copy touches. Answering a
held-back note differently from a missing one, or skipping the row lookup for it, tells a reader which notes exist that
they may not open. Falling back to Convex on a 429 moves the load straight back onto the bill.

The checks: `apps/mcp/test/noteReadRoute.test.mjs` (the read-many cases, sabotage-tested) and
`apps/mobile/__tests__/useReadNote.test.ts` ("a batch").
