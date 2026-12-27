/**
 * The cleanup pass for id keys no row names (SUPA-484).
 *
 * A keyed create writes its bytes at `notes/<noteId>.md` before its row is adopted. A process that dies between the
 * two leaves bytes no row will ever name (`idLayout.js` `discard` says so: "the cleanup pass removes it"). Nothing
 * reads such a key, so it is only storage, but it is the customer's storage and it must not grow without a bound.
 *
 * A note id is a version-7 UUID whose first 48 bits are the creation time in milliseconds (`noteIdKeys.js`
 * `newNoteId`), so a key's age needs no metadata. A key is removed only when all of these hold:
 * - its name is an id key (`notes/<noteId>.md`), never anything else in the store;
 * - the id is older than `graceMs`, so a create still in flight is never swept;
 * - the id is not held: `holds(ids)` says which ids a row names (the control plane's note-id resolve, or the
 *   workspace object's rows). A `holds` that cannot answer throws, and nothing is deleted.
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

/** The note id a key names, or `null` when the key is not an id key this pass may touch. */
export function idOfOrphanCandidate(key) {
  if (typeof key !== "string") return null;
  const match = ID_KEY.exec(key);
  if (match === null) return null;
  return noteIdMillis(match[2]) === null ? null : match[2];
}

/**
 * The keys in `listed` that may be removed now: id keys older than the grace whose id no row names.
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
 * One pass over a store's `notes/` keys: list a page, find the orphans, remove them, go on to the next page, until
 * the keys are done or `maxKeys` have been listed. Answers `{deleted, kept, next}`: `next` is the cursor to resume
 * from on the next run, or `null` once a full pass is done. A failed delete is counted in `kept` and left for the next
 * pass. `after` resumes from a cursor an earlier run returned.
 */
export async function sweepOrphanKeys(store, { holds, now = Date.now(), graceMs = ORPHAN_GRACE_MS, page = ORPHAN_PAGE, maxKeys = Infinity, after = undefined } = {}) {
  if (typeof store?.list !== "function" || typeof store?.delete !== "function") throw new Error("the orphan pass needs list and delete");
  let deleted = 0;
  let kept = 0;
  let listed = 0;
  let cursor = after;
  do {
    // Never list past the run's budget: a page is sized to what is left of it.
    const limit = Math.max(1, Math.min(page, maxKeys - listed));
    const listing = await store.list({ prefix: "notes/", limit, ...(cursor === undefined ? {} : { cursor }) });
    const keys = (listing?.objects ?? []).map((object) => object.key);
    listed += keys.length;
    kept += keys.length;
    const orphans = await orphanKeysIn(keys, { holds, now, graceMs });
    for (const key of orphans) {
      try {
        await store.delete(key);
        deleted += 1;
        kept -= 1;
      } catch {
        // Left for the next pass.
      }
    }
    cursor = listing?.truncated === true ? listing.cursor : undefined;
  } while (cursor !== undefined && listed < maxKeys);
  return { deleted, kept, next: cursor ?? null };
}
