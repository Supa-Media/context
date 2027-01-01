/**
 * Stands before `functions/lib/accessHandOff/heldGrants.ts` in the tests (`vitest.config.ts`, `object-stand-in`).
 *
 * Everybody's connections are decided in their own object, which is the only thing that answers a token. A test that
 * names no gateway has no objects, so there a person whose record says nothing is taken to be on theirs, which keeps
 * whatever it is given (`door.helpers.ts`, which says how a test turns this off). A record that says where a person is,
 * or a gateway, is believed.
 */
import type * as Real from "../../functions/lib/accessHandOff/heldGrants";
// @ts-expect-error `?real` names the same module, past the stand-in.
import * as past from "../../functions/lib/accessHandOff/heldGrants.ts?real";
import { objectsStandIn } from "./door.helpers";

const real = past as typeof Real;

export const personHome: typeof Real.personHome = async (ctx, userId) => {
  const home = await real.personHome(ctx, userId);
  if (home === null || home.access !== "convex" || !objectsStandIn()) return home;
  const record = await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", home.personalWorkspaceId)).unique();
  return record?.personAccess === undefined ? { ...home, access: "object" } : home;
};

export const objectHolding: typeof Real.objectHolding = real.objectHolding;
