/**
 * Shopify, connected with one click through the deployment's own public Shopify app (`SHOPIFY_DATA_CLIENT_ID`,
 * `SHOPIFY_DATA_CLIENT_SECRET`, Worker secrets set from GitHub on deploy). `docs/decisions/data-and-metrics/shopify.md`.
 *
 * - **Approve, bound to the owner who asked.** The owner names their store; the gateway answers Shopify's approve
 *   page on that store, with a `state` signed for this workspace, this person, this source and this store, for 30
 *   minutes. Shopify sends the owner back with a one-time code, the store, a timestamp and an `hmac` over all of them
 *   made with the app's secret. The gateway checks that signature, that the state is the owner's own and fresh, and
 *   that Shopify answered for the store the state names, before the code is traded. A code from somebody else's
 *   link, or for another store, binds nothing.
 * - **Tokens that expire and refresh** (Shopify's rule for public apps): the trade asks for an expiring offline token,
 *   an hour long, with a refresh token. Each run refreshes it when it is close to expiring; the refresh hands back a
 *   new refresh token too, which the sync object seals and keeps at once (`rekey`), before anything else is read.
 * - **Only read scopes are asked for**, and a run still refuses a token that can write (`shopify.js`).
 * - **The privacy webhooks every public app must answer** are checked with the app's secret and acted on
 *   (`shopifyWebhookResponse`): Context keeps no customer's name, email or id, only a one-way code in the store
 *   owner's own sheets, which a redact blanks, and a store's token, which its uninstall forgets.
 */

import { appJson } from "./appFetch.js";
import { storeOf } from "./shopify.js";
import { callDataSync, dataSyncStub } from "../sync/object.js";
import { callShopIndex, readPrivacyPayload } from "../sync/shopifyPrivacy.js";

const NAME = "Shopify";
/**
 * What Context asks a store for. Read-only, every one, and exactly the app's `[access_scopes]` in `shopify.app.toml`
 * (a test holds them equal): asking for a scope the app was not granted fails the approval page. `read_all_orders`
 * (orders older than 60 days) joins both once Shopify grants it.
 */
export const SHOPIFY_SCOPES = "read_orders,read_customers,read_reports";
const STATE_MS = 30 * 60_000;
const STATE_INFO = "context shopify install state v1";
const CODE = /^[A-Za-z0-9_-]{8,200}$/;
/** A return older than this is refused, whatever its signature. */
const RETURN_MS = 24 * 3_600_000;
/** A token this close to expiring is refreshed before a run reads with it. */
const REFRESH_BEFORE_MS = 5 * 60_000;
export const SHOPIFY_WEBHOOK_PATH = "/shopify/webhooks";
const WEBHOOK_TOPICS = new Set(["customers/data_request", "customers/redact", "shop/redact", "app/uninstalled"]);

/** The deployment's Shopify app, or null when it has none (a self-hosted install without one). */
export function shopifyAppOf(env) {
  const clientId = String(env?.SHOPIFY_DATA_CLIENT_ID ?? "").trim();
  const clientSecret = String(env?.SHOPIFY_DATA_CLIENT_SECRET ?? "").trim();
  if (!/^[A-Za-z0-9]{16,64}$/.test(clientId) || clientSecret.length < 16) return null;
  return { clientId, clientSecret };
}

function b64url(bytes) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64(text) {
  return Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4)), (char) => char.charCodeAt(0));
}

async function hmacKey(secret, usages) {
  return await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, usages);
}

