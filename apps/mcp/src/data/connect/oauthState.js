/**
 * The signed `state` an app's sign-in page carries back (Meta's, and any later "Connect with …" source): this
 * workspace, this owner, this source's `about.md` note and this app, for 30 minutes, under an HMAC key of its own
 * derived from the gateway secret. The return is refused unless the state's signature holds, it is fresh, it names
 * the app being finished, and its workspace and person are the session's own; so a link started by someone else, for
 * another workspace or for another app, binds nothing. GitHub keeps its own install state (`githubApp.js`).
 */

const STATE_MS = 30 * 60_000;
const INFO = new TextEncoder().encode("context data oauth state v1");
const APP = /^[a-z]{1,20}$/;

function b64url(bytes) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64(text) {
  return Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4)), (char) => char.charCodeAt(0));
}

async function stateKey(secret) {
  if (typeof secret !== "string" || secret.length < 16) throw new Error("no gateway secret");
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = await crypto.subtle.sign("HMAC", base, INFO);
  return await crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

/** The signed state for one app's sign-in. */
export async function oauthState({ secret, app, workspaceId, userId, noteId, nowMs }) {
  if (!APP.test(String(app))) throw new Error("bad app");
  const body = b64url(new TextEncoder().encode(JSON.stringify({ a: app, w: workspaceId, u: userId, n: noteId, e: nowMs + STATE_MS })));
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", await stateKey(secret), new TextEncoder().encode(body)));
  return `${body}.${b64url(mac)}`;
}

/** The state's fields when its signature holds, it is fresh and it is for `app`; otherwise null. */
export async function readOauthState({ secret, app, state, nowMs }) {
  if (typeof state !== "string" || state.length > 600 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(state)) return null;
  const [body, mac] = state.split(".");
  let fields;
  try {
    if (!(await crypto.subtle.verify("HMAC", await stateKey(secret), fromB64(mac), new TextEncoder().encode(body)))) return null;
    fields = JSON.parse(new TextDecoder().decode(fromB64(body)));
  } catch {
    return null;
  }
  if (fields?.a !== app || typeof fields.w !== "string" || typeof fields.u !== "string" || typeof fields.n !== "string" || !(fields.e > nowMs)) return null;
  return { workspaceId: fields.w, userId: fields.u, noteId: fields.n };
}
