/**
 * "Is that name taken?", answered from the Convex tree (step 3 of the
 * convex-only plan, `docs/decisions/app-and-console/convex-tree.md`).
 *
 * Every write that has to know whether a name is free (a move's or a copy's
 * destination, an archive's or a duplicate's free name, a new folder, a
 * restore) used to ask the bucket: one GET per name, or a listing. The owner
 * decided on 2026-10-13 that nothing but opening and editing a note reads the
 * bucket, so these ask the tree's rows.
 *
 * Names only, and **unfiltered**: a name taken by a note this caller may not
 * see is taken. What a caller is told about it is decided by the caller with
 * `canSee`, as it was decided about the bucket's answer. The rows can lag the
 * bucket by the seconds a gateway touch takes, or until the next sweep for a
 * file written past us; the atomic truth on storage that has it is the write
 * itself (`onlyIf: { absent: true }`), and on storage that has not it is this
 * answer alone (`fileOps/treeChecks.ts`).
 */

import type { Id } from "../../../_generated/dataModel";
import type { DatabaseReader } from "../../../_generated/server";
import { nodeAt, nodePaths } from "./paths";

/** Names one ask may carry. */
export const TAKEN_PATHS = 100;

/** Rows a folder test reads under one folder before it calls the name taken anyway. */
const FOLDER_SCAN = 200;

export interface TakenAnswer {
  /** The asked paths a live file sits at. */
  files: string[];
  /** The asked paths something live sits under (`path/…`). */
  folders: string[];
}

async function liveFileAt(db: DatabaseReader, workspaceId: Id<"workspaces">, path: string): Promise<boolean> {
  const row = await nodeAt(db, workspaceId, path);
  return row !== null && row.kind === "file" && row.goneAt === undefined;
}

/** Whether a live file sits under `folder/`. Past `FOLDER_SCAN` rows with none live it is called taken, which only ever refuses a write. */
async function liveUnder(db: DatabaseReader, workspaceId: Id<"workspaces">, folder: string): Promise<boolean> {
  let scanned = 0;
  let taken = false;
  await (
    await nodePaths(db, workspaceId)
  ).below(folder, (row) => {
    scanned += 1;
    taken = (row.kind === "file" && row.goneAt === undefined) || scanned >= FOLDER_SCAN;
    if (taken) return false;
  });
  return taken;
}

/** Which of `paths` the tree draws a file at, and which it draws a folder at. Reads only rows. */
export async function treeTaken(db: DatabaseReader, workspaceId: Id<"workspaces">, paths: readonly string[]): Promise<TakenAnswer> {
  const answer: TakenAnswer = { files: [], folders: [] };
  for (const path of new Set(paths.slice(0, TAKEN_PATHS))) {
    if (path === "") continue;
    if (await liveFileAt(db, workspaceId, path)) answer.files.push(path);
    if (await liveUnder(db, workspaceId, path)) answer.folders.push(path);
  }
  return answer;
}
