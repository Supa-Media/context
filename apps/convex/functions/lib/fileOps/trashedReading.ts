/**
 * A trashed note's text, for the console to show it in place, read-only, when the note is opened by an address that
 * outlived it (`?note=` on a reload; design A in project file `trashed-note/`).
 *
 * WHO MAY READ IT IS ALREADY DECIDED: the workspace object judged the caller by the setting the note took to the trash
 * and named the key its text is at (`trashedNotes.ts` `placeOf`, the one caller). Neither is ever a client's word. A
 * trash name is plumbing the store never looks up, so the text is read at that key. The trash name is accepted only
 * when it is the trash's copy of that very note (`.context/trash/<stamp>/<path>`).
 */

import { isEncryptedNote } from "../noteEncryption";
import { notFound } from "./errors";
import { requirePath } from "./paths";
import { TRASH_ROOT, type FileStore } from "./store";
import { assertWritablePath } from "./writing";

const TRASH_KEY = /^\.context\/trash\/[^/]+\/(.+)$/;

export async function readTrashedText(
  store: FileStore,
  options: { path: string; trash: string; key: string },
): Promise<{ kind: "trashedText"; path: string; text: string; encrypted: boolean }> {
  const path = requirePath(options.path);
  assertWritablePath(path);
  const match = options.trash.startsWith(`${TRASH_ROOT}/`) ? TRASH_KEY.exec(options.trash) : null;
  if (match === null || match[1] !== path) throw notFound();
  const object = await store.get(options.key);
  if (object === null) throw notFound();
  const text = await object.text();
  return { kind: "trashedText", path, text, encrypted: isEncryptedNote(text) };
}
