/**
 * `ws.file.memberPut`: a workspace member's sheet (or other text file) save, with its edit grant re-checked in the
 * object in the same call as the conditional put (`memberEditVerdict`), so a grant revoked, narrowed or marked behind
 * after the gateway's door answered writes nothing (code-guide F3).
 *
 * The grant check and the put run in one synchronous step: no await separates them, so no other call to this object
 * can land a narrowing push or access change in between. `{served: false}` with `INSUFFICIENT_ROLE` is a judged
 * refusal; `MEMBER_EDIT_UNAVAILABLE` is "cannot tell yet", which the gateway answers as a retryable 503. A failed
 * precondition is `{served: true, written: null}`, as `put` answers null.
 */

import { MEMBER_EDIT_REFUSED, MEMBER_EDIT_UNAVAILABLE, memberEditVerdict } from "./memberEdit.js";

/** What `ws.file.memberPut` writes: one text file over the exact version the member read. */
export async function serveMemberFilePut(store, fields) {
  const path = fields?.path;
  const key = fields?.key;
  const text = fields?.text;
  const expectedEtag = fields?.expectedEtag;
  if (
    typeof path !== "string" || path === "" ||
    typeof key !== "string" || key === "" ||
    typeof text !== "string" ||
    typeof expectedEtag !== "string" || expectedEtag === ""
  ) {
    return { served: false, ...MEMBER_EDIT_UNAVAILABLE };
  }
  const verdict = memberEditVerdict(store, fields?.memberEdit?.userId, path);
  if (verdict.unavailable === true) return { served: false, ...MEMBER_EDIT_UNAVAILABLE };
  if (verdict.edit !== true) return { served: false, ...MEMBER_EDIT_REFUSED };
  const row = typeof store.rows?.byPath === "function" ? store.rows.byPath(path) : null;
  if (row === null || row.kind !== "file" || row.storageKey !== key) return { served: false, ...MEMBER_EDIT_REFUSED };
  if (!store.objects || typeof store.objects.put !== "function") return { served: false, ...MEMBER_EDIT_UNAVAILABLE };
  // `objects.put` checks its precondition and writes synchronously (no await inside), so the check above and the
  // write are one uninterrupted step of this object.
  const options = { onlyIf: { etagMatches: expectedEtag } };
  if (typeof fields.saver === "string" && fields.saver !== "") {
    options.saver = fields.saver;
    if (fields.own === true) options.own = true;
  }
  const written = await store.objects.put(key, text, options);
  return { served: true, written: written === null ? null : { etag: written.etag, size: written.size, uploaded: written.uploaded, ...(written.replaced === true ? { replaced: true } : {}) } };
}
