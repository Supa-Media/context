/**
 * Folders and group chats' homes on Convex's own rows, as production made them until the workspace object did
 * (`apps/mcp/src/workspaceStore/chatHomeWrite.js`), for the worlds without one.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { DatabaseReader, MutationCtx } from "../../_generated/server";
import { nodeAt } from "../../functions/lib/nodes/paths";
import { CHAT_HOMES_CLIENT_ID } from "../../functions/lib/nodes/sealedChats";
import { setAccessRow } from "../../functions/lib/nodes/setAccess";
import { insertFolder } from "../../functions/lib/nodes/standFolders";
import { folderChain } from "../../functions/lib/nodes/table";
import { chatHomePath, HOME_FOLDERS, sealedPin } from "../../functions/lib/textGroupHome";
import { threeWords } from "../../functions/lib/threeWords";

/** `path`'s folder chain, outermost first, each with the row at it: what a move into `path` must stand. */
export async function chainAt(
  db: DatabaseReader,
  ws: Id<"workspaces">,
  path: string,
): Promise<{ path: string; row: Doc<"nodes"> | null }[]> {
  return await Promise.all(folderChain(path).map(async (folder) => ({ path: folder, row: await nodeAt(db, ws, folder) })));
}

/**
 * The folders of a chain (`chainAt`), outermost first: kept where a live folder stands, revived where a
 * tombstone held the name, created where nothing did. Answers the innermost folder's id. The caller has
 * refused a chain with a live file in it.
 */
export async function standFolders(
  ctx: MutationCtx,
  ws: Id<"workspaces">,
  chain: readonly { path: string; row: Doc<"nodes"> | null }[],
  now: number,
): Promise<Id<"nodes"> | undefined> {
  let parentId: Id<"nodes"> | undefined;
  for (const { path, row } of chain) {
    if (row !== null && row.kind === "folder") {
      const patch: Partial<Doc<"nodes">> = { observedAt: now, parentId };
      if (row.goneAt !== undefined) patch.goneAt = undefined;
      await ctx.db.patch(row._id, patch);
      parentId = row._id;
      continue;
    }
    // A tombstone file where a folder must stand: the name is free, so it goes.
    if (row !== null) await removeReplaced(ctx, row);
    parentId = await insertFolder(ctx, ws, path, parentId, now);
  }
  return parentId;
}

/**
 * Remove a row a move replaces, with the grants on it: they name a row that is gone. A tombstone a rule
 * named is re-derived onto the row now holding its name (`refreshSnapshot`, at the end of the move).
 */
export async function removeReplaced(ctx: MutationCtx, row: Doc<"nodes">): Promise<void> {
  for await (const grant of ctx.db.query("nodeAccess").withIndex("by_node", (q) => q.eq("nodeId", row._id))) await ctx.db.delete(grant._id);
  await ctx.db.delete(row._id);
}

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
