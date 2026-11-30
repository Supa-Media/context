/**
 * One-click Shopify, the app's side (`apps/mcp/src/data/connect/shopifyApp.js`, `shopifyInstall.js`). Shopify's
 * approve page is always a full-page redirect in the same tab, never a window of its own (Shopify forbids a popup for
 * the OAuth an app needs). Two ways in:
 *
 * - **Begun in Context**: an owner names their store on the Data page; this tab remembers which workspace and source
 *   it was for (`SHOPIFY_CONNECT_KEY`, session storage, no secret), goes to Shopify's page, and Shopify sends it back
 *   to `/data/shopify/callback`, which finishes it with the gateway as that owner and opens the new source.
 * - **Installed from Shopify** (the App Store, or a store's admin): Shopify opens `/data/shopify/install`, which asks
 *   the gateway for the approve page against a nonce this tab keeps (`SHOPIFY_INSTALL_KEY`). Back on the callback, the
 *   gateway trades the code at once and hands the tab a pending install, naming only the store: the code and the
 *   token never stay in the browser. Signed in (or once signed in or up), the owner picks a workspace they own, and
 *   its Data page connects the store into a Shopify source there (`claim`).
 */

import { postDataSync } from "./dataSync";

/** What this tab remembers of a Connect begun in Context, across Shopify's page: which workspace and source. */
export const SHOPIFY_CONNECT_KEY = "context-shopify-connect";
/** What this tab remembers of an install begun on Shopify: its nonce, then the pending install the gateway handed back. */
export const SHOPIFY_INSTALL_KEY = "context-shopify-install";
/** A remembered step older than this is forgotten: Shopify's page, a sign-in and the claim fit well inside it. */
const REMEMBERED_MS = 30 * 60_000;
/** What the gateway answers when this deployment has no Shopify app of its own: the store's-own-app form is the way. */
export const NO_SHOPIFY_APP = "no-shopify-app";

type Token = (refresh: false | { rejected: string }) => Promise<string>;

export interface ShopifyCalls {
  /** Shopify's approve page on the owner's store, `NO_SHOPIFY_APP`, or the sentence saying why not. */
  readonly start: (about: string, store: string) => Promise<{ url: string } | string>;
  /** Shopify's return (the callback's whole query string), finished: null once connected, or why not. */
  readonly finish: (query: string) => Promise<string | null>;
  /** An install begun on Shopify, claimed into the source `about` names: null once connected, or why not. */
  readonly claim: (about: string, pending: string) => Promise<string | null>;
}

const said = (answer: { status: number; body: Record<string, unknown> | null } | null, fallback: string) =>
  answer !== null && typeof answer.body?.message === "string" && answer.body.message !== ""
    ? answer.body.message.slice(0, 500)
    : answer?.status === 403
      ? "Only this workspace's owners can connect Shopify."
      : fallback;

/** The two Shopify calls on the gateway's `POST /@slug/files/data-sync`, with the console grant. */
export function shopifyCalls(options: { url: string; workspaceId: string; token: Token; fetchImpl?: typeof fetch }): ShopifyCalls {
  const post = (payload: Record<string, unknown>) =>
    postDataSync({ url: options.url, token: options.token, payload: { workspaceId: options.workspaceId, ...payload }, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) });
  const unreachable = "Context couldn't reach Shopify's connection just now. Try again.";
  return {
    start: async (about, store) => {
      const answer = await post({ op: "shopify_start", about, store });
      if (answer?.status === 501) return NO_SHOPIFY_APP;
      const url = answer?.status === 200 ? answer.body?.url : null;
      return typeof url === "string" && /^https:\/\/[a-z0-9][a-z0-9-]*\.myshopify\.com\/admin\/oauth\/authorize\?/.test(url) ? { url } : said(answer, unreachable);
    },
    finish: async (query) => {
      const answer = await post({ op: "shopify_finish", query });
      return answer?.status === 200 ? null : said(answer, unreachable);
    },
    claim: async (about, pending) => {
      const answer = await post({ op: "shopify_claim", about, pending });
      return answer?.status === 200 ? null : said(answer, unreachable);
    },
  };
}

