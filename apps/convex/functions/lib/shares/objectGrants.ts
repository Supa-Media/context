/**
 * Shared with me's grants as the workspace objects hold them (`docs/decisions/storage-and-credentials/
 * privacy-from-the-object.md`): the rows people named this person on since access moved to the objects, which
 * Convex's copy never hears of.
 *
 * Two asks. The person's own object says which workspaces told them of a row (`person.shared.find`, from the inboxes of
 * their account and of each address they confirmed), which is only a suggestion; each of those workspaces' objects then
 * says which rows name them still (`ws.grants.list`), judged as opening the row would judge it. So a row taken back,
 * trashed, or written by somebody they blocked is not here, and nothing the caller sends names a person or a workspace.
 *
 * A workspace that does not answer is left out of this answer and the rest stand: a list is never failed by one of them.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { objectFactRows, objectPropsAt } from "../nodes/objectFacts";
import { objectDoor, ObjectUnreachable } from "../rowWatch/objectDoor";
import { fallbackTitle, type GrantedItem } from "./grantedInbox";
import { titleFromProps } from "./inboxTitle";

/** The most confirmed addresses an object takes (`personServe.js` `MAX_ADDRESSES`, `grantView.js` `MAX_EMAILS`). */
const MAX_EMAILS = 20;
/** The most rows one `ws.grants.list` judges (`grantView.js` `MAX_LISTED`). */
const MAX_ROWS = 200;
/** The most workspaces one list asks, the newest first. */
export const MAX_WORKSPACES = 50;

type Row = { token: string; kind: "file" | "folder" };
type Found = { workspaces: { workspaceId: string; at: number; grants: Row[] }[] };
type Judged = { served: boolean; items?: { token: string; kind: "file" | "folder"; path: string; noteId: string | null; sharedBy: string | null; sharedAt: number | null }[] };

/** One `fallback` for a call an object did not answer; any other failure is a bug and is thrown. */
async function orElse<T>(call: Promise<T>, fallback: T): Promise<T> {
  try {
    return await call;
  } catch (error) {
    if (error instanceof ObjectUnreachable) return fallback;
    throw error;
  }
}

/** Every row, in any workspace's object, that names `userId` outside the workspaces they belong to. */
export async function grantsInObjects(ctx: ActionCtx, userId: Id<"users">, personal: Id<"workspaces"> | null): Promise<GrantedItem[]> {
  if (personal === null) return [];
  const reader = await ctx.runQuery(internal.functions.grantReader.readerOf, { grantee: { kind: "user", id: userId }, workspaceId: personal });
  if (reader === null || reader.reviewer) return [];
  const emails = reader.emails.slice(0, MAX_EMAILS);
  const { workspaces } = await orElse(
    objectDoor(ctx, personal, { caller: "shares.objectGrants.find" })<Found>("person.shared.find", { personalWorkspaceId: personal, userId, emails }),
    { workspaces: [] },
  );

  // An account's inbox and an address's may both name one workspace.
  const told = new Map<string, { at: number; rows: Map<string, Row> }>();
  for (const entry of [...workspaces].sort((a, b) => b.at - a.at)) {
    if (!told.has(entry.workspaceId) && told.size === MAX_WORKSPACES) continue;
    const held = told.get(entry.workspaceId) ?? { at: entry.at, rows: new Map<string, Row>() };
    for (const { token, kind } of entry.grants) held.rows.set(token, { token, kind });
    told.set(entry.workspaceId, held);
  }
  if (told.size === 0) return [];

  // Only a workspace that exists is asked: an id naming none would open (and so make) an object for it.
  const known = await ctx.runQuery(internal.functions.sharedTitles.titleAsks, { about: { workspaces: [...told.keys()], people: [] } });
  if (!("about" in known) || known.about === undefined) return [];
  const answers = await Promise.all(known.about.workspaces.map(async (workspace) => {
    const { at, rows } = told.get(workspace.workspaceId)!;
    const call = objectDoor(ctx, workspace.workspaceId, { caller: "shares.objectGrants.list" });
    const judged = await orElse(
      call<Judged>("ws.grants.list", { userId, emails, ...(reader.blocked.length > 0 ? { blocked: reader.blocked } : {}), rows: [...rows.values()].slice(0, MAX_ROWS) }),
      { served: false },
    );
    // A file opens by its note id alone; a folder without one opens by its row's (`grantView.js` `rowFor`).
    const items = (judged.served ? (judged.items ?? []) : []).filter((item) => item.kind === "folder" || item.noteId !== null);
    const files = items.filter((item) => item.kind === "file").map((item) => item.path);
    const props = files.length === 0 ? null : await objectPropsAt(await objectFactRows(ctx, workspace.workspaceId), files);
    return items.map((item) => ({ workspace, at, item, title: titleFromProps(props?.get(item.path)?.props ?? undefined) }));
  }));
  const rows = answers.flat();

  const sharers = [...new Set(rows.flatMap(({ item }) => (item.sharedBy === null ? [] : [item.sharedBy])))];
  const named = sharers.length === 0 ? null : await ctx.runQuery(internal.functions.sharedTitles.titleAsks, { about: { workspaces: [], people: sharers } });
  const people = new Map((named !== null && "about" in named ? (named.about?.people ?? []) : []).map((person) => [person.userId as string, person]));
  return rows.map(({ workspace, at, item, title }) => {
    const sharer = item.sharedBy === null ? undefined : people.get(item.sharedBy);
    return {
      kind: "grant" as const,
      ...workspace,
      noteId: item.noteId ?? item.token,
      entryPath: item.path,
      itemKind: item.kind,
      sharedBy: sharer?.userId ?? null,
      sharedByHandle: sharer?.handle ?? null,
      sharedByName: sharer?.name ?? null,
      title: title ?? fallbackTitle(item.path, item.kind),
      createdAt: item.sharedAt ?? at,
    };
  });
}

type Listed = { kind: "share" | "grant"; workspaceId: string; entryPath: string; noteId?: string };

/** `found` without what a share already lists: one note is one row, and the share wins (`grantedInbox.ts` `itemKey`). */
export function besideShares(found: readonly GrantedItem[], items: readonly Listed[]): GrantedItem[] {
  const shared = new Set(items.flatMap((item) => (item.kind === "share" ? [`${item.workspaceId}/${item.entryPath}`] : [])));
  return found.filter((item) => !shared.has(`${item.workspaceId}/${item.entryPath}`));
}

/** The one list, newest first. The object's own row replaces Convex's copy of it, whose path may be an old one. */
export function withObjectGrants<T extends Listed & { createdAt: number }>(items: readonly T[], found: readonly GrantedItem[]): (T | GrantedItem)[] {
  const ids = new Set(found.map((item) => `${item.workspaceId}/${item.noteId}`));
  const paths = new Set(found.map((item) => `${item.workspaceId}/${item.entryPath}`));
  const kept = items.filter((item) => item.kind === "share" || (!ids.has(`${item.workspaceId}/${item.noteId}`) && !paths.has(`${item.workspaceId}/${item.entryPath}`)));
  return [...kept, ...found].sort((a, b) => b.createdAt - a.createdAt);
}
