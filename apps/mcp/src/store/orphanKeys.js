/**
 * The report pass for id keys no row names (SUPA-484).
 *
 * A keyed create writes its bytes at `notes/<noteId>.md` before its row is adopted. A process that dies between the
 * two leaves bytes no row will ever name. Those bytes may be the only copy of a person's words, so this pass never
 * deletes anything: it only reports what it finds (`reportOrphanKeys`). Removing or moving them is a separate
 * decision, and nothing here makes it.
 *
 * A note id is a version-7 UUID whose first 48 bits are the creation time in milliseconds (`noteIdKeys.js`
 * `newNoteId`), so a key's age needs no metadata. A key is reported only when all of these hold:
 * - its name is an id key (`notes/<noteId>.md`), never anything else in the store;
 * - the id is older than `graceMs`, so a create still in flight is not reported;
 * - the id is not held: `holds(ids)` says which ids a row names (the workspace object's rows). A `holds` that cannot
 *   answer throws, and the pass reports nothing.
 */

const ID_KEY = /^(notes)\/([0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.md$/;

/** Default grace: a create that has not finished in an hour is not in flight. */
export const ORPHAN_GRACE_MS = 60 * 60 * 1000;
/** Keys listed and asked about per page. */
export const ORPHAN_PAGE = 200;

/** The creation time of a note id, in milliseconds, or `null` when the text is not a version-7 id. */
export function noteIdMillis(noteId) {
  if (typeof noteId !== "string") return null;
  const match = /^([0-9a-f]{8})-([0-9a-f]{4})-7/.exec(noteId);
  if (match === null) return null;
  return parseInt(match[1] + match[2], 16);
}

/** The note id a key names, or `null` when the key is not an id key this pass may look at. */
export function idOfOrphanCandidate(key) {
  if (typeof key !== "string") return null;
  const match = ID_KEY.exec(key);
  if (match === null) return null;
  return noteIdMillis(match[2]) === null ? null : match[2];
}

/**
 * The keys in `listed` that look orphaned now: id keys older than the grace whose id no row names.
 * Pure: `holds` is the only outside answer, given the candidate ids and returning the ones held.
 */
export async function orphanKeysIn(listed, { holds, now = Date.now(), graceMs = ORPHAN_GRACE_MS } = {}) {
  if (typeof holds !== "function") throw new Error("the orphan pass needs holds");
  const candidates = [];
  for (const entry of listed) {
    const key = typeof entry === "string" ? entry : entry?.key;
    const noteId = idOfOrphanCandidate(key);
    if (noteId === null) continue;
    if (noteIdMillis(noteId) >= now - graceMs) continue;
    candidates.push({ key, noteId });
  }
  if (candidates.length === 0) return [];
  const held = await holds(candidates.map((candidate) => candidate.noteId));
  if (!(held instanceof Set)) throw new Error("holds must answer a Set of held ids");
  return candidates.filter((candidate) => !held.has(candidate.noteId)).map((candidate) => candidate.key);
}

/**
 * One report pass over a store's `notes/` keys: list a page, find the orphan keys, and go on to the next page, until
 * the keys are done or `maxKeys` have been listed. Deletes nothing and only reads: `store` needs `list`, nothing else.
 * Answers `{orphans, listed, next}`: `orphans` are the keys reported in this run, `next` is the cursor to resume from
 * on the next run, or `null` once a full pass is done. `after` resumes from a cursor an earlier run returned.
 * `onPage` is called after each page with the cursor to resume from (`null` once the listing has no more pages), so a
 * caller can keep the cursor across a restart or an interrupted run.
 */
export async function reportOrphanKeys(store, { holds, now = Date.now(), graceMs = ORPHAN_GRACE_MS, page = ORPHAN_PAGE, maxKeys = Infinity, after = undefined, onPage } = {}) {
  if (typeof store?.list !== "function") throw new Error("the orphan report needs list");
  const orphans = [];
  let listed = 0;
  let cursor = after;
  do {
    // Never list past the run's budget: a page is sized to what is left of it.
    const limit = Math.max(1, Math.min(page, maxKeys - listed));
    const listing = await store.list({ prefix: "notes/", limit, ...(cursor === undefined ? {} : { cursor }) });
    const keys = (listing?.objects ?? []).map((object) => object.key);
    listed += keys.length;
    orphans.push(...(await orphanKeysIn(keys, { holds, now, graceMs })));
    cursor = listing?.truncated === true ? listing.cursor : undefined;
    if (typeof onPage === "function") await onPage({ listed, orphans: orphans.length, next: cursor ?? null });
  } while (cursor !== undefined && listed < maxKeys);
  return { orphans, listed, next: cursor ?? null };
}
