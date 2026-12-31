/**
 * Moving, renaming and trashing, for the few file operations that still do it from here. Each is one call to the
 * workspace's own object, which the credential barrier attaches (`lib/nodes/objectMoves.ts`); a store without it is refused.
 *
 * Split out of `lib/fileOps.ts`, which re-exports it; that file's header holds the rules every operation keeps.
 */

import type { Clearance } from "../clearance";
import type { ReferenceRewrite } from "./references";
import type { FileStore } from "./store";
import { requirePath } from "./paths";
import { assertWritablePath } from "./writing";

export interface MoveResult {
  from: string;
  to: string;
  /** Every key that moved. Paths, which are metadata, never content. */
  paths: string[];
  /** What the link rewrite did (a copy's). See `rewriteReferences`. */
  references?: ReferenceRewrite;
  /** The moved note's etag at its new path: a single note only, and only where the store answered with one. */
  etag?: string;
}

/** `plannedFiles`: every file the folder may hold; one more or one fewer refuses the trash as changed. */
export interface TrashAsked {
  path: string;
  clearance: Clearance;
  expectedEtag?: string;
  plannedFiles?: string[];
}

export interface ObjectMoves {
  trash(asked: TrashAsked): Promise<MoveResult>;
  move(asked: { from: string; to: string; clearance: Clearance; expectedEtag?: string }): Promise<MoveResult>;
}

function objectMovesOf(store: FileStore): ObjectMoves {
  const moves = (store as { objectMoves?: ObjectMoves }).objectMoves;
  if (moves === undefined) throw new Error("this store cannot move or trash a note");
  return moves;
}

/** Take a file or folder to the trash, which Restore brings back. */
export async function trashInObject(store: FileStore, asked: TrashAsked): Promise<MoveResult> {
  return await objectMovesOf(store).trash(asked);
}

/** Move or rename a file or folder. The destination must be free: this never merges and never overwrites. */
export async function moveInObject(store: FileStore, asked: { from: string; to: string; clearance: Clearance; expectedEtag?: string }): Promise<MoveResult> {
  const from = requirePath(asked.from);
  const to = requirePath(asked.to);
  assertWritablePath(from);
  assertWritablePath(to);
  if (from === to) return { from, to, paths: [] };
  return await objectMovesOf(store).move({ ...asked, from, to });
}
