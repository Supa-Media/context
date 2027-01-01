/**
 * Which group chat a path is kept for (decided by the owner, 2026-10-31;
 * `docs/decisions/texting-assistant/tex-durable-objects.md`): a note made under a
 * group chat's home in the pinned workspace (`textGroupHome.ts`) is kept in that
 * chat's object, the one whose key the home's words name. Where a new note is
 * kept in general is its workspace object's answer
 * (`apps/mcp/src/workspaceStore/lookupMiss.js`).
 */

import { CHAT_HOMES_FOLDER } from "@context/shared";
import type { Id } from "../../../_generated/dataModel";
import type { DatabaseReader, QueryCtx } from "../../../_generated/server";
import { pinnedContextWorkspace } from "../pinnedContext";

/** The three words a group chat's home is named with (`textGroupHome.ts`, `threeWords`). */
const HOME_WORDS = /^[a-z]+(?:-[a-z]+){2}$/;

/**
 * The group chat whose object a note at `path` belongs to, by its key, or null. A path counts only beneath a
 * chat's home folder, and the home is found by its words: two chats naming the same words are no answer at all.
 */
async function chatKeyOfHome(db: DatabaseReader, path: string): Promise<string | null> {
  const prefix = `${CHAT_HOMES_FOLDER}/`;
  if (!path.startsWith(prefix)) return null;
  const [words, ...inside] = path.slice(prefix.length).split("/");
  if (words === undefined || inside.length === 0 || !HOME_WORDS.test(words)) return null;
  const chats = await db.query("textGroups").withIndex("by_home_words", (q) => q.eq("homeWords", words)).take(2);
  return chats.length === 1 ? chats[0].groupKey : null;
}

/**
 * For each of `paths`, the key of the chat whose home it is under, or nothing. Only in the pinned workspace, the one
 * that holds homes, so a note anywhere else never takes a chat's key.
 */
export async function chatHomesOf(ctx: QueryCtx, workspaceId: Id<"workspaces">, paths: string[]): Promise<Map<string, string>> {
  const homes = new Map<string, string>();
  const pinned = paths.length === 0 ? null : await pinnedContextWorkspace(ctx);
  if (pinned === null || pinned._id !== workspaceId) return homes;
  for (const path of paths) {
    const chat = await chatKeyOfHome(ctx.db, path);
    if (chat !== null) homes.set(path, chat);
  }
  return homes;
}