async function labelKey(secret, info) {
  if (typeof secret !== "string" || secret.length < 16) throw new Error("no gateway secret");
  // One HMAC step over the label: a key of its own, apart from every other use of the gateway secret.
  const bytes = await crypto.subtle.sign("HMAC", await hmacKey(secret, ["sign"]), info);
  return await crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

/**
 * `fields` signed under the gateway secret with a key of `label`'s own: `<body>.<mac>`, base64url. Each kind of
 * signed thing (this state, an App Store install's state, a pending install) has its own label, so one never reads
 * as another.
 */
export async function signShopifyFields({ secret, label, fields }) {
  const body = b64url(new TextEncoder().encode(JSON.stringify(fields)));
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", await labelKey(secret, new TextEncoder().encode(label)), new TextEncoder().encode(body)));
  return `${body}.${b64url(mac)}`;
}

/** The fields `signShopifyFields` signed under `label`, when the signature holds; null for anything else. */
export async function readShopifyFields({ secret, label, signed }) {
  if (typeof signed !== "string" || signed.length > 700 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(signed)) return null;
  const [body, mac] = signed.split(".");
  try {
    if (!(await crypto.subtle.verify("HMAC", await labelKey(secret, new TextEncoder().encode(label)), fromB64(mac), new TextEncoder().encode(body)))) return null;
    const fields = JSON.parse(new TextDecoder().decode(fromB64(body)));
    return fields !== null && typeof fields === "object" ? fields : null;
  } catch {
    return null;
  }
}

/** The signed state: this workspace, this person, this source's about.md note and this store, for 30 minutes. */
export async function shopifyState({ secret, workspaceId, userId, noteId, store, nowMs }) {
  return await signShopifyFields({ secret, label: STATE_INFO, fields: { w: workspaceId, u: userId, n: noteId, s: store, e: nowMs + STATE_MS } });
}

/** The state's fields when its signature holds and it is still fresh, or null. */
export async function readShopifyState({ secret, state, nowMs }) {
  const fields = await readShopifyFields({ secret, label: STATE_INFO, signed: state });
  if (fields === null) return null;
  if (typeof fields?.w !== "string" || typeof fields.u !== "string" || typeof fields.n !== "string" || storeOf(fields.s) !== fields.s || !(fields.e > nowMs)) return null;
  return { workspaceId: fields.w, userId: fields.u, noteId: fields.n, store: fields.s };
}

/** The app's callback on this deployment: Shopify sends the owner back to it. Null without an https origin. */
export function shopifyCallbackUrl(env) {
  const origin = typeof env?.APP_ORIGIN === "string" ? env.APP_ORIGIN.replace(/\/+$/, "") : "";
  return /^https:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?$/.test(origin) ? `${origin}/data/shopify/callback` : null;
}

/** Shopify's approve page on the owner's store, carrying the signed state back. Offline access: no per-user grant. */
export function shopifyAuthorizeUrl({ app, store, state, env }) {
  const redirect = shopifyCallbackUrl(env);
  const query = new URLSearchParams({ client_id: app.clientId, scope: SHOPIFY_SCOPES, state, ...(redirect === null ? {} : { redirect_uri: redirect }) });
  return `https://${store}/admin/oauth/authorize?${query}`;
}

const hex = (bytes) => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/** Both strings the same, read in full whatever differs first. */
function sameText(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Shopify's return, as the callback's query string, checked: its `hmac` over every other parameter (sorted, joined
 * `key=value` by `&`) made with the app's secret, a timestamp within a day, a store address, and a code. `{code,
 * store, state}`, or null for anything else.
 */
export async function readShopifyReturn({ app, query, nowMs }) {
  const signed = await readSignedShopifyQuery({ app, query, nowMs });
  if (signed === null) return null;
  const { params, store } = signed;
  const code = params.get("code") ?? "";
  const state = params.get("state") ?? "";
  if (!CODE.test(code) || state === "") return null;
  return { code, store, state };
}

/**
 * Any query Shopify signs with the app's secret, checked: the return above, or the launch Shopify opens the app's
 * URL with after an install from the App Store or the store's admin (`shop`, `timestamp`, `host`, `hmac`, no code).
 * Its `hmac` over every other parameter holds, its timestamp is within a day, and `shop` is a store address.
 * `{params, store}`, or null for anything else.
 */
export async function readSignedShopifyQuery({ app, query, nowMs }) {
  if (typeof query !== "string" || query.length > 4096) return null;
  const params = new URLSearchParams(query.replace(/^\?/, ""));
  const mac = params.get("hmac") ?? "";
  if (!/^[0-9a-f]{64}$/.test(mac)) return null;
  const pairs = [];
  for (const [key, value] of params) if (key !== "hmac" && key !== "signature") pairs.push([key, value]);
  pairs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const message = pairs.map(([key, value]) => `${key}=${value}`).join("&");
  const made = hex(new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(app.clientSecret, ["sign"]), new TextEncoder().encode(message))));
  if (!sameText(made, mac)) return null;
  const at = Number(params.get("timestamp")) * 1000;
  if (!Number.isFinite(at) || Math.abs(nowMs - at) > RETURN_MS) return null;
  const store = storeOf(params.get("shop"));
  if (store === null || store !== String(params.get("shop")).toLowerCase()) return null;
  return { params, store };
}

/** A token answer as what is kept: the token, and when it and its refresh token expire. Or null. */
function keptOf(store, body, nowMs) {
  const token = body?.access_token;
  if (typeof token !== "string" || token === "" || token.length > 400) return null;
  const kept = { store, token, oauth: true, scope: typeof body.scope === "string" ? body.scope.slice(0, 400) : "" };
  if (typeof body.refresh_token === "string" && body.refresh_token !== "" && body.refresh_token.length <= 400) {
    kept.refresh = body.refresh_token;
    if (Number.isFinite(body.expires_in)) kept.expiresAt = nowMs + body.expires_in * 1000;
    if (Number.isFinite(body.refresh_token_expires_in)) kept.refreshExpiresAt = nowMs + body.refresh_token_expires_in * 1000;
  }
  return kept;
}

const tokenCall = (store, body, fetcher) =>
  appJson(fetcher, `https://${store}/admin/oauth/access_token`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) }, NAME);

/** Shopify's one-time code traded for an expiring offline token: `{ok: true, kept}` or `{ok: false, said}`. */
export async function tradeShopifyCode({ app, store, code, fetcher, nowMs }) {
  const traded = await tokenCall(store, { client_id: app.clientId, client_secret: app.clientSecret, code, expiring: 1 }, fetcher);
  if (!traded.ok) return { ok: false, said: traded.status === 400 || traded.status === 401 ? "Shopify didn't accept that approval; connect Shopify again" : traded.said };
  const kept = keptOf(store, traded.body, nowMs);
  return kept === null ? { ok: false, said: "Shopify didn't hand back a token" } : { ok: true, kept };
}

/**
 * The token a run reads with: the kept one while it has more than five minutes left, else a refreshed one, whose
 * new refresh token is kept (`rekey`) before the run goes on. `{ok: true, token}` or `{ok: false, said, refused}`.
 */
export async function shopifyRunToken({ kept, env, fetcher, nowMs, rekey }) {
  if (typeof kept?.refresh !== "string") return { ok: true, token: kept.token };
  if (Number.isFinite(kept.expiresAt) && kept.expiresAt - nowMs > REFRESH_BEFORE_MS) return { ok: true, token: kept.token };
  const app = shopifyAppOf(env);
  if (app === null) return { ok: false, refused: false, said: "This deployment has no Shopify app set up" };
  const refreshed = await tokenCall(kept.store, { client_id: app.clientId, client_secret: app.clientSecret, grant_type: "refresh_token", refresh_token: kept.refresh }, fetcher);
  if (!refreshed.ok) {
    const refused = refreshed.status === 400 || refreshed.status === 401 || refreshed.status === 403;
    return { ok: false, refused, said: refused ? "Shopify no longer lets Context read this store; it was uninstalled or its approval ran out" : refreshed.said };
  }
  const next = keptOf(kept.store, refreshed.body, nowMs);
  if (next === null) return { ok: false, refused: false, said: "Shopify didn't hand back a token" };
  // The old refresh token may already be spent: the new one is kept before anything else can fail.
  if (typeof rekey === "function") await rekey(next);
  return { ok: true, token: next.token };
}

/**
 * `POST /shopify/webhooks`: the privacy webhooks Shopify sends every public app, and its uninstall. The body is
 * checked against `X-Shopify-Hmac-Sha256` with the app's secret (401 when it doesn't hold), then acted on
 * (`data/sync/shopifyPrivacy.js`): a customer's rows stripped, a store's token forgotten, and only then answered 200.
 * Work that couldn't finish answers 500, so Shopify sends it again. Nothing from it is logged but the topic and counts.
 */
export async function shopifyWebhookResponse(request, env) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const app = shopifyAppOf(env);
  if (app === null) return new Response(null, { status: 501 });
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > 256 * 1024) return new Response(null, { status: 413 });
  const sent = request.headers.get("x-shopify-hmac-sha256") ?? "";
  const made = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(app.clientSecret, ["sign"]), bytes));
  let encoded = "";
  for (const byte of made) encoded += String.fromCharCode(byte);
  if (!sameText(btoa(encoded), sent)) return new Response(null, { status: 401 });
  const said = String(request.headers.get("x-shopify-topic") ?? "");
  const topic = WEBHOOK_TOPICS.has(said) ? said : "other";
  let done;
  try {
    done = await actOnWebhook(topic, bytes, env);
  } catch {
    done = { ok: false, workspaces: 0 };
  }
  console.log(JSON.stringify({ event: "shopify_webhook", topic, ok: done.ok, workspaces: done.workspaces, ...(Number.isFinite(done.rows) ? { rows: done.rows } : {}) }));
  return new Response(null, { status: done.ok ? 200 : 500 });
}

