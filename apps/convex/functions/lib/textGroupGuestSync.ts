/**
 * What guest mode added to a workspace, taken back (`docs/decisions/texting-assistant.md`, retired by the
 * owner on 2026-10-31). A legacy chat's group and folder rows are cleared by `unsyncChatPeople`, and the guest phone
 * pass names an account made for a number on the chat's folder (`nameOutsider`). Nothing else here adds people any more:
 * a chat with people who aren't all here is answered from its home (`lib/textGroupHomeOnly.ts`).
 *
 * Only people already linked to an account are ever written, by account id.
 */

import { keepInGroup, ungroupFirst } from "./accessHandOff/ungroup";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { MAX_MEMBERS_PER_GROUP } from "../groups";
import { located, nodeAt } from "./nodes/paths";
import { granteeInputOf, setAccessRow, type GranteeInput } from "./nodes/setAccess";

const TEXTS_GROUP_CLIENT_ID = "context_texts_group";
/** Most outsiders one chat names on its folder: a chat holds at most 32 people. */
const MAX_FOLDER_PEOPLE = 32;
/** The most grants read for one person when looking for the chat's folder. */
const MAX_GRANTS_READ = 200;

/** A chat's older folder: where the chat keeps it, the group it was shared with, and the people the chat named on it. */
interface OlderFolder {
  workspaceId: Id<"workspaces">;
  path: string;
  groupId?: Id<"workspaceGroups">;
  users: Id<"users">[];
}

/**
 * The folder the chat has now, or `null`. It waits for the folder to have had the group's grant (`guestFolderGranted`,
 * set by the legacy guest mode's grant, which is gone): a chat without it keeps its folder list as it is.
 */
function folderOf(chat: Doc<"textGroups">): OlderFolder | null {
  if (chat.workspaceId === undefined || chat.guestFolder === undefined || chat.guestFolderGranted !== true) return null;
  return { workspaceId: chat.workspaceId, path: chat.guestFolder, groupId: chat.guestGroupId, users: chat.guestFolderUsers ?? [] };
}

/**
 * An account that has just been made for a number in the chat (`guestPass.ts`) is named on the chat's folder to edit,
 * as the next tag would name it, rather than made a member of the group: a group row reaches nothing for someone who
 * isn't a member, and a member is an invitation, which is the owner's. Only on the folder at the path the chat keeps,
 * while it is shared with the group to edit; nobody else's entry there changes.
 */
export async function nameOutsider(ctx: MutationCtx, chat: Doc<"textGroups">, userId: Id<"users">): Promise<void> {
  const older = folderOf(chat);
  if (older === null || chat.boundBy === undefined || older.users.includes(userId) || older.users.length >= MAX_FOLDER_PEOPLE) return;
  const folder = (await findFolder(ctx, older))?.folder ?? null;
  if (folder === "unclear" || folder === null || folder.moved) return;
  const grants = await ownerGrants(ctx, folder.row._id);
  if (!sharedToEdit(grants, older.groupId) || grants.some((grant) => grant.granteeUserId === userId)) return;
  const answer = await setList(ctx, folder.row, chat.boundBy, [...(await asInput(ctx, grants)), { kind: "user", userId, role: "edit" }]);
  if (answer.ok) await ctx.db.patch(chat._id, { guestFolderUsers: [...older.users, userId] });
}

/** Everyone the chat added to its older folder and group (`lib/chatRoster.ts`), by account. */
export async function chatPeopleOf(ctx: QueryCtx, chat: Doc<"textGroups">): Promise<Id<"users">[]> {
  const groupId = chat.guestGroupId;
  const rows = groupId === undefined ? [] : await ctx.db.query("workspaceGroupMembers").withIndex("by_group", (q) => q.eq("groupId", groupId)).take(MAX_MEMBERS_PER_GROUP);
  return [...new Set([...(chat.guestFolderUsers ?? []), ...(chat.guestLeft?.users ?? []), ...rows.filter((row) => row.viaChat === chat._id).map((row) => row.userId)])];
}

