/**
 * Meta (Facebook Pages, Instagram professional accounts and Meta ads), connected two ways
 * (`docs/decisions/data-and-metrics/meta.md`):
 *
 * - **"Connect with Meta"**, one click: the deployment's own Meta app (`META_DATA_APP_ID`, `META_DATA_APP_SECRET`,
 *   and `META_DATA_CONFIG_ID` when the app uses Facebook Login for Business), signed in through Meta's own page with
 *   a state signed for this workspace, this owner and this source (`oauthState.js`). The code Meta sends back is
 *   traded for a 60-day token, which is kept sealed with when it runs out.
 * - **A pasted token**, the stopgap while the app waits for Meta's review: a Business system user's token (it does
 *   not run out) or any user token with read permissions.
 *
 * Read-only, checked on connect and on every run: a token granted any permission outside `READ_PERMISSIONS`
 * (posting, messaging, managing ads or a business) is refused. Every call goes to `graph.facebook.com`, nothing an
 * owner writes names another host, and Meta's answers are numbers, ids, names and public links, never a caption.
 */

import { appJson } from "./appFetch.js";

export const META_NAME = "Meta";
/** The Graph API version every call names. Meta keeps each version for two years. */
export const META_API = "v25.0";
export const GRAPH = `https://graph.facebook.com/${META_API}`;
/** The permissions Context asks for and the only ones a kept token may hold. Each reads; none writes. */
export const READ_PERMISSIONS = Object.freeze(["public_profile", "pages_show_list", "pages_read_engagement", "read_insights", "instagram_basic", "instagram_manage_insights", "ads_read"]);
/** What Context asks for on Meta's sign-in page (`public_profile` comes with every sign-in). */
export const ASKED_PERMISSIONS = Object.freeze(READ_PERMISSIONS.filter((one) => one !== "public_profile"));
const TOKEN = /^[A-Za-z0-9_|.-]{20,500}$/;
const CODE = /^[A-Za-z0-9_#.-]{10,512}$/;
const DAY_MS = 86_400_000;
/** A token that runs out within this long makes each run say so, so an owner connects again in time. */
export const EXPIRY_WARN_MS = 7 * DAY_MS;

/** The deployment's Meta app, or null when it has none (a self-hosted install without one: paste a token). */
export function metaAppOf(env) {
  const id = String(env?.META_DATA_APP_ID ?? "").trim();
  const secret = String(env?.META_DATA_APP_SECRET ?? "").trim();
  const config = String(env?.META_DATA_CONFIG_ID ?? "").trim();
  if (!/^[0-9]{5,25}$/.test(id) || !/^[A-Za-z0-9]{16,64}$/.test(secret)) return null;
  return { id, secret, ...(/^[0-9]{5,25}$/.test(config) ? { config } : {}) };
}

/** The app's registered return on this deployment, or null when it names no https origin. */
export function metaCallbackUrl(env) {
  const origin = typeof env?.APP_ORIGIN === "string" ? env.APP_ORIGIN.replace(/\/+$/, "") : "";
  return /^https:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?$/.test(origin) ? `${origin}/data/meta/callback` : null;
}

/**
 * Meta's sign-in page, carrying the signed state back. Facebook Login for Business names a configuration (which
 * holds the permissions) instead of a scope list.
 */
export function metaAuthorizeUrl(app, state, env) {
  const redirect = metaCallbackUrl(env);
  if (redirect === null) return null;
  const query = new URLSearchParams({ client_id: app.id, redirect_uri: redirect, state, response_type: "code" });
  if (app.config) query.set("config_id", app.config);
  else query.set("scope", ASKED_PERMISSIONS.join(","));
  return `https://www.facebook.com/${META_API}/dialog/oauth?${query}`;
}

/** HMAC-SHA256 of the token under the app secret, which Meta checks when the app requires it. */
export async function appSecretProof(token, secret) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(token)));
  return [...mac].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * One Graph API read: `path` under the version, `params` as the query, the token in a header (never the URL, so no
 * log of a URL holds it). `{ok: true, body}` or `{ok: false, refused, said, code}`; `refused` is a token Meta no
 * longer takes (code 190) or a permission it lacks (10, 200-299).
 */
export async function graph({ token, path, params = {}, fetcher, proof = null }) {
  const query = new URLSearchParams(params);
  if (proof !== null) query.set("appsecret_proof", proof);
  const url = `${GRAPH}/${path}${query.size > 0 ? `?${query}` : ""}`;
  const answered = await appJson(fetcher, url, { headers: { authorization: `Bearer ${token}`, accept: "application/json" } }, META_NAME);
  if (answered.ok) return { ok: true, body: answered.body };
  return { ok: false, ...metaRefusal(answered) };
}

