/**
 * A group chat's home: `tex/groups/<words>/` in the pinned workspace, sealed so that only the people in the chat open
 * it (decided by the owner, 2026-10-31; `docs/decisions/texting-assistant/chat-homes.md`, `lib/nodes/sealedChats.ts`).
 *
 * Made on the chat's first turn that opens a session, named with three words, and from then on its row names the
 * chat's people with an account, each to edit, so they find it under Shared with me. Who is named follows who is in
 * the chat on each such turn: somebody who leaves stops seeing it, somebody added starts. Phone numbers are never
 * kept here; account ids only.
 *
 * The chat's own turn reaches the home through the row's token, held beside the pin reader's names on the pin's
 * setup row (`lib/controlPlane/liveGrants.ts`), read for the chat the way a guest chat's rows are (`READS_AS_CHAT`,
 * `lib/nodes/chatFolders.ts`): the home is the one thing it may change there, and everything else it holds is read.
 *
 * Only in a pinned workspace that seals the homes: a chat is never filed in an ordinary folder somebody's role opens.
 */

import { CHAT_HOMES_FOLDER } from "@context/shared";
import { HOME_TEX_PARTS } from "@context/shared/src/folderJobInfo.cjs";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { v, ConvexError, type Infer } from "convex/values";
import { tellChat } from "./accessHandOff/chatConnection";
import { bookTry } from "./accessHandOff/tries";
import { recordAudit } from "./audit";
import { pinnedContextWorkspace } from "./pinnedContext";
import { CHAT_HOMES_CLIENT_ID } from "./nodes/sealedChats";
import { withSameNumber } from "./textGroupAccounts";

/**
 * The pinned workspace, or null. It is found by the name the seal is drawn by (`PINNED_CONTEXT_SLUG`,
 * `sealsChatHomes`), so a home is never made anywhere the homes aren't sealed.
 */
export async function sealedPin(ctx: QueryCtx): Promise<Id<"workspaces"> | null> {
  return (await pinnedContextWorkspace(ctx))?._id ?? null;
}

/**
 * The folders a home holds from the start: every folder a person's Tex folder has, by the same names (the owner,
 * 2026-11-01: "i would like them to mirror"; 2026-11-02: the homes "still look very empty ... I don't see any of the
 * scaffolding folders", then "Both with the same type of folders in them? so routines, heartbeats, about, skills,
 * dreams, etc"). It is one list with a person's (`HOME_TEX_PARTS`, `folderJobInfo.cjs`), so a folder added there
 * stands in every new home too unless it is named person-only, and in the others when their people next change. Its
 * notes are made as Tex writes them.
 */
export const HOME_FOLDERS = HOME_TEX_PARTS;

/** The chat's home folder. */
export function chatHomePath(words: string): string {
  return `${CHAT_HOMES_FOLDER}/${words}`;
}

/** Account ids as one comparable list: sorted, once each. */
function peopleList(userIds: readonly Id<"users">[]): Id<"users">[] {
  return [...new Set(userIds)].sort();
}

/** Why a home was not made, as a fixed code a public log may carry. */
export type HomeRefusal = "no_pin" | "not_made";

/** The code of the error a turn is undone with when its chat has no home recorded: its door asks the object for one and runs it again. */
export const NEEDS_HOME = "needs_home";

/** What the door is to ask the workspace object for (`chatHomes/askObject.ts`). `words` are the chat's own, when it has some. */
export interface NeededHome {
  code: typeof NEEDS_HOME;
  pinned: Id<"workspaces">;
  chat: string;
  words: string | null;
  /** Who the chat's row names already and under which stamp, never who this turn would add: a turn may yet be lost. */
  people: Id<"users">[];
  at: number;
  actor: Id<"users">;
}

/** The stamp a home is made under when no change of its people has one: below every clock's, so any change is newer. */
const FIRST_AT = 1;

/** The home the object made, or null where it refused to make one. */
export const madeHomeValidator = v.union(v.null(), v.object({ words: v.string(), noteId: v.string() }));
export type MadeHome = Infer<typeof madeHomeValidator>;

/** The stamp of a chat's next ask: later than every one before it, or the object would take it for an old one. */
const nextAt = (chat: Doc<"textGroups">, now: number) => Math.max(now, (chat.homeAt ?? 0) + 1);

/**
 * The chat's home naming exactly `people`. The workspace object holds the home and decides who opens it; the chat's row
 * keeps its words, its people and its token. A chat with none recorded is undone with `NEEDS_HOME`, unless `made` is
 * what the object answered for it. `actor` is who tagged Tex: the audit trail names them, and in the pinned workspace a
 * row about a home is its actor's alone (`audit.ts`).
 */