/**
 * The chat's older folder and group keeping only `staying`, some of the people the chat added; nobody is put on. False
 * when a folder refused the change, or when it can't be told which folder is the chat's.
 */
export async function narrowChatPeople(ctx: MutationCtx, chat: Doc<"textGroups">, staying: ReadonlySet<Id<"users">>): Promise<boolean> {
  const people = await chatPeopleOf(ctx, chat);
  if (chat.workspaceId !== undefined && chat.guestGroupId !== undefined) {
    await syncGroupRows(ctx, chat.workspaceId, chat.guestGroupId, chat._id, null, people.filter((userId) => staying.has(userId)));
  }
  const gone = (users: Id<"users">[]) => users.filter((userId) => !staying.has(userId));
  let settled = true;
  const older = folderOf(chat);
  if (older !== null && gone(older.users).length > 0) {
    const { left, done } = await takeOff(ctx, older, gone(older.users), actorOf(chat, older.users));
    if (!done) settled = false;
    await ctx.db.patch(chat._id, { guestFolderUsers: left.length > 0 ? left : undefined });
  }
  // Guest mode is off for this one, so everybody on it is to come off.
  const kept = chat.guestLeft;
  if (kept !== undefined && gone(kept.users).length > 0) {
    const { left, done } = await takeOff(ctx, kept, kept.users, actorOf(chat, kept.users));
    if (!done) settled = false;
    await ctx.db.patch(chat._id, { guestLeft: left.length > 0 ? { ...kept, users: left } : undefined });
  }
  return settled;
}

/**
 * Everything the chat added, taken back: guest mode is off. The folder and whoever could not be taken off
 * it, for the caller to keep (`guestLeft`), so that a later list still has them to take off.
 */
export async function unsyncChatPeople(ctx: MutationCtx, chat: Doc<"textGroups">): Promise<Doc<"textGroups">["guestLeft"]> {
  if (chat.workspaceId !== undefined && chat.guestGroupId !== undefined) {
    await syncGroupRows(ctx, chat.workspaceId, chat.guestGroupId, chat._id, null, []);
  }
  const older = folderOf(chat);
  if (older === null || older.users.length === 0) return chat.guestLeft;
  const { left } = await takeOff(ctx, older, older.users, actorOf(chat, older.users));
  return left.length > 0 ? { ...older, users: left } : chat.guestLeft;
}

/** Whose name a change to the folder is made in. */
function actorOf(chat: Doc<"textGroups">, users: Id<"users">[]): Id<"users"> {
  return chat.boundBy ?? chat.sponsorId ?? users[0]!;
}

async function syncGroupRows(
  ctx: MutationCtx,
  workspaceId: Id<"workspaces">,
  groupId: Id<"workspaceGroups">,
  chatId: Id<"textGroups">,
  actor: Id<"users"> | null,
  members: Id<"users">[],
): Promise<void> {
  const rows = await ctx.db
    .query("workspaceGroupMembers")
    .withIndex("by_group", (q) => q.eq("groupId", groupId))
    .take(MAX_MEMBERS_PER_GROUP);
  const wanted = new Set(members);
  const leaving = rows.filter((row) => row.viaChat === chatId && !wanted.has(row.userId));
  // Leaving the chat's group can take access away: where the object decides, it hears it first (`accessHandOff/ungroup.ts`).
  if (leaving.length > 0 && !(await ungroupFirst(ctx, { workspaceId, groupId, userIds: leaving.map((row) => row.userId) }))) {
    for (const row of leaving) await ctx.db.delete(row._id);
  }
  // Wanted and still named, perhaps only because a queued leave has not finished: they stay.
  await keepInGroup(ctx, workspaceId, groupId, rows.filter((row) => row.viaChat === chatId && wanted.has(row.userId)).map((row) => row.userId));
  if (actor === null) return;
  let count = rows.filter((row) => row.viaChat !== chatId || wanted.has(row.userId)).length;
  const named = new Set(rows.map((row) => row.userId));
  for (const userId of wanted) {
    if (named.has(userId) || count >= MAX_MEMBERS_PER_GROUP) continue;
    await ctx.db.insert("workspaceGroupMembers", { groupId, workspaceId, userId, addedBy: actor, addedAt: Date.now(), viaChat: chatId });
    count += 1;
  }
}