/** What Meta's error says, by its code only (its message can carry anything). */
function metaRefusal(answered) {
  const code = Number(answered.body?.error?.code);
  if (code === 190 || code === 102) return { refused: true, code, said: "Meta no longer takes this sign-in" };
  if (code === 10 || (code >= 200 && code < 300)) return { refused: false, denied: true, code, said: "Meta didn't let Context read this" };
  if (code === 4 || code === 17 || code === 32 || code === 613 || code === 80001 || code === 80002 || code === 80004) return { refused: false, throttled: true, code, said: "Meta asked Context to slow down" };
  if (code === 100) return { refused: false, invalid: true, code, said: "Meta didn't know a field Context asked for" };
  return { refused: answered.status === 401, code: Number.isFinite(code) ? code : null, said: answered.said ?? "Meta didn't answer" };
}

/** Why a token's granted permissions won't do, or null. */
export function permissionProblem(granted) {
  const extra = granted.filter((one) => !READ_PERMISSIONS.includes(one));
  if (extra.length > 0) return `That sign-in can change things on Meta (${extra.slice(0, 4).join(", ")}); give Context read permissions only (${ASKED_PERMISSIONS.join(", ")})`;
  if (!granted.some((one) => ["pages_read_engagement", "read_insights", "instagram_manage_insights", "ads_read"].includes(one))) {
    return "That sign-in can't read any insights; give it read_insights, instagram_manage_insights or ads_read";
  }
  return null;
}

/** The permissions a token holds right now: `{ok: true, granted}` or the refusal. */
export async function grantedOf({ token, fetcher, proof }) {
  const got = await graph({ token, path: "me/permissions", params: { limit: "100" }, fetcher, proof });
  if (!got.ok) return got;
  const data = Array.isArray(got.body?.data) ? got.body.data : [];
  const granted = data.filter((one) => one?.status === "granted" && typeof one?.permission === "string").map((one) => one.permission.slice(0, 80));
  return { ok: true, granted };
}

/** Meta's code traded for a 60-day token: `{ok: true, token, expires}` or `{ok: false, said}`. Nothing is logged. */
async function tradeCode({ app, code, env, fetcher, now }) {
  const redirect = metaCallbackUrl(env);
  if (redirect === null) return { ok: false, said: "This deployment has no address for Meta to send you back to" };
  const form = (fields) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams(fields).toString() });
  const short = await appJson(fetcher, `${GRAPH}/oauth/access_token`, form({ client_id: app.id, client_secret: app.secret, redirect_uri: redirect, code }), META_NAME);
  const first = short.ok && typeof short.body?.access_token === "string" ? short.body.access_token : "";
  if (!TOKEN.test(first)) return { ok: false, said: "Meta didn't confirm the sign-in; connect again" };
  const long = await appJson(fetcher, `${GRAPH}/oauth/access_token`, form({ grant_type: "fb_exchange_token", client_id: app.id, client_secret: app.secret, fb_exchange_token: first }), META_NAME);
  const token = long.ok && typeof long.body?.access_token === "string" ? long.body.access_token : "";
  if (!TOKEN.test(token)) return { ok: false, said: "Meta didn't hand over a lasting sign-in; connect again" };
  const seconds = Number(long.body?.expires_in);
  return { ok: true, token, expires: Number.isFinite(seconds) && seconds > 0 ? now + seconds * 1000 : null };
}

/**
 * What the owner brought, checked with Meta: `input.code` (back from Meta's sign-in page) or `input.key` (a pasted
 * token). `{ok: true, kept: {token, via, expires}}` or `{ok: false, said}`.
 */
export async function checkMeta(input, fetcher, env, now = Date.now()) {
  const app = metaAppOf(env);
  let kept;
  if (typeof input?.code === "string") {
    if (app === null) return { ok: false, said: "This deployment has no Meta app set up; paste a token instead" };
    if (!CODE.test(input.code)) return { ok: false, said: "Meta's answer was incomplete; connect again" };
    const traded = await tradeCode({ app, code: input.code, env, fetcher, now });
    if (!traded.ok) return traded;
    kept = { token: traded.token, via: "meta", expires: traded.expires };
  } else {
    const key = typeof input?.key === "string" ? input.key.trim() : "";
    if (!TOKEN.test(key)) return { ok: false, said: "That isn't a Meta access token; make one for a system user in Meta Business Settings" };
    kept = { token: key, via: "pasted", expires: null };
  }
  const proof = kept.via === "meta" ? await appSecretProof(kept.token, app.secret) : null;
  const granted = await grantedOf({ token: kept.token, fetcher, proof });
  if (!granted.ok) return { ok: false, said: granted.refused ? "Meta refused that token" : `${granted.said}; try again` };
  const problem = permissionProblem(granted.granted);
  if (problem !== null) return { ok: false, said: problem };
  return { ok: true, kept };
}
