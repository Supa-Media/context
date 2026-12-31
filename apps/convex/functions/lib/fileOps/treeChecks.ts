/**
 * Whether a name is free, asked of the Convex tree.
 *
 * Step 3 of the convex-only plan (owner, 2026-10-13: "the only thing that
 * should be reading from storage directly should be actually opening and
 * editing a note"). A new folder, a landing from another workspace and a
 * routine's run log used to learn whether a name was taken by GETting it. They
 * ask the tree now (`lib/nodes/treeNames.ts`, `lib/nodes/treeTaken.ts`),
 * through pending moves.
 *
 * Every store the console and the move worker hand an operation has one
 * (`fileOperationBarrier.ts`, `moveBarrier.ts`); a store without one is refused
 * (`attachedTree`), never answered from its own listing.
 */

import { attachedTree } from "./walk";
import type { FileStore } from "./store";

/** The tree's names, as the barrier attaches them (`attachTreeListing`). */
export interface TreeNames extends Pick<FileStore, "list"> {
  /** Which of `paths` a live file is drawn at, and which have something drawn under them. Unfiltered. */
  taken(paths: readonly string[]): Promise<{ files: string[]; folders: string[] }>;
  /** Which folder does each built-in job, and the rows whose job is written on them (`folderJobs.ts`). Unfiltered. */
  jobs?(): Promise<TreeJobs>;
  /**
   * The notes whose links name one of `sources` by path or one of `names` bare, and the notes changed since
   * their links were read (`nodeFacts.candidates`); `null` where the facts are not whole. Unfiltered.
   */
  links?(ask: { sources: string[]; names: string[] }): Promise<{ pointing: string[]; unparsed: string[] } | null>;
  /**
   * All a move's link rewrite looks up, without the list of every file (`apps/mcp/src/workspaceStore/moveLinks.js`):
   * the two answers of `links`, the notes whose names loosely match one of `shared`, and the notes whose `area:` or
   * `works_in` names one of `folders`. `null` where it cannot be sure, and the rewrite lists. Unfiltered.
   */
  moveLinks?(ask: { sources: string[]; names: string[]; shared: string[]; folders: string[] }): Promise<MoveLinks | null>;
  /** Which of `paths` hold links of their own (`nodeLinkSources.linking`). Unfiltered. */
  linking?(paths: string[]): Promise<string[]>;
}

/** `moveLinks`'s answer: note paths, each list a superset of what the rewrite needs. */
export interface MoveLinks {
  pointing: string[];
  unparsed: string[];
  shared: string[];
  areas: string[];
}

/** `nodesGateway.folderJobs`'s answer. */
export interface TreeJobs {
  jobs: Record<string, string | null>;
  roots: string[];
  claimed: { path: string; role: string }[];
}

/** The tree's folder jobs, or null when the tree gives none (`nodesGateway.folderJobs`). */
export async function treeJobs(store: FileStore): Promise<TreeJobs | null> {
  const tree = attachedTree<TreeNames>(store);
  return typeof tree.jobs === "function" ? await tree.jobs() : null;
}

/** Which of `paths` the tree draws a note or file at. Unfiltered: the caller decides what to say. */
async function filesInTree(store: FileStore, paths: readonly string[]): Promise<Set<string>> {
  if (paths.length === 0) return new Set();
  const tree = attachedTree<TreeNames>(store);
  const found = new Set<string>();
  for (let at = 0; at < paths.length; at += TAKEN_BATCH) {
    for (const path of (await tree.taken(paths.slice(at, at + TAKEN_BATCH))).files) found.add(path);
  }
  return found;
}

/** Whether the tree draws a note or file at `path`. */
export async function fileInTree(store: FileStore, path: string): Promise<boolean> {
  return (await filesInTree(store, [path])).has(path);
}

/** Names one `taken` ask carries (`TAKEN_PATHS` in `lib/nodes/treeTaken.ts`). */
const TAKEN_BATCH = 100;
