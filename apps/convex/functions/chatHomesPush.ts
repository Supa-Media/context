/**
 * Tells the pinned workspace's object every group chat's home whose token this deployment doesn't know yet, and takes
 * the token it answers (`lib/chatHomes/tell.ts`): the chats that had a home before the object made them itself. Run
 * after each deploy (`deploy-convex.yml`); a chat that has its token is left alone, so once all do it does nothing. Until
 * the object answers, such a chat goes on with the token its home was opened by before. A telling that ran out of tries
 * starts again here too.
 *
 * Answers only how many were queued: no words, keys or ids leave.
 */

import { v } from "convex/values";
import { internalMutation } from "./lib/rowWatch/mutations";
import { bookTry, MAX_ATTEMPTS } from "./lib/accessHandOff/tries";
import { liveNodeAt } from "./lib/nodes/paths";
import { HOMES_READ } from "./lib/routines/homes";
import { chatHomePath, homeActor, sealedPin, tellHome } from "./lib/textGroupHome";

/** Between one home's telling and the next, so the object is not asked for all of them at once. */
const APART_MS = 250;

export const push = internalMutation({
  args: {},
  returns: v.object({ queued: v.number() }),
  handler: async (ctx) => {
    const pinned = await sealedPin(ctx);
    if (pinned === null) return { queued: 0 };
    const homes = await ctx.db
      .query("textGroups")
      .withIndex("by_home_words", (q) => q.gt("homeWords", ""))
      .filter((q) => q.eq(q.field("homeNote"), undefined))
      .take(HOMES_READ);
    let queued = 0;
    for (const chat of homes) {
      const actor = homeActor(chat);
      if (actor === undefined) continue;
      const before = await liveNodeAt(ctx.db, pinned, chatHomePath(chat.homeWords!));
      await ctx.db.patch(chat._id, { ...(before?.noteId === undefined ? {} : { homeNote: before.noteId }), homeAt: Math.max(Date.now(), (chat.homeAt ?? 0) + 1) });
      await tellHome(ctx, chat._id, actor, queued * APART_MS);
      queued += 1;
    }
    const spent = await ctx.db
      .query("accessTakeAways")
      .filter((q) => q.and(q.eq(q.field("kind"), "home"), q.gte(q.field("attempt"), MAX_ATTEMPTS)))
      .take(HOMES_READ);
    for (const job of spent) {
      await ctx.db.patch(job._id, { attempt: 0 });
      await bookTry(ctx, job._id, "home", 0, queued * APART_MS);
      queued += 1;
    }
    return { queued };
  },
});
