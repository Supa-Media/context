/**
 * Client vocabulary and key derivation shared by the gateway's usage accounting.
 *
 * Until 2026-12-31 this module also built the search-quality log posted to Convex (`search/qualityKeyObject.js`
 * kept its root). SUPA-93 moved the gateway's search timing to Analytics Engine (`observability/callCounts.js`) and
 * retired the Convex actor/hit pairing; what remains here is what the Context usage source still uses:
 *
 * - `TEX_CLIENTS`: the clients that run a Tex turn. Search opens and usage marks tell Tex's turns from other AI
 *   clients (`search/opens.js`, `mcp/usage.js`, `controlPlane/changeReporters.js`).
 * - `deriveSearchQualityKey` / `searchMac`: HMAC-SHA-256 under a key derived with HKDF (info supplied by the caller)
 *   from the same random root kept in a Durable Object of its own (`search/qualityKeyObject.js`, binding
 *   `SEARCH_QUALITY_KEY`). The control plane never reaches that root, so the Context usage source's person ids
 *   (`usage/person.js`, info `context-usage-person-v1`) name no account. The function names predate the retirement
 *   of the quality log; the binding and object name stay because changing them would rotate every person id.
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

/** Who a gateway search is: Tex's own turn, or an AI client. */
export function searchWhoOf(actor) {
  return TEX_CLIENTS.has(actor?.clientId) ? "tex" : "ai";
}

const HKDF_INFO = "context-key-v1";
const encoder = new TextEncoder();

/**
 * HKDF-SHA-256 (RFC 5869) to one 32-byte block, spelled with HMAC the way `store/managedEncryption.js` spells
 * its own: the gateway's crypto stays HMAC and digest calls. The empty salt is HashLen zeros, which HMAC pads to
 * the same key, so this is the WebCrypto HKDF with no salt, byte for byte (`__tests__` checks it against one).
 *
 * `hkdfInfo` names what the key is for, so one root gives keys that never match each other (the usage person key
 * passes its own info).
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
