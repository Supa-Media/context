/** Stands before `functions/lib/routines/texFacts.ts` in the tests (`vitest.config.ts`, `object-stand-in`). */
import type * as Real from "../../functions/lib/routines/texFacts";
// @ts-expect-error `?real` names the same module, past the stand-in.
import * as past from "../../functions/lib/routines/texFacts.ts?real";
import { homeIsObject } from "./home.helpers";

// @ts-expect-error as above
export * from "../../functions/lib/routines/texFacts.ts?real";
const real = past as typeof Real;
/** Loaded when asked, never kept: each test file loads its own helpers. */
const standIn = () => import("../factsStandIn.helpers");

export const texPropsAt: typeof Real.texPropsAt = async (ctx, workspaceId, notes, options) =>
  (await homeIsObject(ctx, workspaceId)) ? await real.texPropsAt(ctx, workspaceId, notes, options) : await (await standIn()).standInTexProps(ctx, workspaceId, notes);
