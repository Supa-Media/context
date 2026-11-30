/**
 * Shopify, installed from Shopify's side: the App Store's or a store admin's Install, with no Context state to come
 * back with (`docs/decisions/data-and-metrics/shopify.md`, "Installed from Shopify"). Two public calls the app's own
 * pages make, before anyone has to be signed in, and one claim an owner makes once they are.
 *
 * - **`POST /shopify/install` `{query, nonce}`**: the query Shopify opened the app's URL with
 *   (`/data/shopify/install`), checked against the app's secret like every Shopify return (`readSignedShopifyQuery`).
 *   It answers Shopify's approve page on that store, full page, with an install state of its own label: the store and
 *   a hash of a nonce the page keeps in that browser tab, for ten minutes.
 * - **`POST /shopify/return` `{query, nonce?}`**: the callback's return, checked the same way. When its state is an
 *   install state, it must be fresh, for the store Shopify answered for, and for this tab's nonce, or it is refused;
 *   then the one-time code is traded at once (read scopes only, `checkShopifyApp`), and the token is sealed and kept in
 *   the store's index object (`shop_index_pending_put`) for twenty minutes. The page is handed a signed pending
 *   install naming only the store and that record: no code, no token. Any other state answers `{context: true}` and
 *   nothing is traded: it is a Connect begun in Context, which `shopify_finish` checks strictly against the signed-in
 *   owner. A bad Context state never becomes an install.
 * - **`shopify_claim`** (`route.js`, owners only): the signed pending install, once, into the source an owner names
 *   in a workspace they own. The record is taken (deleted) as it is read.
 *
 * Nothing here logs the code, the token, the nonce or the app's secret.
 */

import { json, corsResponse } from "../../http/responses.js";
import { checkShopifyApp } from "./shopify.js";
import { openConnection, sealConnection } from "./seal.js";
import { readShopifyFields, readShopifyReturn, readSignedShopifyQuery, shopifyAppOf, shopifyAuthorizeUrl, signShopifyFields } from "./shopifyApp.js";
import { callShopIndex } from "../sync/shopifyPrivacy.js";

export const SHOPIFY_INSTALL_PATH = "/shopify/install";
export const SHOPIFY_RETURN_PATH = "/shopify/return";
const INSTALL_LABEL = "context shopify app-store install v1";
const PENDING_LABEL = "context shopify pending install v1";
export const INSTALL_MS = 10 * 60_000;
export const PENDING_MS = 20 * 60_000;
const NONCE = /^[A-Za-z0-9_-]{32,128}$/;
const PENDING_ID = /^[A-Za-z0-9_-]{22}$/;
const MAX_BODY = 8192;

function b64url(bytes) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function nonceHash(nonce) {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(nonce))));
}

/** The seal's binding for a pending install: its own id, never a workspace's (Convex ids hold no `_`). */
const pendingSeal = (secret, id) => ({ secret, workspaceId: `pending_${id}`, app: "shopify" });

async function bodyOf(request) {
  const text = await request.text().catch(() => "");
  if (text.length === 0 || text.length > MAX_BODY) return null;
  try {
    const body = JSON.parse(text);
    return body !== null && typeof body === "object" && typeof body.query === "string" ? body : null;
  } catch {
    return null;
  }
}

const refused = (message) => json({ error: "refused", message }, 400);

/** `POST /shopify/install` and `POST /shopify/return`: public, the app's secret's signature is the whole authority. */
export async function shopifyInstallResponse(request, env, nowMs = Date.now()) {
  if (request.method === "OPTIONS") return corsResponse();
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const app = shopifyAppOf(env);
  if (app === null) return json({ error: "not_available", message: "This deployment has no Shopify app set up." }, 501);
  const body = await bodyOf(request);
  if (body === null) return json({ error: "invalid_request" }, 400);
  const nonce = typeof body.nonce === "string" && NONCE.test(body.nonce) ? body.nonce : null;
  const path = new URL(request.url).pathname;
  if (path === SHOPIFY_INSTALL_PATH) return await startInstall({ app, env, query: body.query, nonce, nowMs });
  return await answerReturn({ app, env, query: body.query, nonce, nowMs });
}

