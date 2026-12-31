/**
 * Keyed identifiers the gateway derives under its own secret root
 * (`search/qualityKeyObject.js`), which the control plane never holds: the Context usage source's
 * person ids (`usage/person.js`), and the client list that tells Tex's turns apart from other AI clients.
 *
 * The gateway's search timing and quality reporting to the control plane (HMAC'd searcher and hit
 * hashes for the admin console's search log) was removed for SUPA-93 on 2026-12-31: searches and opens
 * no longer cross to Convex.
 */

/** The clients that run a Tex turn. A search inside one of those turns is Tex's; any other client's is an AI client's. */
export const TEX_CLIENTS = new Set([
  "context_texts",
  "context_texts_group",
  "context_routines",
  "context_housekeeping",
  "context_dreams",
  "context_heartbeat",
  "context_note_run",
]);

const HKDF_INFO = "context-search-quality-v1";
const encoder = new TextEncoder();

/**
 * HKDF-SHA-256 (RFC 5869) to one 32-byte block, spelled with HMAC the way `store/managedEncryption.js` spells
 * its own: the gateway's crypto stays HMAC and digest calls. The empty salt is HashLen zeros, which HMAC pads to
 * the same key, so this is the WebCrypto HKDF with no salt, byte for byte (`__tests__` checks it against one).
 *
 * `hkdfInfo` names what the key is for, so one root gives the Context usage source (`usage/person.js`) and any
 * other use keys that never match each other.
 *
 * @param {string | null | undefined} root
 * @param {string} [hkdfInfo]
 * @returns {Promise<CryptoKey | null>}
 */
export async function deriveSearchQualityKey(root, hkdfInfo = HKDF_INFO) {
  if (typeof root !== "string" || root.length < 16) return null;
  const extract = await crypto.subtle.importKey("raw", new Uint8Array(32), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const prkBytes = new Uint8Array(await crypto.subtle.sign("HMAC", extract, encoder.encode(root)));
  const expand = await crypto.subtle.importKey("raw", prkBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const info = encoder.encode(hkdfInfo);
  const block = new Uint8Array(info.length + 1);
  block.set(info);
  block[info.length] = 1;
  const okm = new Uint8Array(await crypto.subtle.sign("HMAC", expand, block));
  return crypto.subtle.importKey("raw", okm, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}

/** 16 lowercase hex: the first 8 bytes of HMAC-SHA-256 under `key` over `text`. */
export async function searchMac(key, text) {
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(text)));
  let hex = "";
  for (const byte of mac.subarray(0, 8)) hex += byte.toString(16).padStart(2, "0");
  return hex;
}
