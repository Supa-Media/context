/**
 * A note's recent versions, as text, for an agent or a person to read and put back (Billy and Grok Bot, 2026-11-30:
 * a tool save wiped a 64-line note to 13 lines several times, and nothing could show what it said before).
 *
 * Nothing new is stored for this. A document keeps `gc: false` and a marker for each of its last `BASE_MARKERS`
 * revisions (`versions.js`), so each of those is rebuilt from the current snapshot exactly as a merge base is, and a
 * rebuilt text that does not match its marker's length and hash is left out, never shown wrong. The revision the
 * oldest marker follows is read from its file when that file is still kept (a note's first revision always is).
 *
 * Reads only: no head is created for a note nobody has edited through the engine (`null` then), and nothing is
 * written. Who may read the note is decided by the caller before this runs (`apps/mcp/src/tools/notes/versions.js`).
 */

import { eligible } from "./eligibility.js";
import { fail, isObject, requireSupported, revisionEtag } from "./storage.js";
import { readHead, readRevision } from "./records.js";
import { ready } from "./load.js";
import { markedRevision } from "./versions.js";

/**
 * `{ documentId, versions: [{ revision, etag, text, at, current }] }`, newest first, or `null` when the note has no
 * document yet. `at` is when that version was saved (ms), or `null` for a marker from before markers kept it.
 */
export async function noteVersions(store, path) {
  requireSupported(store);
  if (!eligible(path, "")) throw fail("INELIGIBLE_DOCUMENT", "document is not eligible for collaboration");
  const head = await readHead(store, path, { pathHeadTogether: true });
  if (head === null) return null;
  const loaded = await ready(store, path, head);
  const { state } = loaded;
  const bases = Array.isArray(state.bases) ? state.bases.filter(isObject) : [];
  const atOf = (entry) => (Number.isFinite(entry?.at) ? entry.at : null);
  const versions = [];
  const seen = new Set();
  const add = (revision, text, at) => {
    if (seen.has(revision) || typeof text !== "string") return;
    seen.add(revision);
    versions.push({ revision, etag: revisionEtag(state.documentId, revision), text, at, current: revision === state.revision });
  };
  add(state.revision, loaded.revision.value.text, atOf(bases.find((entry) => entry.revision === state.revision)) ?? (Number.isFinite(state.editedAt) ? state.editedAt : null));
  for (const entry of bases.slice().reverse()) {
    if (entry.revision === state.revision) continue;
    const rebuilt = markedRevision(state, loaded.revision, entry.revision);
    if (rebuilt) add(entry.revision, rebuilt.value.text, atOf(entry));
  }
  const oldest = bases[0]?.previous;
  if (typeof oldest === "string" && !seen.has(oldest)) {
    const kept = await readRevision(store, state.documentId, oldest).catch(() => null);
    if (kept) add(oldest, kept.value.text, null);
  }
  return { documentId: state.documentId, versions };
}

/**
 * The earliest save time a note's history keeps (ms), or `null`: the oldest of its version markers' times and its
 * last edit, without rebuilding any version's text. What `versions` would list as the oldest timed version, for the
 * date backfill (`apps/mcp/src/notes/dateStamp.js`), which only needs the time and read every version at seconds each.
 */
export async function firstSavedAt(store, path) {
  requireSupported(store);
  if (!eligible(path, "")) throw fail("INELIGIBLE_DOCUMENT", "document is not eligible for collaboration");
  const head = await readHead(store, path, { pathHeadTogether: true });
  if (head === null) return null;
  const { state } = await ready(store, path, head);
  const times = (Array.isArray(state.bases) ? state.bases : []).map((entry) => (isObject(entry) && Number.isFinite(entry.at) ? entry.at : null));
  if (Number.isFinite(state.editedAt)) times.push(state.editedAt);
  const kept = times.filter((at) => at !== null);
  return kept.length === 0 ? null : Math.min(...kept);
}
