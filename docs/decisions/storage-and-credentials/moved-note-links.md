# Links follow a note that moves, by a log of moves (2026-12-24)

Built for SUPA-378, behind `CONTEXT_MOVE_LOG`. An AI client's move left a moved note's own relative links as they were
written, so a note moved to another folder lost them; the app's moves guessed which folder those links were written in,
and named a wrong note for some orders of moves ([paths-on-read](./paths-on-read.md#links-follow-a-move-in-the-background)).
Four reviews of #1539 each found one more such order. Nothing recorded where a note stood when a link in it was written.
Now something does.

## What it does

- **Each workspace object logs every change of place, in order** (`apps/mcp/src/workspaceStore/moveLog.js`): one
  numbered row for a move, however many notes it carried. The object's own moves write theirs in the move's transaction.
  A push from the control plane says only where rows are now, so the object works out the rows for it as it lands.
- **Each link is known by the number it was written at** (`linkNumbers.js`). A note's links share its save's number;
  only the ones that differ are kept. A save numbers the links it adds before the old text goes, in
  the same all-or-nothing step as the text's rows (`texStore/objects.js` `together`): a save that fails halfway changes neither.
- **A link is read by replay** (`apps/mcp/src/moves/linkReplay.js`): step the note back to where it stood at the link's
  number, read the link there, and follow that path forward to today. One module, pure, used by the control plane's
  repair and by the object.
- **The queued repair asks the object** (`apps/convex/functions/lib/nodes/movedLinks.ts`, inside the `repairLinks`
  operation of `paths-on-read.md`): one answer holds the log and everything kept of a page of notes. A link that no
  longer opens its note is rewritten as a path from the root. The replay runs outside the object.
- **The link index reads a carried note again** (`facts.js`): a relative link names other notes from its new place, and
  the next move of one of those has to find it. Only while the log is kept. Without it, the place a link was read at is
  how the older repair finds the note.
- **Bare names keep their old rule**, new name for old (`movedNames.ts`), since a name is no path. Each renamed note is
  first followed through the log to where it is now, and dropped where that cannot be told.

## The rules, and what each would cost

1. **A link nobody can tell is left alone, for good.** That is a mark, and it goes only when the text does. Marked: a
   relative link in a note that moved before the log began (the forwarding ledger and the mirror's waiting moves say
   which; with no ledger, every note), and one whose replay meets a row marked lost.
2. **A move the log cannot take still happens.** It is written as a lost row and a count that never goes back. A repair
   that read an older count may not save.
3. **The log is emptied whole or not at all,** never inside a move. Normally that is when a repair finds nothing behind
   the newest number and nothing is on its way to or from the control plane. After a week, 10,000 moves, or a repair
   dropped after its tries, the object does it alone: what still waits is marked, everything else counts as written now.
   A log cut in part would read as if the missing moves never happened.
4. **A repair saves only what it read.** The save is refused if the text, a mark, the log's start or the lost count has
   changed. A move made meanwhile is allowed: the save keeps the number the repair read, so that move is still ahead.
5. **An app's move is heard late.** Between its mark and its push, new links are left alone. A push onto a name still in
   use, or a whole copy of the rows, is lost unless its moves can be put in a safe order.
6. **Numbering never fails a save.** If it cannot be done the note's links are marked. Target: at most 25 ms more for a
   200 KB note and 150 ms for a 4 MB note.
7. **The trash is a place.** A link to a note in the trash keeps its text and remembers the note's place there, so a
   restore, even to another folder, is followed; if the note is erased the link is marked.
8. **No reader learns where a private note went.** The repair judges it when it picks the link, and the object judges it
   again, by the rules it holds, at the save. So a note the control plane restores from the trash, which comes back
   private ([notes-by-id](./notes-by-id.md)), is not followed from a team note, whichever of the two moves, until its
   owner opens it. Opened only after such a move, those links stay as they are (rule 1). The visibility a target had
   when the linking note moved is kept from the move log (and per suffix for notes carried in a moved folder), with
   member-rule visibility changes recorded by rules version (`ws_rule_vis`): a target private at that move is never
   followed by that link later, even after it opens or moves again, while a rule change before the move is judged as
   it stood then.

## Limits

- The object's own emptying (rule 3), and the check for a link added twice, replay inside the object. Both are bounded:
  25 notes a slice, and only the rows that name the link's own folders.
- A workspace whose notes are not served from its object keeps the older repair. So does one whose gateway does not know
  the call yet, as in the minutes between the two halves of a deploy, and a move made before its log began. Any other
  failed answer is tried again.
- A note encrypted when it moved and decrypted later has its links left alone, not counted as written at the decryption.
- A link broken before this is not repaired. The notes already in the archive are a separate step, with its own approval.
- Link texts and paths stay in the object. The control plane stores none, and both log counts only.

## Turning it off

`CONTEXT_MOVE_LOG` set to anything but `on` drops the log's tables, and the repair works as it did before. They hold
nothing a person wrote. Turned on again it starts as at launch (rule 1). The switch goes a week after launch.
Turn the switch off rather than rolling the gateway back alone.

## What fails if it is reversed

`apps/mcp/test/moveLog.test.mjs` (each rule, on a real object), `moveLinksOrders*.test.mjs` (400 random orders),
`apps/convex/__tests__/nodes/movedLinks.test.ts` and `movedLinksOrders*.test.ts` (the same through the queue), and
`movedLinksRules.test.ts` (each rule of the repair, against an object that answers as told).
