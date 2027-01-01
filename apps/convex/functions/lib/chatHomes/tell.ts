/**
 * The telling of a group chat's home to the workspace object that holds it, queued with the other changes an object is
 * owed (`functions/accessTakeAway.ts`, kind `home`): tried until the object took it. What is told is the chat's row as
 * it reads at the try, so the last of several changes stands whichever of them lands last.
 */

import type { Doc, Id } from "../../../_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "../../../_generated/server";
import { HOME_FOLDERS, homeActor, sealedPin } from "../textGroupHome";
import { askHome, type HomeAsk } from "./askObject";

export type HomePlan = HomeAsk;
type Job = Pick<Doc<"accessTakeAways">, "chatId" | "actorId">;

/** What to ask the object, or null when the chat has gone, has no home, or this deployment has no pin. */
export async function homePlan(ctx: QueryCtx, job: Job): Promise<HomePlan | null> {
  const chat = job.chatId === undefined ? null : await ctx.db.get(job.chatId);
  return chat === null || job.actorId === undefined ? null : await planFor(ctx, chat, job.actorId);
}

/** The same for the chat `groupKey` names, for the turn that just had its home made (`withHome.ts`). */
export async function homePlanOf(ctx: QueryCtx, groupKey: string): Promise<HomePlan | null> {
  const chat = await ctx.db
    .query("textGroups")
    .withIndex("by_key", (q) => q.eq("groupKey", groupKey))
    .unique();
  const actor = chat === null ? undefined : homeActor(chat);
  return chat === null || actor === undefined ? null : await planFor(ctx, chat, actor);
}

async function planFor(ctx: QueryCtx, chat: Doc<"textGroups">, actor: Id<"users">): Promise<HomePlan | null> {
  const pinned = await sealedPin(ctx);
  if (pinned === null || chat.homeWords === undefined || chat.homeAt === undefined) return null;
  const people: Id<"users">[] = [];
  // An account deleted since is named on nothing.
  for (const userId of chat.homeUsers ?? []) if ((await ctx.db.get(userId)) !== null) people.push(userId);
  return { pinned, words: chat.homeWords, chat: chat.groupKey, people, at: chat.homeAt, folders: [...HOME_FOLDERS], standing: true, actor: { userId: actor } };
}

/** Whether the object holds the home as asked, or as a newer ask left it, with the home's token when it said it. */
export async function tellHomeObject(ctx: ActionCtx, plan: HomePlan): Promise<{ ok: boolean; noteId: string | null }> {
  const answer = await askHome(ctx, plan);
  if (answer?.ok === true) return answer;
  if (answer?.code === "OLDER") return { ok: true, noteId: null };
  // A code alone. What the object refuses stays queued, and is named as stuck once its tries are spent.
  console.warn(JSON.stringify({ event: "chat_home_not_told", reason: answer?.code ?? "no_answer" }));
  return { ok: false, noteId: null };
}

/** The home's token kept, where the chat's row has none or the object made the home again. */
export async function finishHome(ctx: MutationCtx, job: Job, noteId: string | undefined): Promise<void> {
  const chat = job.chatId === undefined || noteId === undefined ? null : await ctx.db.get(job.chatId);
  if (chat !== null && chat.homeNote !== noteId) await ctx.db.patch(chat._id, { homeNote: noteId });
}
