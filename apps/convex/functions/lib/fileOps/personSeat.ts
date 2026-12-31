/**
 * The delegate seat, checked on the control plane's save (`apps/mcp/src/workspaceStore/seatCheck.js`, SUPA-194):
 * a write that changes `delegate:` or `dead_letter:` on a person card's path, whatever its `kind:` says, is refused
 * unless the writer is that person. The gateway's save, the workspace object and the tools check the same rule; the
 * control plane's `files.writeNote` is still a live door for old app builds, fallback saves and direct callers, and
 * used to write the change with no seat guard at all (Sensitive review of #2899).
 *
 * The worker holds `CONTEXT_DELEGATE_SEAT`; this deployment does not, so the guard fails closed ("on") here: only
 * the card's own person may move a seat through the control plane, whatever the gateway's rollout switch says. The
 * root is every folder before `/people/<handle>.md`: the control plane keeps no reliable copy of the workspace's
 * areas-root fact, so it guards every person-card-shaped path rather than miss a renamed Areas folder.
 */

import { seatRefusedHere } from "../../../../mcp/src/workspaceStore/seatCheck.js";
import { FileOpError } from "./errors";

const PERSON_CARD = /^(.+)\/people\/[^/]+\.md$/i;

/** Throws `SEAT_READ_ONLY` when `actorName` may not make this save. `stored` is null for a new note. */
export function assertSeatAllows(options: {
  path: string;
  stored: string | null;
  next: string;
  actorName: string | null | undefined;
}): void {
  const match = PERSON_CARD.exec(options.path);
  if (match === null) return;
  const refusal = seatRefusedHere({
    setting: "on",
    root: match[1],
    path: options.path,
    stored: options.stored,
    next: options.next,
    writer: typeof options.actorName === "string" && options.actorName.trim() !== "" ? { handle: options.actorName } : null,
  });
  if (refusal !== null) throw new FileOpError("SEAT_READ_ONLY", refusal.message);
}
