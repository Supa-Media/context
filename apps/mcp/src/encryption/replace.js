/**
 * Whether one stored envelope may be replaced by another, without a key (`docs/decisions/encryption.md`). A
 * passphrase-locked note is opened and sealed again on the person's device, so the app sends ciphertext and nothing here
 * can read it. What is checked is that the save is another envelope for exactly the people who could open the last one.
 */

import { isEncryptedNote } from "./format.js";

/** The fence an envelope's JSON block opens with (`format.js` `renderEncryptedNote`). */
const FENCE = "```context-encrypted";

const unmarked = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

/** The recipients a well-formed v1 envelope names, sorted, as one string; `null` for anything that isn't one. */
function recipientsOf(text) {
  if (!isEncryptedNote(text)) return null;
  const body = unmarked(text);
  const start = body.indexOf(FENCE);
  const from = start < 0 ? -1 : body.indexOf("\n", start);
  const end = from < 0 ? -1 : body.indexOf("\n```", from);
  if (end < 0) return null;
  let envelope;
  try {
    envelope = JSON.parse(body.slice(from + 1, end));
  } catch {
    return null;
  }
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) return null;
  if (envelope.v !== 1 || envelope.alg !== "A256GCM") return null;
  if (typeof envelope.iv !== "string" || typeof envelope.ct !== "string") return null;
  if (typeof envelope.aad !== "string" || envelope.aad === "") return null;
  if (!Array.isArray(envelope.recipients) || envelope.recipients.length === 0) return null;
  const named = [];
  for (const one of envelope.recipients) {
    if (!one || typeof one !== "object" || Array.isArray(one)) return null;
    if (typeof one.kind !== "string" || typeof one.id !== "string" || one.alg !== "A256GCM") return null;
    if (typeof one.iv !== "string" || typeof one.wrapped !== "string") return null;
    named.push(JSON.stringify([one.kind, one.id]));
  }
  return named.sort().join("\n");
}

/**
 * The document with its JSON block taken out. Two saves of one locked note differ nowhere else, so words slipped in
 * around a real envelope, for the storage provider to read, show here.
 */
function around(text) {
  const body = unmarked(text);
  if (!body.startsWith("---")) return null;
  const front = body.indexOf("\n---", 3);
  const fence = front < 0 ? -1 : body.indexOf(FENCE, front + 4);
  const from = fence < 0 ? -1 : body.indexOf("\n", fence);
  const end = from < 0 ? -1 : body.indexOf("\n```", from);
  return end < 0 ? null : body.slice(0, from) + body.slice(end);
}

/**
 * May `next` replace `stored`, a note stored encrypted? Only where both are well-formed envelopes naming the same
 * recipients and differing nowhere but the ciphertext: an edit, or a changed passphrase. Plaintext never does, and a
 * stored envelope that can't be read is never written over.
 */
export function mayReplaceEncrypted(stored, next) {
  const had = recipientsOf(stored);
  const has = recipientsOf(next);
  if (had === null || has === null || had !== has) return false;
  const shape = around(stored);
  return shape !== null && shape === around(next);
}
