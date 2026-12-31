/** What the app's live folder listing left behind. The app lists through the gateway (`docs/decisions/storage-and-credentials/app-reads-through-gateway.md`, SUPA-93). */

import { v } from "convex/values";
import { query } from "../_generated/server";

/** What app tabs opened before 2026-12-31 still ask. `null` leaves their tree to its socket; delete in the next release. */
export const listFolder = query({
  args: { workspaceId: v.id("workspaces"), path: v.string() },
  returns: v.null(),
  handler: () => null,
});
