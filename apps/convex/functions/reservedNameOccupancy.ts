/**
 * Whether anybody already holds one of the names Clean URLs reserves (SUPA-233, `CLEAN_URL_RESERVED_NAMES` in
 * `lib/names.ts`).
 *
 * Reserving a name stops new claims. A claim made before the reservation keeps resolving for its members
 * (`resolveMyName`), but its holder could no longer be found at `/<name>` once Clean URLs is on, because the router
 * serves the app's own page there. So before the flag goes on, this says, for each reserved name, whether a claim
 * exists and of which kind (user, workspace or group). Never an id, a display name or a member: it is run from the
 * `Reserved names occupancy` workflow, whose log is public, and whether a name is held is already what
 * `checkNameAvailable` answers to anyone signed in.
 */

import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { CLEAN_URL_RESERVED_NAMES } from "./lib/names";

export const run = internalQuery({
  args: {},
  returns: v.object({
    checked: v.number(),
    held: v.number(),
    names: v.array(
      v.object({
        name: v.string(),
        kind: v.union(v.null(), v.literal("user"), v.literal("workspace"), v.literal("group")),
      }),
    ),
  }),
  handler: async (ctx) => {
    const names: { name: string; kind: "user" | "workspace" | "group" | null }[] = [];
    for (const name of CLEAN_URL_RESERVED_NAMES) {
      const claim = await ctx.db
        .query("names")
        .withIndex("by_name", (q) => q.eq("name", name))
        .first();
      names.push({ name, kind: claim === null ? null : claim.kind });
    }
    return {
      checked: names.length,
      held: names.filter((entry) => entry.kind !== null).length,
      names,
    };
  },
});
