/**
 * The triage desk from the pinned context's workspace object (`texTriage.ts`): which notes are in its folders, those
 * the caller may see, and what each says now, a folder List's own read (`filesFns/folderNotes.ts`). Actions only: a
 * query cannot ask the object.
 *
 * The notes were listed from Convex's tree until 2026-12-31, which stopped changing on December 26: nothing filed
 * since was on the desk.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { objectFactRows, objectJobs, objectPropsAt, type FactRows } from "../nodes/objectFacts";
import { deskRows, triageFolders, type DeskNote, type TriageFolders } from "./texTriage";

/** Pages of a folder read before the desk is refused: 2,000 notes each (`FOLDER_PAGE_ROWS`). */
const MAX_PAGES = 20;

/** The desk's folders, under the folder doing the Areas job now. Throws where the object does not answer. */
export async function deskFolders(rows: FactRows | null): Promise<TriageFolders> {
  return triageFolders((await objectJobs(rows)).jobs.areas ?? null);
}

const notAnswered = () => new Error("the workspace object did not answer the reports");

/** The notes at any depth under `folder` that somebody reading so may see. */
async function notesUnder(ctx: ActionCtx, rows: FactRows | null, workspaceId: Id<"workspaces">, access: { scope: "private" | "team"; grantedNames: string[] }, folder: string): Promise<DeskNote[]> {
  const notes: DeskNote[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const read = await ctx.runAction(internal.functions.files.runFileOperation, {
      workspaceId,
      scope: access.scope,
      grantedNames: access.grantedNames,
      operation: { kind: "folderNotes", folder, subfolders: true, ...(cursor === undefined ? {} : { cursor }) },
    });
    if (read.kind !== "folderNotes" || !read.available) throw notAnswered();
    for (const note of read.notes) notes.push({ path: note.path, props: note.props });
    // Left out because it has no facts, or because the ask for them failed, which is asked again: a report whose status
    // was not read would be listed as open. One that has none is on the desk by its name alone.
    const again = read.missing.length === 0 ? new Map<string, { props: string | null }>() : await objectPropsAt(rows, read.missing);
    if (again === null) throw notAnswered();
    for (const path of read.missing) notes.push({ path, props: again.get(path)?.props ?? null });
    if (read.cursor === null) return notes;
    cursor = read.cursor;
  }
  throw notAnswered();
}

/** Everything on the desk the caller may see. Throws where the object does not answer all of it. */
export async function deskFromObject(ctx: ActionCtx, workspaceId: Id<"workspaces">, access: { scope: "private" | "team"; grantedNames: string[] }) {
  const rows = await objectFactRows(ctx, workspaceId);
  const folders = await deskFolders(rows);
  const [bugs, reviews] = await Promise.all([folders.bugs, folders.reviews].map((folder) => notesUnder(ctx, rows, workspaceId, access, folder)));
  return deskRows(folders, { bugs: bugs!, reviews: reviews! });
}
