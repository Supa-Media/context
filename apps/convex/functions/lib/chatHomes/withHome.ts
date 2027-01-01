/**
 * A group chat's turn, with a home for the chat when it has none recorded. A mutation can't ask the workspace object, so
 * a turn that needs one undoes itself and says what it needs (`textGroupHome.ts` `NEEDS_HOME`); the object is asked here,
 * and the turn runs again with its answer. A chat with its home runs once, and nothing is asked for it.
 *
 * The object is asked with the people the chat's row names already, so a turn lost on the way leaves nobody on the home
 * whom the row doesn't name. Those the turn adds are told once it is written: here, since the turn's own reads of the
 * home wait for it, and by the queue if this fails.
 */

import { ConvexError } from "convex/values";
import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { HOME_FOLDERS, NEEDS_HOME, type MadeHome, type NeededHome } from "../textGroupHome";
import { askHome } from "./askObject";
import type { HomePlan } from "./tell";
import { homeWordsOf } from "./words";

/** Names tried before a chat goes on without a home this turn. */
const NAME_TRIES = 12;

/** The object didn't answer: nothing of the turn was kept, and it may be asked again. */
export const HOME_UNANSWERED = "home_unanswered";

export async function withHome<T>(ctx: ActionCtx, turn: (home?: MadeHome) => Promise<T>): Promise<T | typeof HOME_UNANSWERED> {
  const first = await tryTurn(turn);
  if (!("needed" in first)) return first.answer;
  const made = await makeHome(ctx, first.needed);
  if (made === HOME_UNANSWERED) return made;
  if (made === "older") {
    // Another turn of this chat had the home made and told meanwhile: what it recorded is read now.
    const again = await tryTurn(turn);
    return "needed" in again ? HOME_UNANSWERED : again.answer;
  }
  const answer = await turn(made);
  if (made !== null) await tellNow(ctx, first.needed.chat);
  return answer;
}

async function tryTurn<T>(turn: () => Promise<T>): Promise<{ answer: T } | { needed: NeededHome }> {
  try {
    return { answer: await turn() };
  } catch (error) {
    const said = error instanceof ConvexError ? (error.data as NeededHome | null) : null;
    if (said?.code !== NEEDS_HOME) throw error;
    return { needed: said };
  }
}

async function makeHome(ctx: ActionCtx, needed: NeededHome): Promise<MadeHome | "older" | typeof HOME_UNANSWERED> {
  const { pinned, chat, people, at } = needed;
  for (let tried = 0; tried < NAME_TRIES; tried += 1) {
    const words = needed.words ?? (await homeWordsOf(chat, tried));
    const answer = await askHome(ctx, { pinned, words, chat, people, at, folders: [...HOME_FOLDERS], standing: needed.words !== null, actor: { userId: needed.actor } });
    if (answer?.ok === true && answer.noteId !== null) return { words, noteId: answer.noteId };
    const code = answer === null || answer.ok ? "no_answer" : answer.code;
    if (code === "TAKEN" && needed.words === null) continue;
    if (code === "OLDER") return "older";
    console.warn(JSON.stringify({ event: "chat_home_refused", reason: code }));
    return code === "TAKEN" || code === "NOT_FOUND" ? null : HOME_UNANSWERED;
  }
  return null;
}

/** The chat's people told to its new home before the turn is answered. Queued too, so a failure here costs only the wait. */
async function tellNow(ctx: ActionCtx, chat: string): Promise<void> {
  try {
    const plan = (await ctx.runQuery(internal.functions.accessTakeAway.planOf, { homeOf: chat })) as HomePlan | null;
    if (plan !== null) await askHome(ctx, plan);
  } catch {
    console.warn(JSON.stringify({ event: "chat_home_not_told", reason: "failed" }));
  }
}
