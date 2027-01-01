/**
 * The text of hidden old copies (`functions/oldCopies.ts`), for the owner's Download as folders, by their names under
 * the old-copies folder. Runs inside the credential barrier, since the text is read from the workspace's storage.
 */

import { isNotePath } from "@context/shared/src/fileKinds.cjs";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { normalizePath } from "../fileOps/paths";
import { OLD_COPIES_ROOT, type FileStore } from "../fileOps/store";
import { objectKeysAt } from "../nodes/objectFacts";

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
 * Markdown, only names that stay inside that folder, and only what the
 * workspace's object says is there, read at the key its row names.
 */
export async function readOldCopyTexts(ctx: ActionCtx, workspaceId: Id<"workspaces">, store: FileStore, paths: readonly string[]): Promise<OldCopyText[]> {
  const asked = paths.map((path) => ({ path, clean: normalizePath(path) }));
  const named = asked.flatMap(({ clean }) => (clean !== null && isNotePath(clean) ? [`${OLD_COPIES_ROOT}/${clean}`] : []));
  const held = await objectKeysAt(ctx, workspaceId, named);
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
