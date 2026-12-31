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

export function assertMayChange(path: string, { scope, names }: Clearance, { rules, overrides }: Pick<PrivacyState, "rules" | "overrides">): void {
  if (!canSee(path, scope, rules, overrides, names)) throw notFound();
  if (!namedForChange(effectiveVisibility(path, rules, overrides), scope, names)) {
    throw new FileOpError("VIEW_ONLY", "You can view this note, but you can't change it. Ask its owner for edit access.");
  }
}
