/** A search answered by reading the visible notes, where there is no index to ask. */

import { BUDGET_EXHAUSTED, budgetedStore } from "./budget.js";
import { canSee, isPlumbing } from "../privacy/engine.js";
import { FALLBACK_SCAN_CAP } from "./pacing.js";
import { isEncryptedNote } from "../encryption.js";
import { listScannableNoteKeys } from "./maintenance.js";
import { namesOf } from "./shards/listing.js";
import { mapInBatches } from "../notes/storage.js";
import comments from "../../../../packages/shared/src/comments.cjs";
import { noteTitle, SEARCH_RESULT_LIMIT } from "./visible.js";
import { isCodeResult } from "../privacy/strangerNotes.js";

/**
 * The literal substring scan, kept as the recovery path for a search whose
 * index is unusable — a corrupt object the pass could not replace, a storage
 * error mid-sync, a bucket nothing has indexed yet.
 *
 * Its cap is now a real one. `SEARCH_FILE_CAP = 400` was eight times the
 * per-invocation subrequest limit, which is why it never truncated in testing
 * and always failed in production.
 */
export async function scanVisibleNotes(store, scope, rules, overrides, query, prefix, budget, reserve = 0) {
  const needle = query.toLowerCase();
  // The names come from the tree where there is one (`shards/listing.js`): in a keyed
  // workspace the bucket lists uuid keys, and a scan of those would name notes by uuid.
  const names = namesOf(store);
  const bounded = budget ? budgetedStore(names, budget, reserve) : names;
  const listed = await listScannableNoteKeys(bounded, prefix);
  // `isPlumbing` explicitly, not as a side effect of which lister ran.
  // `canSee` answers *true* for `privacy.md` at private scope — deliberately,
  // because the manifest is the owner's to read — so the manifest reached a
  // prefixed scan through the old `listAllKeys` path, and would have reached
  // an unprefixed one here. A search result is the note surface; the manifest
  // is not on it, at any scope.
  const keys = listed.keys.filter(
    ({ key }) => key.endsWith(".md") && !isPlumbing(key) && canSee(key, scope, rules, overrides)
  );
  const cap = Math.max(
    0,
    Math.min(budget ? budget.remaining - reserve : FALLBACK_SCAN_CAP, FALLBACK_SCAN_CAP)
  );
  const scanned = keys.slice(0, cap);
  const hits = [];
  // Reads the budget refused, so `scannedCount` counts notes actually read —
  // "scanned 12 of 40" must never describe a scan that stopped at 9.
  let refused = 0;
  for (let start = 0; start < scanned.length && hits.length < SEARCH_RESULT_LIMIT; start += 32) {
    const batch = scanned.slice(start, start + 32);
    const matches = await mapInBatches(batch, 32, async ({ key }) => {
      let obj;
      try {
        obj = await bounded.get(key);
      } catch (error) {
        if (!error?.[BUDGET_EXHAUSTED]) throw error;
        refused += 1;
        return null;
      }
      if (!obj) return null;
      const text = await obj.text();
      // An encrypted note is not searched and never quoted. Matching a needle
      // against base64 would produce hits nobody asked for, and the snippets
      // below would put ciphertext in a search result — see
      // `docs/decisions/encryption.md`, "What search does". The scan is the
      // fallback path and reads live bytes, so this is the one place the check
      // has to be on the body rather than on what an index holds.
      if (isEncryptedNote(text)) return null;
      // Matched and quoted on the note's words, as the index does: comment
      // anchors and threads are not part of them (`comments.cjs`).
      const words = comments.stripComments(text);
      if (!words.toLowerCase().includes(needle)) return null;
      const snippets = words
        .split("\n")
        .filter((line) => line.toLowerCase().includes(needle))
        .slice(0, 3)
        .map((line) => line.trim().slice(0, 200));
      return { key, title: noteTitle(key, words), snippets, ...(isCodeResult(key, text) ? { untrusted: true } : {}) };
    });
    for (const match of matches) {
      if (match) hits.push(match);
      if (hits.length >= SEARCH_RESULT_LIMIT) break;
    }
  }
  return {
    hits,
    scannedCount: scanned.length - refused,
    totalCount: keys.length,
    // A total the listing did not finish measuring is a floor, like every other
    // count in this worker — and a scan the budget cut short leaves one too.
    totalIsFloor: listed.truncated || refused > 0,
  };
}