/**
 * Which folder is the chat's: the one at the path the chat keeps or, after a move (`moved`), the one live folder that
 * names everybody the chat added and is shared with the chat's group to edit. The other folders naming one of them are
 * read before the path is trusted, and "unclear" is every case that isn't plainly one or the other. `on` is the live
 * folders each of them is named on, and `emptied` whoever is named on a folder that is gone: it keeps its list, and has
 * it again when a note is next written there. `null` when somebody is named in too many places to read.
 */
async function findFolder(ctx: QueryCtx, older: OlderFolder): Promise<{ folder: { row: Doc<"nodes">; moved: boolean } | null | "unclear"; on: Map<Id<"users">, Set<Id<"nodes">>>; emptied: Set<Id<"users">> } | null> {
  const { workspaceId, groupId } = older;
  const on = new Map<Id<"users">, Set<Id<"nodes">>>();
  const emptied = new Set<Id<"users">>();
  const live = new Map<Id<"nodes">, Doc<"nodes"> | null>();
  const goneFolders = new Set<Id<"nodes">>();
  for (const userId of older.users) {
    if ((await ctx.db.get(userId)) === null) continue;
    const named = await ctx.db
      .query("nodeAccess")
      .withIndex("by_workspace_user", (q) => q.eq("workspaceId", workspaceId).eq("granteeUserId", userId))
      .take(MAX_GRANTS_READ);
    if (named.length === MAX_GRANTS_READ) return null;
    const folders = new Set<Id<"nodes">>();
    for (const { nodeId, source } of named) {
      if (source !== "owner") continue;
      if (!live.has(nodeId)) {
        const row = await ctx.db.get(nodeId);
        if (row !== null && row.goneAt !== undefined && row.kind === "folder") goneFolders.add(nodeId);
        live.set(nodeId, row === null || row.goneAt !== undefined || row.kind !== "folder" ? null : await located(ctx.db, row));
      }
      if (live.get(nodeId) !== null) folders.add(nodeId);
      if (goneFolders.has(nodeId)) emptied.add(userId);
    }
    on.set(userId, folders);
  }
  const naming = [...live.values()].filter((row) => row !== null);
  const at = await nodeAt(ctx.db, workspaceId, older.path);
  const kept = at !== null && at.goneAt === undefined && at.kind === "folder" ? at : null;
  const here = kept === null ? null : { row: kept, moved: false };
  const keptShared = kept !== null && sharedToEdit(await ownerGrants(ctx, kept._id), groupId);
  const keptNames = kept !== null && naming.some((row) => row._id === kept._id);
  if (naming.length === 0 || (keptNames && (naming.length === 1 || keptShared))) return { folder: here, on, emptied };
  // A folder deleted at the path is no move, and one shared there that names nobody may be the chat's.
  if (naming.length > 1 || (at !== null && at.goneAt !== undefined) || keptShared) return { folder: "unclear", on, emptied };
  const row = naming[0]!;
  const everybody = [...on.values()].every((folders) => folders.has(row._id));
  return { folder: everybody && sharedToEdit(await ownerGrants(ctx, row._id), groupId) ? { row, moved: true } : "unclear", on, emptied };
}

/**
 * `leaving` come off the chat's folder, and everybody else's entry stays as the owner has it: nobody is put on, and no
 * role goes up. `left` is who the chat still has to answer for. Not `done`, with nothing changed, when the folder refused
 * or when it can't be told which folder is the chat's; and not `done` while somebody leaving is named on another folder
 * and not on this one, which may not be the chat's, or on one that is gone: they stay in `left`, and whoever is on this
 * folder comes off it all the same.
 */
