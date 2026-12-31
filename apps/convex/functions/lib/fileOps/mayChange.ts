/**
 * Whether a caller may change what stands at `path`, or make something there: they see it, and where it is held to the
 * people named on it, they were named to edit it, whatever their role. The gateway's save routes ask the same
 * (`apps/mcp/src/privacy/noteEdit.js`), with the same words for somebody who may only view.
 */

import { namedForChange } from "../../../../mcp/src/privacy/rowAccess.js";
import type { Clearance } from "../clearance";
import { canSee, effectiveVisibility } from "../privacy";
import { FileOpError, notFound } from "./errors";
import type { PrivacyState } from "./privacyState";

type Rules = Pick<PrivacyState, "rules" | "overrides">;

/** Whether what `path` is held to names people, and this caller only to view. Says nothing of whether they see it. */
export function namedToViewOnly(path: string, { scope, names }: Clearance, { rules, overrides }: Rules): boolean {
  return !namedForChange(effectiveVisibility(path, rules, overrides), scope, names);
}

export function assertMayChange(path: string, clearance: Clearance, state: Rules): void {
  if (!canSee(path, clearance.scope, state.rules, state.overrides, clearance.names)) throw notFound();
  if (namedToViewOnly(path, clearance, state)) {
    throw new FileOpError("VIEW_ONLY", "You can view this note, but you can't change it. Ask its owner for edit access.");
  }
}
