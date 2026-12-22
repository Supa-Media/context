# Archive, delete and move happen on the press, and say only what went wrong

Asked for by Sayo, 2026-12-14 and 2026-12-15, after recording the console with "That note is not there any more.", a raw path from a clash, a stack of "Moving X to @…" lines and "Link copied." standing above a note.

- **The row goes on the press.** One row, several, or a move into another workspace: the tree drops it before the bucket answers (`useOnlineMoves`, `drawRemoval`), a fresh listing that still has it does not bring it back, and a refusal does. A move into another workspace keeps its row off the tree until the move finishes, on every device and after a reload or a Try again, and puts it back if it fails or leaves something behind.
- **A clash resolves itself.** A move, paste, drop or restore onto a name that is taken lands as `plan-2` (`packages/shared/src/freeName.cjs`), and for one note moved, pasted or restored the line that fades says "as plan-2". Nothing is ever overwritten and nothing is merged. This replaces the older rule that a move refuses rather than renames. A **rename** to a taken name is still refused, because there the name is what was asked for, and so is a move an AI client asks for through the gateway, because it named the exact path.
- **A note that had already gone is what was asked for.** `FILE_NOT_FOUND` for a row being taken away lists its folder again and says nothing, unless the folder still has it.
- **What stays on screen needs the person.** The notice above a note is for a refusal, or for what only partly happened. What was done fades by itself, with Undo where there is one. A copied link says nothing, and neither does a move under way or one that finished.
- **Names, never paths**, in anything said about a row.

What a reversal would cost: a row that stands there for seconds after it was archived gets archived twice, and the second answer is the error above. `rowsLeaveAtOnce.test.ts`, `runOperation.test.ts`, `contextMoveBrowser.test.ts`, `contextMoveNotice.test.ts` and `fileEditor/paths.test.ts` in `apps/mobile`, and `contextMoveKeyed.test.ts` in `apps/convex`, fail.