async function takeOff(ctx: MutationCtx, older: OlderFolder, leaving: Id<"users">[], actor: Id<"users">): Promise<{ left: Id<"users">[]; done: boolean }> {
  const unchanged = { left: older.users, done: false };
  const found = await findFolder(ctx, older);
  if (found === null) return unchanged;
  const { folder, on, emptied } = found;
  const still = leaving.filter((userId) => (on.get(userId)?.size ?? 0) > 0);
  if (still.length > 0 && (folder === "unclear" || folder === null)) return unchanged;
  const row = folder === "unclear" || folder === null ? null : folder.row;
  const here = row === null ? [] : still.filter((userId) => on.get(userId)!.has(row._id));
  const waiting = new Set(leaving.filter((userId) => emptied.has(userId) || (still.includes(userId) && !here.includes(userId))));
  const without = (off: ReadonlySet<Id<"users">>) => ({
    left: older.users.filter((userId) => on.has(userId) && (waiting.has(userId) || emptied.has(userId) || !off.has(userId))),
    done: waiting.size === 0,
  });
  if (row === null || here.length === 0) return without(new Set(leaving));
  const grants = await ownerGrants(ctx, row._id);
  // An owner who took the folder back from the chat's group took it back from the chat's people too.
  const shared = grants.some((grant) => grant.granteeKind === "group" && grant.granteeGroupId === older.groupId);
  const off = new Set(shared ? leaving : older.users);
  const list = await asInput(ctx, grants.filter((grant) => grant.granteeUserId === undefined || !off.has(grant.granteeUserId)));
  let answer = await setList(ctx, row, actor, list);
  // A personal workspace's Tex folder takes no edit grant any more (`setAccess.ts`): whoever stays may view it, so that
  // somebody can still come off. Only where the group's grant says the folder is the chat's.
  if (!answer.ok && answer.code === "FORBIDDEN" && shared) answer = await setList(ctx, row, actor, list.map((grantee) => ({ ...grantee, role: "view" as const })));
  return answer.ok ? without(off) : unchanged;
}

/** The owner's list on a folder. */
async function ownerGrants(ctx: QueryCtx, nodeId: Id<"nodes">): Promise<Doc<"nodeAccess">[]> {
  const grants = await ctx.db
    .query("nodeAccess")
    .withIndex("by_node", (q) => q.eq("nodeId", nodeId))
    .collect();
  return grants.filter((grant) => grant.source === "owner");
}

function sharedToEdit(grants: Doc<"nodeAccess">[], groupId: Id<"workspaceGroups"> | undefined): boolean {
  return groupId !== undefined && grants.some((grant) => grant.granteeGroupId === groupId && grant.role === "edit");
}

/** A list as it stands, to be written back, without the accounts and groups since deleted: one of those refuses it whole. */
async function asInput(ctx: QueryCtx, grants: Doc<"nodeAccess">[]): Promise<GranteeInput[]> {
  const list: GranteeInput[] = [];
  for (const grant of grants) {
    const grantee = granteeInputOf(grant);
    if (grantee === null) continue;
    if (grantee.kind === "user" && (await ctx.db.get(grantee.userId)) === null) continue;
    if (grantee.kind === "group" && (await ctx.db.get(grantee.groupId)) === null) continue;
    list.push(grantee);
  }
  return list;
}

async function setList(ctx: MutationCtx, row: Doc<"nodes">, actor: Id<"users">, grantees: GranteeInput[]) {
  const { workspaceId, path } = row;
  return await setAccessRow(ctx, { workspaceId, path, base: row.access?.base ?? "inherit", grantees, kind: "folder", actor: { userId: actor, role: "owner", clientId: TEXTS_GROUP_CLIENT_ID } });
}
