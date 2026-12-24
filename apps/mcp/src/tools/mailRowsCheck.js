/**
 * `manage mail_archive { rows: "status" | "check", cursor? }`: how far Agent Mail's rows are filled in this
 * workspace, and the rows compared with what the notes say (SUPA-292, `workspaceStore/mailRows/writer.js` `status`
 * and `check`). Owner only, reads no note through the gateway and writes nothing.
 *
 * The rows are launched on only when the fill says `filled: true` and every page of the check says `differ: 0`:
 * this is the one way to ask, for a person's AI client and for the join.
 */

import { toolError, toolText } from "./results.js";
import { objectReader } from "../store/objectLookup.js";
import { mailRowsOn } from "../workspaceStore/mailRows/switch.js";

export const ROWS_ASKS = Object.freeze(["status", "check"]);
const MAX_CURSOR = 512;

const NOT_YOURS = "Only an owner can check a workspace's mail rows, from their own connection. Nothing was read.";
const ownerOf = (store, scope) => scope === "private" && store?.actor?.role === "owner" && store.actor.groupChat !== true;

/** What is wrong with the arguments, or null. */
export function rowsArgsProblem(args) {
  const extra = Object.keys(args).find((key) => key !== "rows" && key !== "cursor");
  if (extra) return `mail_archive with rows takes rows and cursor only, not ${extra}.`;
  if (!ROWS_ASKS.includes(args.rows)) return 'rows is "status" (how far the fill is) or "check" (rows compared with the notes, a page at a time).';
  if (args.cursor !== undefined && (args.rows !== "check" || typeof args.cursor !== "string" || args.cursor === "" || args.cursor.length > MAX_CURSOR)) return "cursor is the next value a check answered, passed back to check.";
  return null;
}

export async function toolMailRows(store, scope, args, { reader = objectReader } = {}) {
  const problem = rowsArgsProblem(args);
  if (problem) return toolError(problem);
  if (!ownerOf(store, scope)) return toolError(NOT_YOURS);
  if (!mailRowsOn(store?.env)) return toolText("Agent Mail's rows are off here: nothing is kept and nothing was read.\n\n" + JSON.stringify({ served: false, on: false }, null, 2));
  const read = reader(store?.objectReading ?? {});
  const ask = read?.client?.mailRows?.[args.rows];
  if (typeof ask !== "function") return toolError("Not run: this workspace's notes have not moved into its workspace object yet, or it could not be read just now. Nothing was changed.");
  const answer = await ask({ ...(args.cursor === undefined ? {} : { cursor: args.cursor }), ...read.judged }).catch(() => null);
  if (answer === null || read.settledBehind(answer) || answer.served !== true) return toolError("Not run: the workspace object could not answer just now. Nothing was changed. Ask again in a moment.");
  if (answer.ok !== true) return toolError(NOT_YOURS);
  const { served: _served, ok: _ok, behind: _behind, ...rest } = answer;
  const head =
    args.rows === "status"
      ? rest.filled === true
        ? `The fill is finished: ${rest.notes} mail notes, ${rest.threads} threads, ${rest.messages} messages${rest.failed ? `, ${rest.failed} notes failing` : ""}.`
        : `The fill is still running: ${rest.notes} mail notes so far.`
      : `${rest.differ === 0 ? "No difference" : `${rest.differ} differ`} in this page${rest.next ? "; pass next as cursor for the following page" : "; this was the last page"}.`;
  return toolText(`${head}\n\n${JSON.stringify(rest, null, 2)}`);
}
