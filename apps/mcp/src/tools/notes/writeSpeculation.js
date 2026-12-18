/**
 * Whether a save of a new note may leave its find and name checks to the workspace object's create (`write.js`
 * `toolWriteNote`): one trip where two were. Moved out of `write.js` unchanged.
 */
import { normalizeVisibility } from "../../notes/format.js";

/** The `share` values that mint a link; anything else publishes nothing. */
export const SHARE_REQUESTS = new Set(["members", "anyone", "collect"]);

/** Whether this save of a new note may leave its checks to the object (see `toolWriteNote`): nothing it does before
 * its put may need them, and nothing it does before its put may change anything. */
export function mayLeaveChecks(store, scope, path, args, options) {
  if (scope !== "private" || args.expected_etag !== undefined || options.mustCreate || store.createsChecked !== true) return false;
  if (path.split("/").length < 2 || path.split("/")[0] === "tex") return false;
  const asked = normalizeVisibility(args.visibility);
  if (asked && asked !== "private") return false;
  if (SHARE_REQUESTS.has(args.share) || (Array.isArray(args.images) && args.images.length > 0)) return false;
  // Its folders make it private already, so no tier is written before the put (`rowAccess.inherits`).
  return store.rowAccess?.inherits?.(path, "private") === true;
}

