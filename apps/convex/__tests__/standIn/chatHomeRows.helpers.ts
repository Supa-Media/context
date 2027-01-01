/**
 * Group chats' homes on Convex's own rows, as production made them until the workspace object did
 * (`apps/mcp/src/workspaceStore/chatHomeWrite.js`), for the worlds without one.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { DatabaseReader, MutationCtx } from "../../_generated/server";
import { nodeAt } from "../../functions/lib/nodes/paths";
import { chainAt, standFolders } from "./folderRows.helpers";
import { CHAT_HOMES_CLIENT_ID } from "../../functions/lib/nodes/sealedChats";
import { setAccessRow } from "../../functions/lib/nodes/setAccess";
import { chatHomePath, HOME_FOLDERS, sealedPin } from "../../functions/lib/textGroupHome";
import { threeWords } from "../../functions/lib/threeWords";

/** The home's folders stood and naming exactly `people`: the token of the home's row, or null when there is none and none was asked for. */
export async function standHome(ctx: MutationCtx, ask: { pinned: Id<"workspaces">; words: string; people: Id<"users">[]; folders: readonly string[]; actor: Id<"users"> }): Promise<string | null> {
  const home = chatHomePath(ask.words);
  for (const inner of ask.folders) await standFolders(ctx, ask.pinned, await chainAt(ctx.db, ask.pinned, `${home}/${inner}/-`), Date.now());
  const answer = await setAccessRow(ctx, {
    workspaceId: ask.pinned,
    path: home,
    base: "private",
    grantees: ask.people.map((userId) => ({ kind: "user" as const, userId, role: "edit" as const })),
    kind: "folder",
    actor: { userId: ask.actor, role: "owner", clientId: CHAT_HOMES_CLIENT_ID },
  });
  if (!answer.ok) throw new Error(`the home's row refused: ${answer.code}`);
  return (await nodeAt(ctx.db, ask.pinned, home))?.noteId ?? null;
}

/** A chat given its home and its people outside any turn, as if one had: the home's folder, or null with no pin. */
export async function homeGiven(ctx: MutationCtx, chat: Doc<"textGroups">, people: Id<"users">[], actor: Id<"users">): Promise<string | null> {
  const pinned = await sealedPin(ctx);
  if (pinned === null) return null;
  const words = chat.homeWords ?? threeWords();
  const homeNote = await standHome(ctx, { pinned, words, people, folders: HOME_FOLDERS, actor });
  await ctx.db.patch(chat._id, { homeWords: words, homeNote: homeNote!, homeUsers: [...new Set(people)].sort(), homeAt: Date.now() });
  return chatHomePath(words);
}
