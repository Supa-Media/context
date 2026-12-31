/**
 * What a move into another workspace says, in the quiet line at the foot of the page (`quietLines.ts`).
 *
 * The row leaves the tree on the press (`useContextMoves`), so a move under way and one that finished say nothing
 * (Sayo, 2026-12-14). One that stopped partway is finished by the app, and asks only when it can't
 * (`useUnfinishedMoves`). Two are left to say once:
 *
 *  - **finished with something left behind**, or somebody looks for it in the other workspace;
 *  - **failed having carried nothing**, with Try again.
 *
 * Every line is short and names the item, never its path.
 */
import type { ToastSpec } from "../../design/components/Toast";
import type { ContextMoveProgress } from "./browser";
import { lineName } from "./quietLines";

export function contextMoveLine(move: ContextMoveProgress): Pick<ToastSpec, "icon" | "message"> | null {
  const name = lineName(move.from);
  if (move.status === "failed") {
    return move.objects === 0 ? { icon: "bang", message: `Couldn't move ${name} to ${move.destination}` } : null;
  }
  const { skipped } = move;
  if (move.status !== "complete" || skipped.length === 0) return null;
  const encrypted = skipped.every((entry) => entry.reason === "encrypted");
  const large = skipped.every((entry) => entry.reason === "too_large");
  if (skipped.length === 1) {
    const only = lineName(skipped[0]!.path);
    return { icon: "bang", message: encrypted ? `${only} is encrypted, so it stayed here` : `${only} is too large to move, so it stayed here` };
  }
  const what = encrypted ? "encrypted notes" : large ? "files too large to move" : "encrypted or large files";
  return { icon: "bang", message: `${skipped.length} ${what} stayed in ${name}` };
}
