/**
 * The comment email's one-tap links (projects/doc-collaboration, part 1d): "turn off comment emails" and "mute this
 * thread", signed so a link works for its one person in its one workspace and nobody can make another.
 *
 * A link is `<gateway>/comments/email?l=<token>`; the token is `<payload>.<signature>`, both base64url. The payload is
 * `{w, u, a, n?, t?}`: the workspace, the account, the action (`off` | `mute`), and for `mute` the note id and thread.
 * The signature is HMAC-SHA-256 under a key derived from the gateway's secret with this file's own label, so the
 * secret signs nothing else through here and a token from any other signer is refused.
 *
 * The workspace object checks it (`serveComments.js`), not the route in front of it: the object is where the change
 * lands, and it also checks that `w` is itself, so a link signed for one workspace changes nothing in another. A link
 * does not expire, as an unsubscribe link must not; all it can do is turn email off or mute one thread, both undone
 * from the app or by an agent.
 */

const LABEL = "context/comment-email-link/v1";
export const EMAIL_LINK_PATH = "/comments/email";
export const LINK_ACTIONS = Object.freeze(["off", "mute"]);
const MAX_TOKEN = 600;

const encoder = new TextEncoder();

function toBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text) {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  try {
    const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

async function linkKey(secret) {
  if (typeof secret !== "string" || secret === "") return null;
  const base = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const derived = new Uint8Array(await crypto.subtle.sign("HMAC", base, encoder.encode(LABEL)));
  return await crypto.subtle.importKey("raw", derived, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

/** A signed token for `{w, u, a, n?, t?}`, or null without a secret. */
export async function signEmailLink(secret, { w, u, a, n, t }) {
  const key = await linkKey(secret);
  if (key === null || !LINK_ACTIONS.includes(a)) return null;
  const payload = encoder.encode(JSON.stringify(a === "mute" ? { w, u, a, n, t } : { w, u, a }));
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, payload));
  return `${toBase64Url(payload)}.${toBase64Url(signature)}`;
}

/** The payload of a token this secret signed, or null for anything else. */
export async function readEmailLink(secret, token) {
  if (typeof token !== "string" || token.length > MAX_TOKEN) return null;
  const [body, mac, extra] = token.split(".");
  if (extra !== undefined || !body || !mac) return null;
  const payload = fromBase64Url(body);
  const signature = fromBase64Url(mac);
  const key = await linkKey(secret);
  if (payload === null || signature === null || key === null) return null;
  if (!(await crypto.subtle.verify("HMAC", key, signature, payload))) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(payload));
    if (typeof parsed?.w !== "string" || typeof parsed?.u !== "string" || !LINK_ACTIONS.includes(parsed?.a)) return null;
    if (parsed.a === "mute" && (typeof parsed.n !== "string" || typeof parsed.t !== "string")) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** The full link for a token, on the gateway's own origin. */
export function emailLinkUrl(origin, token) {
  return `${origin}${EMAIL_LINK_PATH}?l=${encodeURIComponent(token)}`;
}