export async function makeChatHome(
  ctx: MutationCtx,
  chat: Doc<"textGroups">,
  people: readonly Id<"users">[],
  actor: Id<"users">,
  made?: MadeHome,
): Promise<{ folder: string } | { refused: HomeRefusal }> {
  const pinned = await sealedPin(ctx);
  if (pinned === null) return { refused: "no_pin" };
  // Each person by every account that holds their number (`withSameNumber`): the chats they are in show in each.
  const wanted = peopleList(await withSameNumber(ctx, people));
  if (chat.homeWords === undefined || chat.homeNote === undefined) {
    if (made === null) return { refused: "not_made" };
    if (made === undefined) {
      const needed: NeededHome = { code: NEEDS_HOME, pinned, chat: chat.groupKey, words: chat.homeWords ?? null, people: chat.homeUsers ?? [], at: chat.homeAt ?? FIRST_AT, actor };
      throw new ConvexError({ ...needed });
    }
    await ctx.db.patch(chat._id, { homeWords: made.words, homeNote: made.noteId, homeAt: chat.homeAt ?? FIRST_AT });
    chat = (await ctx.db.get(chat._id))!;
  }
  // The same people: no write on an ordinary turn.
  if (!sameList(chat.homeUsers ?? [], wanted)) await nameOnHome(ctx, chat, pinned, wanted, actor);
  return { folder: chatHomePath(chat.homeWords!) };
}

/** Record who the home names from now on, and queue the object's telling of it (`accessTakeAway.ts`, kind `home`). */
async function nameOnHome(ctx: MutationCtx, chat: Doc<"textGroups">, pinned: Id<"workspaces">, people: Id<"users">[], actor: Id<"users">): Promise<void> {
  await auditPeople(ctx, chat, pinned, people, actor);
  await ctx.db.patch(chat._id, { homeUsers: people, homeAt: nextAt(chat, Date.now()) });
  await tellHome(ctx, chat._id, actor);
}

/**
 * Queue the telling of a chat's home to the workspace object: its people as the chat's row has them when it is told, so
 * the last of several is the one that stands. Tried until the object took it.
 */
export async function tellHome(ctx: MutationCtx, chatId: Id<"textGroups">, actor: Id<"users">, wait = 0): Promise<void> {
  const id = await ctx.db.insert("accessTakeAways", { kind: "home", chatId, actorId: actor, at: Date.now(), attempt: 0 });
  await bookTry(ctx, id, "home", 0, wait);
}

/** Who was put on a chat's home and who came off, in the pinned workspace's trail: account ids alone. */
async function auditPeople(ctx: MutationCtx, chat: Doc<"textGroups">, pinned: Id<"workspaces">, people: readonly Id<"users">[], actor: Id<"users">): Promise<void> {
  const before = chat.homeUsers ?? [];
  const added = people.filter((userId) => !before.includes(userId));
  const removed = before.filter((userId) => !people.includes(userId));
  if (added.length + removed.length === 0) return;
  await recordAudit(ctx, {
    workspaceId: pinned,
    actorUserId: actor,
    actorClientId: CHAT_HOMES_CLIENT_ID,
    action: "access.list",
    details: { ...(chat.homeNote === undefined ? {} : { nodeId: chat.homeNote }), addedCount: added.length, removedCount: removed.length, added: added.map((id) => `user:${id}:edit`).join(","), removed: removed.map((id) => `user:${id}:edit`).join(",") },
  });
}

/** Who a chat's home is written for when nobody tagged Tex: its sponsor, or whoever it names first. */
export const homeActor = (chat: Doc<"textGroups">): Id<"users"> | undefined => chat.sponsorId ?? chat.boundBy ?? chat.homeUsers?.[0];

/**
 * The chat's home naming only `people`, some of those it names now (`lib/chatRoster.ts`); nobody at all is a home closed
 * to everyone. Unlike `makeChatHome` it makes nothing and adds nobody.
 */
export async function narrowChatHome(ctx: MutationCtx, chat: Doc<"textGroups">, people: readonly Id<"users">[]): Promise<void> {
  const before = chat.homeUsers ?? [];
  const wanted = peopleList(people.filter((userId) => before.includes(userId)));
  const pinned = await sealedPin(ctx);
  const actor = homeActor(chat);
  if (pinned !== null && chat.homeWords !== undefined && actor !== undefined) await nameOnHome(ctx, chat, pinned, wanted, actor);
  else await ctx.db.patch(chat._id, { homeUsers: wanted });
  await tellChat(ctx, chat._id);
}

/**
 * `makeChatHome`, answering the folder or null, as a turn needs it. A home that could not be made is said in the log,
 * by its code alone, so a chat answered without one is never silent again (2026-11-01: three chats had none).
 */
export async function ensureChatHome(
  ctx: MutationCtx,
  chat: Doc<"textGroups">,
  people: readonly Id<"users">[],
  actor: Id<"users">,
  made?: MadeHome,
): Promise<string | null> {
  const answer = await makeChatHome(ctx, chat, people, actor, made);
  if ("folder" in answer) return answer.folder;
  // A deployment with no pinned workspace has no homes at all (self-hosting): that is how it runs, not a failure.
  if (answer.refused !== "no_pin") console.log(JSON.stringify({ event: "chat_home_not_made", reason: answer.refused }));
  return null;
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((entry, index) => entry === b[index]);
}

/**
 * A chat's home, as its own turn reaches it: the folder and the token the workspace object grants it by, or null when
 * the chat has none recorded, or this deployment has no pin.
 */
export async function chatHomeOf(
  ctx: QueryCtx,
  groupId: Id<"textGroups">,
): Promise<{ workspaceId: Id<"workspaces">; folder: string; noteId: string } | null> {
  const chat = await ctx.db.get(groupId);
  if (chat === null || chat.homeWords === undefined || chat.homeNote === undefined) return null;
  const pinned = await sealedPin(ctx);
  return pinned === null ? null : { workspaceId: pinned, folder: chatHomePath(chat.homeWords), noteId: chat.homeNote };
}
