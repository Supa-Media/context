/**
 * The keys of the group chats that name somebody or keep a number, for the texting Worker's own door
 * (`gatewayRoutes/agentTextGroupRoster.ts`, `{ roster: { chats: true } }`). Read only.
 */

import { internalQuery } from "../_generated/server";
import { chatPeopleOf } from "./lib/textGroupGuestSync";

export const census = internalQuery({
  args: {},
  handler: async (ctx): Promise<{ keys: string[] }> => {
    const keys: string[] = [];
    for (const chat of await ctx.db.query("textGroups").collect()) {
      const numbers = await ctx.db.query("chatGuestPhones").withIndex("by_chat", (q) => q.eq("chatId", chat._id)).first();
      if ((chat.homeUsers ?? []).length > 0 || numbers !== null || (await chatPeopleOf(ctx, chat)).length > 0) keys.push(chat.groupKey);
    }
    return { keys };
  },
});
