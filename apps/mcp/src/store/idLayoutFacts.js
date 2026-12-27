/**
 * Pure facts the id layer (`idLayout.js`) uses: whether a body can be sent twice, its size in bytes, and the
 * precondition a keyed write compares. Kept apart so the id layer stays under its review threshold.
 */

/** Bodies that can be sent twice. A stream is read once. */
export function replayable(body) {
  if (typeof body === "string" || body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return true;
  return typeof Blob !== "undefined" && body instanceof Blob;
}

/** A body's size in bytes, or `undefined` for a stream, whose size is not known before it is read. */
export function sizeOf(body) {
  if (typeof body === "string") return new TextEncoder().encode(body).byteLength;
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return body.byteLength;
  if (typeof Blob !== "undefined" && body instanceof Blob) return body.size;
  return undefined;
}

/**
 * The precondition a write against a keyed note compares: the etag given, or,
 * for a client still holding the path's etag from before the note was keyed,
 * the key's etag while the note has not changed since (`legacyEtag`).
 */
export function keyedExpectation(entry, expected) {
  if (expected === undefined) return undefined;
  if (expected !== entry.etag && typeof entry.legacyEtag === "string" && expected === entry.legacyEtag) {
    return entry.etag;
  }
  return expected;
}
