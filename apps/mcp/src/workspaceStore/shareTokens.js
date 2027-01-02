/**
 * A share link's token, and how the gateway finds the workspace object that holds the link (`shareLinks.js` is the
 * table, `shareLinkOpens.js` what an open answers).
 *
 * **How a link finds its object.** A link made here names its workspace in front of the secret,
 * `cst1.<workspaceId>.<secret>`, the way sign-in tokens name their person object (`access.js` `objectToken`): the
 * gateway goes straight to that object with the token's hash. An older link (64 hex characters, minted by the control
 * plane) does not name it, so it is found through `share:<sha256>` (`shareIndexName`), one small object per old link
 * holding the workspace id and nothing else, written by the workspace object itself when the link is carried to it.
 *
 * The workspace id is a locator, never proof. The object answers only for a hash it holds, and the hash covers the
 * whole token, id included, so a token from workspace A sent to workspace B, or a tampered id, finds no row and gets
 * the same answer as a token that never existed.
 *
 * **Nothing keeps a token.** The secret is worked out from the share's id with a key only the gateway has
 * (`shareLinkToken`), so an owner can copy their link again and no store could give it away. Another key gives every
 * link another secret: the ones already sent keep opening by their hash, and a copied one's hash is added first
 * (`shareLinks.js` `token`).
 */

import { TOKEN_HASH } from "./access.js";

export const SHARE_TOKEN_PREFIX = "cst1";
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const OBJECT_SHARE_TOKEN = /^cst1\.([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{43})$/;
/** A link Convex minted: 32 random bytes, lowercase hex (`lib/gatewayAuth.ts` `randomOpaqueToken`). */
const LEGACY_SHARE_TOKEN = /^[0-9a-f]{64}$/;

export const SHARE_INDEX_OPS = Object.freeze({ SET: "share.index.set", GET: "share.index.get" });

export const isShareIndexCall = (op) => op === SHARE_INDEX_OPS.SET || op === SHARE_INDEX_OPS.GET;

/* --------------------------------- tokens --------------------------------- */

/** A new link's token for `workspaceId`. `secret` is 43 base64url characters (32 random bytes). */
export function shareObjectToken(workspaceId, secret) {
  if (typeof workspaceId !== "string" || !ID.test(workspaceId)) throw new TypeError("a share token names one workspace");
  if (typeof secret !== "string" || !SECRET.test(secret)) throw new TypeError("a share token's secret is 32 random bytes");
  return `${SHARE_TOKEN_PREFIX}.${workspaceId}.${secret}`;
}

const LABEL = "context-share-link-v1";

/**
 * The token of one share, worked out from its id. `key` is the gateway's own secret, and is never the key itself here:
 * the label keeps these apart from anything else made from it.
 */
export async function shareLinkToken(key, workspaceId, shareId) {
  if (typeof key !== "string" || key.length < 32) throw new TypeError("share links need the gateway's key");
  if (typeof shareId !== "string" || !ID.test(shareId)) throw new TypeError("a share link has an id");
  const bytes = new TextEncoder();
  const hmac = await crypto.subtle.importKey("raw", bytes.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const made = new Uint8Array(await crypto.subtle.sign("HMAC", hmac, bytes.encode(`${LABEL}\n${workspaceId}\n${shareId}`)));
  const secret = btoa(String.fromCharCode(...made)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return shareObjectToken(workspaceId, secret);
}

/** Shape only: `{format: "object", workspaceId}`, `{format: "legacy"}`, or null. Whether it is live is the object's answer. */
export function parseShareToken(token) {
  if (typeof token !== "string" || token.length > 256) return null;
  const match = OBJECT_SHARE_TOKEN.exec(token);
  if (match !== null) return { format: "object", workspaceId: match[1] };
  if (LEGACY_SHARE_TOKEN.test(token)) return { format: "legacy" };
  return null;
}

/** sha256 of a token, lowercase hex, as Convex's `hashToken` gives it. */
export async function shareTokenHash(token) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The index object for an old link: `share:<sha256>`. */
export function shareIndexName(tokenHash) {
  if (typeof tokenHash !== "string" || !TOKEN_HASH.test(tokenHash)) throw new TypeError("a share index is named by a token's sha256");
  return `share:${tokenHash}`;
}

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/* ---------------------------------- index --------------------------------- */

/**
 * The index object's side (`share:<sha256>`), over `sql`. It pins the hash it was first asked about and the workspace
 * it was first given; anything else is refused, so an index can never be pointed at another workspace.
 */
export function serveShareIndex(sql, op, fields) {
  sql.exec(`CREATE TABLE IF NOT EXISTS share_index (name TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  const read = (name) => all(sql.exec(`SELECT value FROM share_index WHERE name = ?`, name))[0]?.value ?? null;
  const refused = (message) => Response.json({ error: "refused", message }, { status: 422 });
  if (typeof fields.tokenHash !== "string" || !TOKEN_HASH.test(fields.tokenHash)) return refused("an index is named by a token's sha256");
  const hash = read("hash");
  if (hash !== null && hash !== fields.tokenHash) return refused("this index is another link's");
  if (op === SHARE_INDEX_OPS.GET) return Response.json({ workspaceId: hash === null ? null : read("workspace") });
  if (typeof fields.workspaceId !== "string" || !ID.test(fields.workspaceId)) return refused("an index names one workspace");
  const held = read("workspace");
  if (held !== null && held !== fields.workspaceId) return refused("this link belongs to another workspace");
  if (hash === null) sql.exec(`INSERT INTO share_index (name, value) VALUES ('hash', ?)`, fields.tokenHash);
  if (held === null) sql.exec(`INSERT INTO share_index (name, value) VALUES ('workspace', ?)`, fields.workspaceId);
  return Response.json({ workspaceId: fields.workspaceId });
}

/* -------------------------------- resolving ------------------------------- */

/**
 * Where a presented link is held and what it opens: `{workspaceId, answer}` with the object's `ws.sharelinks.open` answer,
 * or null for a token no object holds (a malformed one, an old one no index names). `objects(workspaceId)` and
 * `index(tokenHash)` are the gateway's clients (`api.js` `workspaceClient(...).shareLinks`, `shareIndexClient`).
 */
export async function resolveShareToken(token, { objects, index, reader = null, path = null }) {
  const parsed = parseShareToken(token);
  if (parsed === null) return null;
  const tokenHash = await shareTokenHash(token);
  const workspaceId = parsed.format === "object" ? parsed.workspaceId : await (index(tokenHash)?.get() ?? null);
  if (typeof workspaceId !== "string") return null;
  const object = objects(workspaceId);
  if (object === null) return null;
  return { workspaceId, answer: await object.open({ tokenHash, ...(reader ? { reader } : {}), ...(path ? { path } : {}) }) };
}
