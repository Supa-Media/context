/**
 * The bucket half of hiding old copies (`functions/oldCopies.ts`): one pass
 * over a page of a keyed workspace's rows, run inside the credential barrier
 * because some copies can only be told from the person's own notes by reading
 * them, and because a hidden note's editing history and search rows follow it.
 *
 * Each copy's row moves to `.context/old-copies/<its path>`, as a trash does
 * (`rowTrash.ts`): nothing is copied or erased, the note keeps its id and its
 * bytes, and every listing, search and AI read drops it because the name is
 * plumbing. The person's own notes beside it are not touched.
 *
 * `readOldCopyTexts` is the other half Download as folders needs: the text of
 * hidden notes, for the owner, by their names under the old-copies folder.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { normalizePath } from "../fileOps/paths";
import { OLD_COPIES_ROOT, type FileStore } from "../fileOps/store";

async function textAt(store: FileStore, path: string): Promise<string | null> {
  try {
    const object = await store.get(path);
    return object === null || object === undefined ? null : await object.text();
  } catch {
    return null;
  }
}

/** One hidden note, as `files.readNotes` answers one, under its name inside the old-copies folder. */
export type OldCopyText =
  | { path: string; outcome: "read"; note: { text: string } }
  | { path: string; outcome: "error"; code: string; message: string };

/**
 * The text of hidden notes, by their names under `.context/old-copies/`. Only
 * Markdown, only names that stay inside that folder, and only what the tree
 * says is there, read at the key its row names: a name the tree has no keyed
 * row for is not read.
 */
export async function readOldCopyTexts(ctx: ActionCtx, workspaceId: Id<"workspaces">, store: FileStore, paths: readonly string[]): Promise<OldCopyText[]> {
  const asked = paths.map((path) => ({ path, clean: normalizePath(path) }));
  const named = asked.flatMap(({ clean }) => (clean !== null && clean.endsWith(".md") ? [`${OLD_COPIES_ROOT}/${clean}`] : []));
  const rows = await ctx.runQuery(internal.functions.oldCopies.heldRows, { workspaceId, paths: named });
  const held = new Map(rows.map((row: { path: string; key: string }) => [row.path, row.key]));
  const results: OldCopyText[] = [];
  for (const { path, clean } of asked) {
    // Read at the note's own key: a hidden name is plumbing, and the key is where a keyed note's bytes are.
    const key = clean === null || clean !== path ? undefined : held.get(`${OLD_COPIES_ROOT}/${clean}`);
    const text = key === undefined ? null : await textAt(store, key);
    results.push(
      text === null
        ? { path, outcome: "error", code: "FILE_NOT_FOUND", message: "That old copy is not there." }
        : { path, outcome: "read", note: { text } },
    );
  }
  return results;
}
