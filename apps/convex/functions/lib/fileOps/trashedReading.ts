/**
 * A trashed note's text, for the console to show it in place, read-only, when
 * the note is opened by an address that outlived it (`?note=` on a reload;
 * design A in project file `trashed-note/`).
 *
 * THE TRASH KEY IS PLUMBING, AND THIS DOES NOT CHANGE THAT. `canSee` refuses
 * every `.context/` key at every scope, and nothing here asks it about one.
 * The question is asked about the note's own name, judged by the setting it
 * took to the trash (`trash/bin.ts`, `rulesAsTrashed`), exactly as Restore asks
 * it (`restoreTrashedPath`): a note held back from this caller is not found. The key is accepted
 * only when it is the trash's copy of that very note (`.context/trash/<stamp>/
 * <path>`), and the one caller (`trashedNotes.readTrashedNote`) sends the key
 * the audit trail named, never one a client chose.
 *
 * The trash's row is where the note is now (`rowTrash.ts`), and its bytes are
 * still at the row's own key: a trash name is plumbing, which the store never
 * looks up, so the caller sends that key, by the object's word (`trashedNotes.ts` `keyOf`). A trash made as
 * bytes moved in the bucket has no such row and is read at its name.
 */

import { isEncryptedNote } from "../noteEncryption";
import { canSee } from "../privacy";
import { rulesAsTrashed, stampFolderOf } from "../trash/bin";
import type { Clearance } from "../clearance";
import { notFound } from "./errors";
import { requirePath } from "./paths";
import { loadPrivacyState } from "./privacyState";
import { TRASH_ROOT, type FileStore } from "./store";
import { assertWritablePath } from "./writing";

const TRASH_KEY = /^\.context\/trash\/[^/]+\/(.+)$/;

export async function readTrashedText(
  store: FileStore,
  options: { path: string; trash: string; key?: string; clearance: Clearance },
): Promise<{ kind: "trashedText"; path: string; text: string; encrypted: boolean }> {
  const path = requirePath(options.path);
  assertWritablePath(path);
  const match = options.trash.startsWith(`${TRASH_ROOT}/`) ? TRASH_KEY.exec(options.trash) : null;
  if (match === null || match[1] !== path) throw notFound();
  const folder = stampFolderOf(options.trash);
  if (folder === null) throw notFound();
  const { rules, overrides } = rulesAsTrashed(await loadPrivacyState(store), folder);
  if (!canSee(path, options.clearance.scope, rules, overrides, options.clearance.names)) throw notFound();
  const object = await store.get(options.key ?? options.trash);
  if (object === null) throw notFound();
  const text = await object.text();
  return { kind: "trashedText", path, text, encrypted: isEncryptedNote(text) };
}
