/**
 * One note as this request's own store holds it, for `/files/read` and `/files/read-many`: what the workspace object's
 * one-call read does not answer. A sheet or a mock opened as text, a note in Tex's store, a workspace whose object
 * does not serve it yet, and, for an open, a renamed note's old address.
 *
 * The control plane answered these until 2026-12-31, as `files.readNote` (`off-convex`, SUPA-93). Its rules are kept:
 *
 *  - an address that names a note today is that note; only one that misses is looked up in the forwarding ledger, and
 *    the reader is judged again where it lands;
 *  - a note held back from this reader answers as a missing one, costs what one costs, and its words are never read
 *    (at an address another note moved from, that is a dead link, as `read_note` answers it);
 *  - an encrypted note is its ciphertext, read-only.
 *
 * `view` is the request's one read of its store (`storedView`), so what the object's own read looked up is not looked
 * up again. Answers `{outcome: "read", note, markdownText}`, `{outcome: "missing"}`, `{outcome: "too_large"}` or
 * `{outcome: "unavailable"}`.
 */

import {
  eligible as collaborationEligible,
  readDocument,
  readDocumentIfStarted,
  supported as collaborationSupported,
} from "@context/collaboration";
import { isEncryptedNote } from "../encryption/format.js";
import { forwardPath, readForwarding } from "../forwarding.js";
import { canSee, effectiveVisibility, PRIVACY_KEY, visibilityOf } from "../privacy/engine.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { legacyStorageKey } from "../../../../packages/shared/src/storageLayout.cjs";

/** The most one read may hold as text: past any note the app writes, and far inside the isolate's memory. */
export const STORED_READ_BYTES = 8 * 1024 * 1024;

/**
 * Whether a file is at `path`, by its row or metadata, never its words. A lookup that fails throws, so a busy object is
 * never mistaken for a missing note: the app drops its copy of one that is missing.
 *
 * The row answers alone where there is one. Metadata is asked of storage only for a path that has a row, so asking it
 * here would let a storage failure tell a held-back note (it fails) from a missing one (it does not).
 */
async function present(view, path) {
  const there = async (key) => {
    if (typeof view.existsMetadata === "function") return Boolean(await view.existsMetadata(key));
    if (typeof view.head === "function") return Boolean(await view.head(key));
    return typeof view.exists === "function" && Boolean(await view.exists(key));
  };
  if (typeof view.noteAt === "function" && (await view.noteAt(path)) !== null) return true;
  if (await there(path)) return true;
  const legacy = legacyStorageKey(path);
  return Boolean(legacy) && (await there(legacy));
}

/** The request's store for one read, remembering what it looks up. */
export const storedView = (store) => (typeof store.oneRead === "function" ? store.oneRead(store) : store);

export async function readStoredNote({ view, session, privacy, path, start = false, plain = false, follow = false }) {
  const { rules, overrides } = privacy;
  // The old access file is not a note: the rules are the rows'.
  const readable = (at) => at.toLowerCase() !== PRIVACY_KEY && canSee(at, session.scope, rules, overrides, session.grantedGroups);

  try {
    // Looked up whether or not it may be read, and read only then.
    let at = path;
    const found = await present(view, path);
    if (!found || !readable(path)) {
      if (!follow) return { outcome: "missing" };
      const landed = forwardPath(await readForwarding(view, { strict: true }), path);
      if (found || landed === null || landed === path || !readable(landed)) return { outcome: "missing" };
      at = landed;
    }
    const object = await getWithLegacyFallback(view, at);
    // Gone since the row was read; a store that cannot answer throws.
    if (!object) return { outcome: "missing" };
    if (typeof object.size === "number" && object.size > STORED_READ_BYTES) return { outcome: "too_large" };
    const text = await object.text();
    const encrypted = isEncryptedNote(text);
    const live = !plain && !encrypted && collaborationSupported(view) && collaborationEligible(at, text);
    const collaboration = live ? await (start ? readDocument : readDocumentIfStarted)(view, at) : null;
    const visibility = effectiveVisibility(at, rules, overrides);
    const inherited = visibilityOf(at, rules);
    const noteId = typeof view.noteIdAt === "function" ? await view.noteIdAt(at) : null;
    return {
      outcome: "read",
      markdownText: text,
      note: {
        kind: "file",
        path: at,
        text: collaboration?.text ?? text,
        ...(typeof noteId === "string" ? { noteId } : {}),
        etag: collaboration?.etag ?? object.etag,
        ...(collaboration ? { rawEtag: collaboration.rawEtag, documentId: collaboration.documentId } : {}),
        visibility,
        inherited,
        exception: visibility !== inherited,
        readOnly: encrypted,
        encrypted,
      },
    };
  } catch (error) {
    console.warn(JSON.stringify({ event: "stored_read_failed", error: error instanceof Error ? error.name : "unknown" }));
    return { outcome: "unavailable" };
  }
}
