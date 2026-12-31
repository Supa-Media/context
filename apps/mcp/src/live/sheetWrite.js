/**
 * The app saving a whole sheet (`.csv`), for `POST /files/write` (`noteWriteRoute.js`), which has already checked the
 * client, the write scope, the workspace, the path and who may see it.
 *
 * It keeps `files.writeNote`'s rules for a sheet (`apps/convex/functions/lib/fileOps/writing.ts`): a sheet is never
 * merged, so a save lands only over the exact version it was typed against. No version is a create, and a conflict if
 * anything is there; a version for a sheet that is gone is a conflict with no current version. Nothing is asked of the
 * sheet's words: what a person typed is kept, a ragged row included, as it was before. Only a file an app declared is
 * checked, against that app's columns (`apps/sheetCheck.js`), and what the save itself made wrong is refused in words.
 *
 * What the control plane still settles is handed back with `notServed(reason)`: a locked sheet, one over its size
 * limit, a folder whose access is a group, a name twinned by case, and text that reads as a mail memo's. A member's
 * save (`memberEdit: {userId, path}`) carries that grant into its put: an object-held sheet is re-checked synchronously
 * with the conditional write (`memberFilePut.js`), and a production bucket-held sheet (`files/<id>.csv`) is put under
 * a short hold the object re-checked and opened (`memberHold.js`), with narrowing changes waiting for that hold.
 *
 * Not put in the search copies a note's save goes to (`search/writeProjection.js`): nothing follows a sheet there when
 * it is moved, trashed or made private, and the control plane's save never put one in.
 */
import memoMail from "../../../../packages/shared/src/memoMail.cjs";
import { checkDeclaredSheet } from "../apps/sheetCheck.js";
import { isEncryptedNote } from "../encryption/format.js";
import { formWatchedStore } from "../forms/wakeFeed.js";
import { recordChange } from "../activity/record.js";
import { byteSize } from "../notes/format.js";
import { effectiveVisibility, isTexKey, visibilityOf } from "../privacy/engine.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { nameTwinRefusal } from "../tree/twins.js";

const { memoAsked } = memoMail;

/** The control plane's own limit for one file (`fileOps/store.ts` `MAX_NOTE_BYTES`), whose words a larger one gets. */
const MAX_SHEET_BYTES = 2_000_000;

/** @param {{conflict: Function, notServed: Function, written: Function, refusedSheet: Function}} answers the route's own */
export async function writeSheet(store, session, rules, overrides, { path, text, expectedEtag, memberEdit = null }, { conflict, notServed, written, refusedSheet }, check = checkDeclaredSheet) {
  if (byteSize(text) > MAX_SHEET_BYTES) return notServed("too_large");
  if (isEncryptedNote(text)) return notServed("envelope");
  if (store.capabilities?.conditionalWrite !== true || store.capabilities?.conditionalCreate !== true) return notServed("unconditional");
  const stored = await getWithLegacyFallback(store, path);
  if (stored !== null && isTexKey(stored.key)) return notServed("tex");
  const before = stored === null ? null : await stored.text();
  if (before !== null && isEncryptedNote(before)) return notServed("encrypted");
  if (memoAsked(before, text)) return notServed("memo");
  if (stored === null && expectedEtag !== undefined) return conflict("gone");
  if (stored !== null && expectedEtag === undefined) return conflict("exists", stored.etag);
  if (stored !== null && stored.etag !== expectedEtag) return conflict("changed", stored.etag);

  const inherited = visibilityOf(path, rules);
  if (stored === null) {
    // As a new note's (`noteWriteRoute.js` `create`): its folder's access, and only where the folder is open to them.
    if (inherited !== "private" && inherited !== "team") return notServed("group_folder");
    if (session.scope !== "private" && inherited !== "team") return notServed("hidden");
    if (await nameTwinRefusal(store, session.scope, rules, overrides, path).catch(() => "unknown")) return notServed("name_twin");
  }

  const checked = await check(store, { path, previous: before, content: text, typing: true });
  if (checked.refusal) return refusedSheet(checked.refusal);

  // The workspace object cannot read a sheet, so its text is handed over once it has landed, as an agent's save is.
  const watched = formWatchedStore(store, { env: store.env, session, tool: "write_note" });
  const member =
    memberEdit !== null && typeof memberEdit === "object" && typeof memberEdit.userId === "string" && memberEdit.userId !== ""
      ? { memberEdit: { userId: memberEdit.userId, path } }
      : {};
  let put;
  try {
    put = await watched.put(path, text, stored === null ? { onlyIf: { absent: true }, tier: inherited, ...member } : { onlyIf: { etagMatches: stored.etag }, ...member });
  } catch (error) {
    if (error?.name === "NoteCreateRaced") return conflict("exists", typeof error.currentEtag === "string" ? error.currentEtag : undefined);
    // The free plan's cap refuses before anything is put: the control plane's save says so in its own words.
    if (error?.name === "NoteCapReached") return notServed("note_cap");
    // A member's grant refused or not judging yet at the object (`memberFilePut.js`, `memberHold.js`): the route answers it.
    throw error;
  }
  if (!put) {
    const now = await getWithLegacyFallback(store, path).catch(() => null);
    return conflict(stored === null ? "exists" : "changed", now?.etag);
  }
  const visibility = effectiveVisibility(path, rules, overrides);
  await recordChange(store, stored === null ? "create_note" : "update_note", session.scope, [path], {
    etag: put.etag,
    visibility,
    team_visible: visibility === "team",
    content_bytes: byteSize(text),
    ...(before === null ? {} : { previous_bytes: byteSize(before) }),
  });
  return written(path, put.etag, text);
}
