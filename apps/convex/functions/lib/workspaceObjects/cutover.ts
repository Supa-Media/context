import type { Doc } from "../../../_generated/dataModel";
import type { NotesHome } from "../../workspaceObjectsRows";

/** How recent a clean parity check must be for a workspace to be read from its object. */
const PARITY_FRESH_MS = 60 * 60 * 1000;

/** A decision without a switch, or null if both sides can proceed. */
export function cutoverDecision(record: Doc<"workspaceObjectHomes"> | null, home: NotesHome, force: boolean) {
  // Convex keeps no copy of a workspace on its object, so nothing takes over from it, forced or not. Re-selecting the
  // same object must not merge the rows left in Convex.
  if (record?.home === "object") return home === "object" ? { ok: true } : { ok: false, reason: "TREE_RECOVERY_REQUIRED" };
  if (home === "object" && !force) {
    const parity = record?.parity;
    if (record?.backfilledAt === undefined) return { ok: false, reason: "NOT_BACKFILLED" };
    if (parity === undefined || Date.now() - parity.at > PARITY_FRESH_MS) return { ok: false, reason: "PARITY_STALE" };
    const clean =
      parity.bodies.missingInObject + parity.bodies.extraInObject + parity.bodies.differ + parity.visibility.differ === 0 &&
      parity.rows.match &&
      parity.rules.match;
    if (!clean) return { ok: false, reason: "PARITY_DIFFERS" };
  }
  return null;
}