/**
 * The Connect form's one-click (`useDataMaking.tsx`): the store's folder and sheets when missing, then Shopify's
 * approve page, full page (`{ redirected: true }`: this tab is leaving), or, for an install already approved on
 * Shopify (`pendingStore`), the claim into that folder. Answers null once connected, `{ noApp: folder }` when this
 * deployment has no Shopify app of its own (the form then asks for the store's own app, into that same folder), or
 * the sentence saying why not.
 */
export interface ShopifyFlow {
  readonly begin: (store: string, onStep?: (step: "connecting") => void) => Promise<null | string | { noApp: string } | { redirected: true }>;
  /** The store of an install already approved on Shopify, waiting to be connected into this workspace. */
  readonly pendingStore?: string;
}

/** The callback address's query when it carries Shopify's return (a code, a state and a signature), or null. */
export function shopifyReturnOf(search: string): string | null {
  const params = new URLSearchParams(search.replace(/^\?/, ""));
  const ok = /^[A-Za-z0-9_-]{8,200}$/.test(params.get("code") ?? "") && (params.get("state") ?? "") !== "" && /^[0-9a-f]{64}$/.test(params.get("hmac") ?? "");
  return ok && search.length <= 4096 ? search.replace(/^\?/, "") : null;
}

/** The launch Shopify opens the app's URL with after an install (`shop`, `timestamp`, `hmac`, no code), or null. */
export function shopifyLaunchOf(search: string): string | null {
  const params = new URLSearchParams(search.replace(/^\?/, ""));
  const ok = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(params.get("shop") ?? "") && /^[0-9]{1,12}$/.test(params.get("timestamp") ?? "") && /^[0-9a-f]{64}$/.test(params.get("hmac") ?? "") && !params.has("code");
  return ok && search.length <= 4096 ? search.replace(/^\?/, "") : null;
}

