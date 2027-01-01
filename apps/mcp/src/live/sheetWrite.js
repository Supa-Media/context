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
 * A locked sheet, one over the size limit, a name twinned by case and text that reads as a mail memo's are refused here,
 * in the words `storedNoteWrite.js` gives a note.
 *
 * Not put in the search copies a note's save goes to (`search/writeProjection.js`): nothing follows a sheet there when
 * it is moved, trashed or made private, and the control plane's save never put one in.
 */
import { checkDeclaredSheet } from "../apps/sheetCheck.js";
import { isEncryptedNote } from "../encryption/format.js";
import { formWatchedStore } from "../forms/wakeFeed.js";
import { recordChange } from "../activity/record.js";
import { byteSize } from "../notes/format.js";
import { effectiveVisibility, visibilityOf } from "../privacy/engine.js";
import { memoGate, memoWho } from "../mail/memo.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { nameTwinRefusal } from "../tree/twins.js";
import { hasScope, SCOPE_WRITE } from "../session.js";
import { lockRefusal, missing, tooLarge, twinned } from "./storedNoteWrite.js";

/** The limit for one sheet, as the control plane's own (`fileOps/store.ts` `MAX_NOTE_BYTES`). */
const MAX_SHEET_BYTES = 2_000_000;

/** Whether the storage itself holds a save to its version; where it can't, it was compared just before, and the answer says so. */
const held = (store, capability) => store.capabilities?.[capability] === true;

/** @param {{conflict: Function, written: Function, refusedSheet: Function, refusedMemo: Function, editorsOnly: Function}} answers the route's own */
export async function writeSheet(store, session, rules, overrides, { path, text, expectedEtag }, { conflict, written, refusedSheet, refusedMemo, editorsOnly }, check = checkDeclaredSheet) {
  if (byteSize(text) > MAX_SHEET_BYTES) return tooLarge(MAX_SHEET_BYTES);
  const stored = await getWithLegacyFallback(store, path);
  const before = stored === null ? null : await stored.text();
  const sealed = isEncryptedNote(text);
  const locked = before === null ? null : lockRefusal({ text, unlock: false }, before, stored.etag);
  if (locked) return locked;
  const memo = before !== null && isEncryptedNote(before) ? null : await memoGate(store, { path, stored: before, next: text, who: memoWho(store) });
  if (memo) return refusedMemo(memo);
  if (stored === null && expectedEtag !== undefined) return conflict("gone");
  if (stored !== null && expectedEtag === undefined) return conflict("exists", stored.etag);
  if (stored !== null && stored.etag !== expectedEtag) return conflict("changed", stored.etag);

  const inherited = visibilityOf(path, rules);
  if (stored === null) {
    if (!hasScope(session, SCOPE_WRITE)) return editorsOnly();
    // As a new note's (`noteWriteRoute.js` `create`): only where the folder is open to them.
    if (session.scope !== "private" && inherited !== "team" && session.grantedGroups?.has(inherited) !== true) return missing();
    const twin = await nameTwinRefusal(store, session.scope, rules, overrides, path).catch(() => null);
    if (twin) return twinned(twin);
  }

  const checked = sealed ? {} : await check(store, { path, previous: before, content: text, typing: true });
  if (checked.refusal) return refusedSheet(checked.refusal);

  // The workspace object cannot read a sheet, so its text is handed over once it has landed, as an agent's save is.
  const watched = formWatchedStore(store, { env: store.env, session, tool: "write_note" });
  let put;
  try {
    const tier = inherited === "private" || inherited === "team" ? { tier: inherited } : {};
    const creates = held(store, "conditionalCreate") ? { onlyIf: { absent: true }, ...tier } : tier;
    const edits = held(store, "conditionalWrite") ? { onlyIf: { etagMatches: stored?.etag } } : undefined;
    put = await watched.put(path, text, stored === null ? creates : edits);
  } catch (error) {
    if (error?.name === "NoteCreateRaced") return conflict("exists", typeof error.currentEtag === "string" ? error.currentEtag : undefined);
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
  return written(path, put.etag, text, held(store, stored === null ? "conditionalCreate" : "conditionalWrite") ? {} : { conflictCheck: "read-compare" });
}
