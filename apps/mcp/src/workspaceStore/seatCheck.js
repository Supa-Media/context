/**
 * The delegate seat, checked inside the workspace object (SUPA-194; `tools/notes/personSeat.js`): a save that changes
 * `delegate:` or `dead_letter:` on a person card's path, whatever its `kind:` says, (`<areas>/people/<handle>.md`) is refused here unless
 * the writer is that person, so no door onto the note (a tool, the app's save, the live editor's commits) can skip it.
 * Bug Basher's QA of context#662 (Dec 9) found the live editor's `/collaboration` commit held by nothing.
 *
 * Who is writing is the call's `writer.handle`, which the gateway takes from the authenticated session
 * (`store/workspaceRouting.js`), never from what the request asked to write. A bot's helper is never the person. A
 * change with no writer fails closed. Only while `CONTEXT_DELEGATE_SEAT` is on for the card's person; any other save
 * reads nothing more.
 */

import mailRoles from "../../../../packages/shared/src/mailRoles.cjs";
import { noteProperties } from "../lists/properties.js";

const { seatOn } = mailRoles;

export const SEAT_READ_ONLY = "SEAT_READ_ONLY";

/** The object's refusal of a new note at a person card's path, thrown by the gateway's create (`store/workspaceRouting.js`). */
export class SeatReadOnly extends Error {
  constructor(message) {
    super(typeof message === "string" && message !== "" ? message : "refused: only a person may change their own delegate seat. Nothing was written.");
    this.name = "SeatReadOnly";
    this.code = SEAT_READ_ONLY;
  }
}
const FIELDS = ["delegate", "dead_letter"];

const value = (text, field) => {
  const said = noteProperties(typeof text === "string" ? text : "")[field];
  if (said === undefined || said === null) return "";
  return typeof said === "string" ? said.trim() : JSON.stringify(said);
};

/** `@handle` whose person card `path` is under `root`, or null. */
function cardHandle(root, path) {
  const prefix = `${String(root ?? "").replace(/\/+$/, "")}/people/`;
  if (typeof root !== "string" || root === "" || typeof path !== "string" || !path.toLowerCase().startsWith(prefix.toLowerCase())) return null;
  const match = /^([a-z0-9][a-z0-9._-]{0,63})\.md$/i.exec(path.slice(prefix.length));
  return match === null ? null : `@${match[1].toLowerCase()}`;
}

/**
 * Null when the save from `stored` (null for a new note) to `next` at `path` may go, else `{code: SEAT_READ_ONLY,
 * message}`. `setting` is `CONTEXT_DELEGATE_SEAT`; `root` the workspace's areas folder.
 */
export function seatRefusedHere({ setting, root, path, stored, next, writer }) {
  if (typeof next !== "string" || typeof path !== "string" || !/\/people\/[^/]+\.md$/i.test(path)) return null;
  const owner = cardHandle(root, path);
  if (owner === null || !seatOn(setting, owner)) return null;
  // Every note at a person's card path is guarded, whatever its `kind:` says: dropping the kind line, changing the seat
  // and putting it back was three saves each allowed (Bug Basher, #662 re-QA).
  const changed = FIELDS.filter((field) => value(next, field) !== value(stored ?? "", field));
  if (changed.length === 0) return null;
  const handle = writer && typeof writer === "object" && writer.helper !== true && typeof writer.handle === "string" ? writer.handle.trim().toLowerCase().replace(/^@*/, "@") : null;
  if (handle === owner) return null;
  return {
    code: SEAT_READ_ONLY,
    message: `refused: ${changed.join(" and ")} on ${path} ${changed.length === 1 ? "says" : "say"} who ${owner}'s executive assistant and missed-asks bot are, and only ${owner} may change it. Leave ${changed.length === 1 ? "that line" : "those lines"} as ${changed.length === 1 ? "it is" : "they are"}, then try again. Nothing was written.`,
  };
}
