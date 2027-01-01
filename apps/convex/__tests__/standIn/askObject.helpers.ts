/** Stands before `functions/lib/chatHomes/askObject.ts` in the tests (`vitest.config.ts`, `object-stand-in`). */
import type * as Real from "../../functions/lib/chatHomes/askObject";
// @ts-expect-error `?real` names the same module, past the stand-in.
import * as past from "../../functions/lib/chatHomes/askObject.ts?real";
import { internal } from "../../_generated/api";
import { homeIsObject } from "./home.helpers";

const real = past as typeof Real;

export const askHome: typeof Real.askHome = async (ctx, ask) => {
  if (await homeIsObject(ctx, ask.pinned)) return await real.askHome(ctx, ask);
  const { pinned, words, people, folders, actor } = ask;
  return { ok: true, noteId: await ctx.runMutation(internal.functions.testAccess.standHome, { pinned, words, people, folders, actor: actor.userId }) };
};