/** Session storage, or null where there is none (a phone, a test without it). */
function storageOf(given?: Storage | null): Storage | null {
  if (given !== undefined) return given;
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** A Connect begun in Context: the workspace, its slug and the new source's folder. */
export interface ShopifyConnectRecord {
  readonly workspaceId: string;
  readonly slug: string;
  readonly folder: string;
}

/** An install begun on Shopify: its nonce until Shopify answers, then the pending install, and the workspace picked. */
export interface ShopifyInstallRecord {
  readonly nonce?: string;
  readonly pending?: string;
  readonly store?: string;
  readonly workspaceId?: string;
}

function remember(key: string, value: object, storage?: Storage | null) {
  storageOf(storage)?.setItem(key, JSON.stringify({ ...value, at: Date.now() }));
}

function recall(key: string, storage?: Storage | null): Record<string, unknown> | null {
  const store = storageOf(storage);
  try {
    const value = JSON.parse(store?.getItem(key) ?? "null") as Record<string, unknown> | null;
    if (value === null || typeof value !== "object" || typeof value.at !== "number" || Date.now() - value.at > REMEMBERED_MS) {
      store?.removeItem(key);
      return null;
    }
    return value;
  } catch {
    store?.removeItem(key);
    return null;
  }
}

export function forgetShopify(key: typeof SHOPIFY_CONNECT_KEY | typeof SHOPIFY_INSTALL_KEY, storage?: Storage | null) {
  storageOf(storage)?.removeItem(key);
}

export function rememberShopifyConnect(record: ShopifyConnectRecord, storage?: Storage | null) {
  remember(SHOPIFY_CONNECT_KEY, record, storage);
}

export function recalledShopifyConnect(storage?: Storage | null): ShopifyConnectRecord | null {
  const value = recall(SHOPIFY_CONNECT_KEY, storage);
  return value !== null && typeof value.workspaceId === "string" && typeof value.slug === "string" && typeof value.folder === "string" ? { workspaceId: value.workspaceId, slug: value.slug, folder: value.folder } : null;
}

export function rememberShopifyInstall(record: ShopifyInstallRecord, storage?: Storage | null) {
  remember(SHOPIFY_INSTALL_KEY, record, storage);
}

export function recalledShopifyInstall(storage?: Storage | null): ShopifyInstallRecord | null {
  const value = recall(SHOPIFY_INSTALL_KEY, storage);
  if (value === null) return null;
  const text = (field: string): string | undefined => (typeof value[field] === "string" ? (value[field] as string) : undefined);
  const nonce = text("nonce");
  const pending = text("pending");
  const store = text("store");
  const workspaceId = text("workspaceId");
  return { ...(nonce === undefined ? {} : { nonce }), ...(pending === undefined ? {} : { pending }), ...(store === undefined ? {} : { store }), ...(workspaceId === undefined ? {} : { workspaceId }) };
}

/** A fresh nonce for an install: 32 random bytes, base64url. */
export function newShopifyNonce(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Leaves for Shopify's approve page in this same tab: a full-page redirect, never a popup. */
export function goToShopify(url: string, assign: (url: string) => void = (to) => window.location.assign(to)) {
  assign(url);
}

const APPROVE_PAGE = /^https:\/\/[a-z0-9][a-z0-9-]*\.myshopify\.com\/admin\/oauth\/authorize\?/;

/** The gateway's two public Shopify calls, made before anyone need be signed in (`shopifyInstall.js`). */
export interface ShopifyPublicCalls {
  /** Shopify's launch, answered with its approve page: `{ url }`, or why not. */
  readonly install: (query: string, nonce: string) => Promise<{ url: string } | string>;
  /** Shopify's return: `{ pending, store }` for an install begun on Shopify, `"context"` for one begun in Context, or why not. */
  readonly back: (query: string, nonce: string | undefined) => Promise<{ pending: string; store: string } | "context" | string>;
}

export function shopifyPublicCalls(options: { mcpEndpoint: string; fetchImpl?: typeof fetch }): ShopifyPublicCalls {
  let origin: string | null = null;
  try {
    origin = new URL(options.mcpEndpoint).origin;
  } catch {
    origin = null;
  }
  const unreachable = "Context couldn't reach Shopify just now. Open Context again from your Shopify admin.";
  const post = async (path: string, body: Record<string, unknown>) => {
    const fetcher = options.fetchImpl ?? globalThis.fetch;
    if (origin === null || typeof fetcher !== "function") return null;
    try {
      const response = await fetcher(`${origin}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: response.status, body: (await response.json().catch(() => null)) as Record<string, unknown> | null };
    } catch {
      return null;
    }
  };
  return {
    install: async (query, nonce) => {
      const answer = await post("/shopify/install", { query, nonce });
      const url = answer?.status === 200 ? answer.body?.url : null;
      return typeof url === "string" && APPROVE_PAGE.test(url) ? { url } : said(answer, unreachable);
    },
    back: async (query, nonce) => {
      const answer = await post("/shopify/return", { query, ...(nonce === undefined ? {} : { nonce }) });
      if (answer?.status === 200 && answer.body?.context === true) return "context";
      const pending = answer?.status === 200 ? answer.body?.pending : null;
      const store = answer?.body?.store;
      return typeof pending === "string" && typeof store === "string" ? { pending, store } : said(answer, unreachable);
    },
  };
}

/** Whether an install approved on Shopify waits to be connected into this workspace (picked on the callback page). */
export function shopifyInstallWaitsFor(workspaceId: string, storage?: Storage | null): boolean {
  const held = recalledShopifyInstall(storage);
  return held?.pending !== undefined && held.workspaceId === workspaceId;
}

/** What the page does next, from what Shopify sent and what this tab remembers. */
export type ShopifyCallbackStep =
  | { kind: "ask"; query: string; nonce: string | undefined }
  | { kind: "pending"; store: string }
  | { kind: "cancelled" };

export function shopifyCallbackStep(search: string, storage?: Storage | null): ShopifyCallbackStep {
  const query = shopifyReturnOf(search);
  const install = recalledShopifyInstall(storage);
  if (query !== null) return { kind: "ask", query, nonce: install?.nonce };
  // Back from signing in (or a reload): the install Shopify approved, still held.
  if (install?.pending !== undefined && install.store !== undefined) return { kind: "pending", store: install.store };
  return { kind: "cancelled" };
}

/** The shared workspaces this person owns: the ones Shopify can be connected into (data sources live in shared ones). */
export function shopifyTargets(workspaces: ReadonlyArray<{ workspaceId: string; slug: string; displayName: string; kind: string; role: string }> | undefined) {
  return (workspaces ?? []).filter((one) => one.role === "owner" && one.kind === "shared");
}