/** Shopify opened the app's URL: its signature holds, so the approve page on that store, bound to this tab's nonce. */
async function startInstall({ app, env, query, nonce, nowMs }) {
  if (nonce === null) return json({ error: "invalid_request" }, 400);
  const signed = await readSignedShopifyQuery({ app, query, nowMs });
  if (signed === null) return refused("Shopify's link couldn't be checked. Open Context again from your Shopify admin.");
  const state = await signShopifyFields({ secret: env?.GATEWAY_SECRET, label: INSTALL_LABEL, fields: { s: signed.store, h: await nonceHash(nonce), e: nowMs + INSTALL_MS } });
  return json({ url: shopifyAuthorizeUrl({ app, store: signed.store, state, env }) });
}

/** Shopify's return. An install's: checked, traded, sealed and kept; the page gets a pending install. Else Context's. */
async function answerReturn({ app, env, query, nonce, nowMs }) {
  const back = await readShopifyReturn({ app, query, nowMs });
  if (back === null) return refused("Shopify's answer couldn't be checked. Install Context again from Shopify.");
  const install = await readShopifyFields({ secret: env?.GATEWAY_SECRET, label: INSTALL_LABEL, signed: back.state });
  // Not an install state: a Connect begun in Context, finished (and its state checked) by the signed-in owner.
  if (install === null) return json({ context: true });
  if (!(install.e > nowMs)) return refused("This Shopify install has expired. Open Context again from your Shopify admin.");
  if (install.s !== back.store) return refused("Shopify answered for a different store than the one being installed.");
  if (nonce === null || typeof install.h !== "string" || install.h !== (await nonceHash(nonce))) {
    return refused("This Shopify install was started in another browser. Open Context again from your Shopify admin.");
  }
  // The store's index object trades the code at once (read scopes only) and keeps the token sealed, never this page.
  const id = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const expiresAt = nowMs + PENDING_MS;
  const kept = await callShopIndex(env, back.store, "shop_index_install", { id, code: back.code }).catch(() => null);
  if (kept?.body?.error === "refused") return refused(typeof kept.body.said === "string" ? kept.body.said : "Shopify didn't confirm the install.");
  if (kept?.status !== 200 || kept.body?.kept !== true) return json({ error: "unavailable", message: "Context couldn't hold this install just now. Open Context again from your Shopify admin." }, 503);
  console.log(JSON.stringify({ event: "shopify_install_pending" }));
  const pending = await signShopifyFields({ secret: env?.GATEWAY_SECRET, label: PENDING_LABEL, fields: { s: back.store, i: id, e: expiresAt } });
  return json({ pending, store: back.store });
}

/**
 * A pending install, taken once: `{ok: true, store, kept}` (the traded token, opened) or `{ok: false, said}`. The
 * record is deleted as it is read, so a pending install connects at most one workspace.
 */
export async function takePendingInstall({ env, pending, nowMs }) {
  const fields = await readShopifyFields({ secret: env?.GATEWAY_SECRET, label: PENDING_LABEL, signed: pending });
  const expired = { ok: false, said: "This Shopify install has expired. Open Context again from your Shopify admin." };
  if (fields === null || typeof fields.s !== "string" || typeof fields.i !== "string" || !PENDING_ID.test(fields.i) || !(fields.e > nowMs)) return expired;
  const taken = await callShopIndex(env, fields.s, "shop_index_pending_take", { id: fields.i }).catch(() => null);
  if (taken?.status !== 200 || typeof taken.body?.sealed !== "string") return expired;
  const kept = await openConnection(taken.body.sealed, pendingSeal(env?.GATEWAY_SECRET, fields.i)).catch(() => null);
  if (kept === null || kept.store !== fields.s || typeof kept.token !== "string") return expired;
  return { ok: true, store: fields.s, kept };
}

/**
 * The store's index object's half (`sync/object.js`, `shop_index_install`): the code traded and confirmed read-only
 * (`checkShopifyApp`, which refuses a token that can write), then sealed under the pending install's own id.
 * `{ok: true, sealed}` or `{ok: false, said}`.
 */
export async function tradePendingInstall({ store, id, code, fetcher, env, nowMs }) {
  if (typeof id !== "string" || !PENDING_ID.test(id)) return { ok: false, said: "bad call" };
  const checked = await checkShopifyApp({ code, account: store }, fetcher, env, nowMs);
  if (!checked.ok) return { ok: false, said: `${checked.said}.` };
  try {
    return { ok: true, sealed: await sealConnection(checked.kept, pendingSeal(env?.GATEWAY_SECRET, id)) };
  } catch {
    return { ok: false, said: "This deployment can't keep a key." };
  }
}