/** One checked webhook's work, on every workspace the store's index names. `{ok, workspaces, rows?}`. */
async function actOnWebhook(topic, bytes, env) {
  if (topic === "customers/data_request" || topic === "other") return { ok: true, workspaces: 0 };
  const asked = readPrivacyPayload(bytes);
  // Signed by Shopify but naming no store: nothing can be found by it, and sending it again won't change that.
  if (asked === null) return { ok: true, workspaces: 0 };
  const index = await callShopIndex(env, asked.store, "shop_index_list");
  if (index === null) return { ok: true, workspaces: 0 };
  if (index.status !== 200 || !Array.isArray(index.body?.workspaces)) return { ok: false, workspaces: 0 };
  const workspaces = index.body.workspaces;
  let ok = true;
  let rows = 0;
  for (const workspaceId of workspaces) {
    const stub = dataSyncStub(env, workspaceId);
    if (stub === null) continue;
    if (topic === "app/uninstalled" || topic === "shop/redact") {
      const forgot = await callDataSync(stub, "shopify_forget", { workspaceId, store: asked.store });
      if (forgot.status !== 200 || forgot.body?.error) ok = false;
    }
    if (topic === "customers/redact" || topic === "shop/redact") {
      const fields = topic === "shop/redact" ? { all: true } : { customerId: asked.customerId, orders: asked.orders };
      const redacted = await callDataSync(stub, "shopify_redact", { workspaceId, store: asked.store, ...fields });
      if (redacted.status !== 200 || redacted.body?.error || redacted.body?.failed > 0) ok = false;
      if (Number.isFinite(redacted.body?.redacted)) rows += redacted.body.redacted;
    }
  }
  // The store's index goes only once every workspace in it is done, so a retry still finds them.
  if (ok && topic === "shop/redact") {
    const dropped = await callShopIndex(env, asked.store, "shop_index_drop");
    if (dropped?.status !== 200) ok = false;
  }
  return { ok, workspaces: workspaces.length, ...(topic === "app/uninstalled" ? {} : { rows }) };
}
