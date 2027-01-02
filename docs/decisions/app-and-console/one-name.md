# One source for a note's name: the tree

## Names, existence and front matter come only from the Convex tree (decided by the owner, 2026-10-13, restated 2026-10-14)

"The only thing that should be reading from storage directly should be actually
opening and editing a note ... I don't want to see even fallbacks" (2026-10-13),
and on 2026-10-14, after a day of renames and deletes that disagreed with the
sidebar: "literally everything including file name and frontmatter should be
going through the tree, except note content".

So every question about a *name* is asked of the tree (the workspace object's since
2026-12-26): listing a folder, whether something
already sits at a path (rename, move, new note, new folder, duplicate, archive,
trash and restore destinations, name twins), whether a path is a file or a
folder, picking a free name, and a note's front matter. Storage is opened for
a note's body, for the conditional write that makes a change real, and for the
background work that keeps the tree current (sweeps, the mover, search index
builds, export, hand-off, encryption walks, publishing page bodies).

**Why it matters more since the queued moves.** A rename or delete is drawn in
the tree at once and copied in the bucket behind it (`queued-trash.md`,
`storage-move-engine.md`). Anything that asks the bucket for a name during that
window disagrees with what the person sees: on 2026-10-14 naming a note
`kings-20` was refused as "already exists" while the sidebar showed no such
note.

**The bucket still has the last word on a write**, through the conditional
write itself (`onlyIf: { absent: true }`, etag matches). The tree decides what
a person is told before anything is written; the bucket refuses a write that
would overwrite something the tree has not caught up with yet. Never the other
way round, and never a bucket listing to decide the first.

**What a "simplification" would cost.** Reading the bucket "just to be sure"
before a write is the bug this replaces: it is the second source of truth that
the queued moves make wrong for seconds at a time.

## A rename rewrites the heading inside the move

A note's first heading is its name (`quick-create-and-activity-feed.md`). The
console used to rewrite the heading itself after the move answered, as a second
write; by then the editor had moved to the new name and the device's own owed
renames were still running, so two writers rewrote one heading and the
collaborative merge kept both ("kkingsngs-6", 2026-10-14).

The heading step is now part of the move (asked for with `followHeading`), run against the exact version
the move produced: if anything wrote to the note since, the heading is left
alone. The console asks for it only when the note on screen holds no typing the
move must carry. One rule for both sides lives in
`packages/shared/src/linkedHeading.cjs`.

The gateway makes the move and the
heading step (`apps/mcp/src/live/moveFollow.js`, `followHeading` on
`POST /files/move`, 2026-12-30): the text is read before the move, and written
after it only if nothing was saved in between. Until then every rename went to
the control plane for its heading. Once its copy of the tree stopped
(2026-12-26) it had never heard of a note made since, so naming
a new note was refused as "That file does not exist." and it stayed
`untitled-<date>`. A rename that came from the title has its heading already,
and does not ask. What is recorded after the move is judged by the rules the
object left (`rowAccess.replaced`), so a private note's new name is never the team's
to read. Sending renames back to the control plane brings that bug
back; `untitledTitleAdoption.test.ts` ("the object renames it") and
`apps/mcp/test/fileOpsRename.test.mjs` fail.

Tests: `apps/mobile/__tests__/linkedTitleRename.test.ts` (no second heading
write from the console).

## A page shows one header (Seyi, 2027-01-02)

"Its annoying some pages have 2 headers." A note can carry a `title:` property
and open with its own `# heading`. Agents write both, often in slightly
different words, and the page drew the title over the heading unless the two
matched exactly. Now a note that opens with a `# heading` shows that heading
and nothing over it, whatever the title says. Nothing is removed from the file:
the title stays in the properties and still names the note in search. A note that opens
with other words still shows its title, and a different `# heading` further down
is a section. The page drawn before the app starts (`public/note-reader-page.js`)
follows the same rule, so nothing moves when the app takes over.

Going back to "only when they match" brings the second header back;
`frontmatter.test.ts` ("has its header, whatever the stated title says") and
`renameFromHeader.test.ts` ("draws one header") fail.
