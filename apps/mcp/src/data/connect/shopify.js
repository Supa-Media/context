/**
 * Shopify, connected by a store owner with an app made in the store's own Dev Dashboard: the store's
 * `<store>.myshopify.com` address, the app's client ID and its client secret. Every run trades the two for a
 * 24-hour Admin API token (Shopify's client credentials grant, which works only for an app and a store in the same
 * Shopify organization) and reads with it. A token made in the store admin before 2026 (`shpat_…`) is taken in
 * place of the client ID and secret.
 *
 * Context only reads: a token carrying any `write_` scope is refused at connect and on every run. The store's
 * address is bound at connect, beside the key, and every call goes to that one `*.myshopify.com` host, so editing
 * the source's about.md never points it anywhere else.
 *
 * Two sheets:
 * - `orders.csv`: one row per order, by its numeric id, with its money in the store's currency (`usd` repeats `net`
 *   when that is US dollars), whether it counts as paid (not a test, not cancelled, paid or partly refunded: a
 *   fully refunded one does not), and `customer`, a short hash of the store's customer id, so unique and returning
 *   customers can be counted without a name, an email or the id itself in a sheet everyone in the folder reads.
 *   `order_index` is the order's place in that customer's history (Shopify's `customerOrderIndex`), and
 *   `first_source` where the customer first came from (Google, Instagram, email, direct…).
 * - `traffic.csv`: one row per day of online store sessions and the steps toward checkout (ShopifyQL's `sessions`
 *   schema), counts only, so a conversion rate is worked out as `sum(completed) / sum(sessions)` over any period.
 *   It needs `read_reports`; a store whose app lacks it gets orders and an empty traffic sheet, and the run says so.
 */

import { appJson } from "./appFetch.js";
import { shopifyAppOf, shopifyRunToken, tradeShopifyCode } from "./shopifyApp.js";

const NAME = "Shopify";
/** The Admin API version every call names (ShopifyQL in the Admin API needs 2025-10 or later). */
export const SHOPIFY_API = "2026-10";
const STORE = /^[a-z0-9][a-z0-9-]{0,60}\.myshopify\.com$/;
const CLIENT_ID = /^[A-Za-z0-9]{16,64}$/;
const SECRET = /^[A-Za-z0-9_-]{16,250}$/;
const LEGACY_TOKEN = /^shpat_[A-Za-z0-9]{16,120}$/;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** Orders a page asks for: a query's cost stays well under Shopify's 1,000 per call. */
const PAGE = 50;
/** The most pages one run reads. A store with more waiting carries on next hour. */
export const SHOPIFY_MAX_PAGES = 40;
/** A run reads orders changed since the newest change it kept, less this. */
const OVERLAP_MS = HOUR_MS;
const PAID = new Set(["PAID", "PARTIALLY_PAID", "PARTIALLY_REFUNDED"]);

const text = (name) => ({ name, type: "text" });
const number = (name) => ({ name, type: "number" });
const date = (name) => ({ name, type: "date" });

export const SHOPIFY_SETS = Object.freeze([
  Object.freeze({
    dataset: "orders",
    key: "id",
    date: "date",
    columns: Object.freeze([
      text("id"),
      date("date"),
      date("updated"),
      text("number"),
      text("customer"),
      number("order_index"),
      text("returning"),
      text("paid"),
      text("status"),
      text("cancelled"),
      text("test"),
      text("channel"),
      text("first_source"),
      text("currency"),
      number("total"),
      number("discounts"),
      number("refunded"),
      number("net"),
      number("items"),
      number("usd"),
    ]),
  }),
  Object.freeze({
    dataset: "traffic",
    key: "id",
    date: "date",
    columns: Object.freeze([text("id"), date("date"), number("sessions"), number("visitors"), number("added_to_cart"), number("reached_checkout"), number("completed")]),
  }),
]);

export const SHOPIFY_SOURCE = Object.freeze({ app: "shopify", name: NAME, dataset: "orders", key: "id", date: "date", columns: SHOPIFY_SETS[0].columns, sets: SHOPIFY_SETS });

/** The store's address as an owner may write it (`lunaknits`, `lunaknits.myshopify.com`, its admin URL), or null. */
export function storeOf(input) {
  let word = String(input ?? "").trim().toLowerCase();
  word = word.replace(/^https?:\/\//, "").replace(/[/?#].*$/, "");
  if (word !== "" && !word.includes(".")) word = `${word}.myshopify.com`;
  return STORE.test(word) ? word : null;
}

const graphqlUrl = (store) => `https://${store}/admin/api/${SHOPIFY_API}/graphql.json`;

/**
 * A token for this run: one approved through Context's Shopify app (refreshed when close to expiring, `rekey` keeping
 * the new one), a legacy one as kept, or a fresh 24-hour one from the store's own app's client ID and secret.
 */
async function tokenOf(kept, fetcher, { env, nowMs = Date.now(), rekey } = {}) {
  if (typeof kept?.token === "string") {
    const ready = await shopifyRunToken({ kept, env, fetcher, nowMs, rekey });
    if (!ready.ok) return ready;
    const scopes = await graphql({ store: kept.store, token: ready.token, query: "query { currentAppInstallation { accessScopes { handle } } }", variables: {}, fetcher });
    if (!scopes.ok) return { ok: false, refused: scopes.refused, said: scopes.refused ? "Shopify refused that token" : scopes.said };
    const handles = scopes.data?.currentAppInstallation?.accessScopes;
    return { ok: true, token: ready.token, scope: Array.isArray(handles) ? handles.map((one) => String(one?.handle ?? "")).join(",") : "" };
  }
  const body = new URLSearchParams({ grant_type: "client_credentials", client_id: kept.client, client_secret: kept.key });
  const answered = await appJson(fetcher, `https://${kept.store}/admin/oauth/access_token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: body.toString() }, NAME);
  if (!answered.ok) {
    const refused = answered.status === 400 || answered.status === 401 || answered.status === 403 || answered.status === 404;
    return { ok: false, refused, said: refused ? "Shopify refused the client ID and secret; the app must be made in this store's own Dev Dashboard and installed on it" : answered.said };
  }
  const token = answered.body?.access_token;
  if (typeof token !== "string" || token === "" || token.length > 400) return { ok: false, refused: true, said: "Shopify didn't hand back a token for that app" };
  return { ok: true, token, scope: typeof answered.body?.scope === "string" ? answered.body.scope : "" };
}

/** Why a token's scopes won't do, or null. Context reads orders and nothing it could change. */
function scopeProblem(scope) {
  const scopes = scope.split(",").map((one) => one.trim()).filter(Boolean);
  if (scopes.some((one) => one.startsWith("write_") || one.startsWith("unauthenticated_write"))) return "That app can change your store; give it read scopes only (read_orders, read_all_orders, read_customers, read_reports)";
  if (!scopes.includes("read_orders")) return "That app can't read orders; give it read_orders";
  return null;
}

async function graphql({ store, token, query, variables, fetcher }) {
  const answered = await appJson(fetcher, graphqlUrl(store), { method: "POST", headers: { "x-shopify-access-token": token, "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ query, variables }) }, NAME);
  if (!answered.ok) return { ok: false, refused: answered.status === 401 || answered.status === 403, said: answered.said };
  const errors = Array.isArray(answered.body?.errors) ? answered.body.errors : [];
  if (errors.length > 0) {
    const codes = errors.map((error) => String(error?.extensions?.code ?? ""));
    if (codes.includes("THROTTLED")) return { ok: false, refused: false, throttled: true, said: "Shopify asked Context to slow down" };
    const denied = codes.includes("ACCESS_DENIED") || errors.some((error) => /access denied/i.test(String(error?.message ?? "")));
    return { ok: false, refused: denied, denied, said: denied ? "Shopify didn't let that app read this" : "Shopify refused the query" };
  }
  return { ok: true, data: answered.body?.data ?? null };
}

/**
 * What the owner brought, checked with Shopify: the store's address, and either the one-time code Shopify sent back
 * after they approved Context's app (`code`, from `shopifyApp.js`, its return already checked), their own app's
 * client ID (`client`) and secret (`key`), or a legacy `shpat_` token (`key`). `{ok: true, kept}` or `{ok: false, said}`.
 */
export async function checkShopifyApp(input, fetcher, env, nowMs = Date.now()) {
  const store = storeOf(input?.account);
  if (store === null) return { ok: false, said: "Add the store's address, the part before .myshopify.com (in Shopify: Settings → Domains)" };
  if (typeof input?.code === "string") {
    const app = shopifyAppOf(env);
    if (app === null) return { ok: false, said: "This deployment has no Shopify app set up" };
    const traded = await tradeShopifyCode({ app, store, code: input.code, fetcher, nowMs });
    if (!traded.ok) return traded;
    return await confirmed(traded.kept, fetcher, env, nowMs);
  }
  const key = typeof input?.key === "string" ? input.key.trim() : "";
  const client = typeof input?.client === "string" ? input.client.trim() : "";
  let kept;
  if (client === "") {
    if (!LEGACY_TOKEN.test(key)) return { ok: false, said: "Add the app's client ID and client secret, from its Settings page in the Dev Dashboard" };
    kept = { store, token: key };
  } else {
    if (!CLIENT_ID.test(client)) return { ok: false, said: "That isn't a Shopify client ID" };
    if (!SECRET.test(key)) return { ok: false, said: "That isn't a Shopify client secret" };
    kept = { store, client, key };
  }
  return await confirmed(kept, fetcher, env, nowMs);
}

/** The kept connection, once Shopify confirms it reads this store with read scopes only. */
async function confirmed(kept, fetcher, env, nowMs) {
  const { store } = kept;
  const minted = await tokenOf(kept, fetcher, { env, nowMs });
  if (!minted.ok) return { ok: false, said: minted.said };
  const problem = scopeProblem(minted.scope);
  if (problem !== null) return { ok: false, said: problem };
  const tried = await graphql({ store, token: minted.token, query: "query { shop { name currencyCode } }", variables: {}, fetcher });
  if (!tried.ok || typeof tried.data?.shop?.name !== "string") return { ok: false, said: tried.ok ? "Shopify didn't say which store that is" : `${tried.said}; check the app is installed on ${store}` };
  return { ok: true, kept };
}

const ORDERS = `query Orders($first: Int!, $after: String, $query: String!) {
  orders(first: $first, after: $after, query: $query, sortKey: UPDATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id name processedAt createdAt updatedAt cancelledAt test displayFinancialStatus sourceName currencyCode
      currentSubtotalLineItemsQuantity
      totalPriceSet { shopMoney { amount } }
      totalDiscountsSet { shopMoney { amount } }
      totalRefundedSet { shopMoney { amount } }
      customer { id }
      customerJourneySummary { customerOrderIndex firstVisit { source } }
    }
  }
}`;

const isoOf = (value) => {
  const at = Date.parse(String(value ?? ""));
  return Number.isFinite(at) ? new Date(at).toISOString().replace(/\.\d{3}Z$/, "Z") : "";
};
const money = (set) => {
  const value = Number(set?.shopMoney?.amount);
  return Number.isFinite(value) ? value : null;
};
const cents = (value) => (value === null ? "" : String(Math.round(value * 100) / 100));
const yes = (value) => (value ? "yes" : "no");
const tailId = (gid) => {
  const match = /\/(\d{1,20})$/.exec(String(gid ?? ""));
  return match ? match[1] : null;
};

/**
 * The customer as a sheet may say it: the first 16 hex of SHA-256 over the store and the customer's id. It is the
 * same for every order of theirs, so `count(distinct …)` counts people, and no name, email or id is written.
 */
export async function customerHash(store, gid) {
  const id = tailId(gid);
  if (id === null) return "";
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`context shopify customer v1:${store}:${id}`)));
  return [...digest.slice(0, 8)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** One order as a row, or null when it has no id or date. */
export async function shopifyOrderRow(store, order) {
  const id = tailId(order?.id);
  const at = isoOf(order?.processedAt ?? order?.createdAt);
  if (id === null || at === "") return null;
  const status = String(order.displayFinancialStatus ?? "").toUpperCase();
  const cancelled = order.cancelledAt !== null && order.cancelledAt !== undefined && order.cancelledAt !== "";
  const test = order.test === true;
  const total = money(order.totalPriceSet);
  const refunded = money(order.totalRefundedSet) ?? 0;
  const net = total === null ? null : total - refunded;
  const index = Number(order.customerJourneySummary?.customerOrderIndex);
  const currency = String(order.currencyCode ?? "").toLowerCase().slice(0, 3);
  const items = Number(order.currentSubtotalLineItemsQuantity);
  return {
    id,
    date: at,
    updated: isoOf(order.updatedAt) || at,
    number: String(order.name ?? "").slice(0, 32),
    customer: await customerHash(store, order.customer?.id),
    order_index: Number.isInteger(index) && index > 0 ? String(index) : "",
    returning: Number.isInteger(index) && index > 0 ? yes(index > 1) : "",
    paid: yes(!test && !cancelled && PAID.has(status)),
    status: status.toLowerCase().slice(0, 32),
    cancelled: yes(cancelled),
    test: yes(test),
    channel: String(order.sourceName ?? "").slice(0, 60),
    first_source: String(order.customerJourneySummary?.firstVisit?.source ?? "").slice(0, 60),
    currency,
    total: cents(total),
    discounts: cents(money(order.totalDiscountsSet)),
    refunded: cents(refunded),
    net: cents(net),
    items: Number.isFinite(items) ? String(items) : "",
    usd: currency === "usd" ? cents(net) : "",
  };
}

/** The newest `updated` a sheet keeps, in ms; NaN for an empty one. */
function newestUpdate(rows) {
  let newest = Number.NaN;
  for (const row of rows ?? []) {
    const at = Date.parse(String(row?.updated ?? ""));
    if (Number.isFinite(at) && !(at <= newest)) newest = at;
  }
  return newest;
}

/** Orders changed since `sinceMs`, oldest change first: `{ok: true, rows, more}` or `{ok: false, said, refused}`. */
export async function fetchShopifyOrders({ store, token, sinceMs, fetcher, pages = SHOPIFY_MAX_PAGES }) {
  const rows = [];
  let after = null;
  const query = `updated_at:>='${new Date(sinceMs).toISOString().replace(/\.\d{3}Z$/, "Z")}'`;
  for (let page = 0; page < pages; page += 1) {
    const got = await graphql({ store, token, query: ORDERS, variables: { first: PAGE, after, query }, fetcher });
    // Slowed down partway: what was read is kept (oldest change first, so the next hour carries on from it).
    if (!got.ok && got.throttled && rows.length > 0) return { ok: true, rows, more: true };
    if (!got.ok) return got;
    const orders = got.data?.orders;
    const nodes = Array.isArray(orders?.nodes) ? orders.nodes : [];
    for (const order of nodes) {
      const row = await shopifyOrderRow(store, order);
      if (row !== null) rows.push(row);
    }
    if (orders?.pageInfo?.hasNextPage !== true || nodes.length === 0) return { ok: true, rows, more: false };
    after = typeof orders.pageInfo.endCursor === "string" ? orders.pageInfo.endCursor : null;
    if (after === null) return { ok: true, rows, more: false };
  }
  return { ok: true, rows, more: true };
}

const TRAFFIC = `query Traffic($query: String!) { shopifyqlQuery(query: $query) { tableData { columns { name } rows } parseErrors } }`;
const TRAFFIC_COLUMNS = Object.freeze({ sessions: "sessions", visitors: "online_store_visitors", added_to_cart: "sessions_with_cart_additions", reached_checkout: "sessions_that_reached_checkout", completed: "sessions_that_completed_checkout" });

/** The ShopifyQL a run asks: each day's sessions and steps toward checkout, over the last `days`. */
export const trafficQuery = (days) =>
  `FROM sessions SHOW ${Object.values(TRAFFIC_COLUMNS).join(", ")} TIMESERIES day SINCE -${days}d UNTIL today ORDER BY day ASC`;

/** One ShopifyQL row as a traffic row, or null. */
export function shopifyTrafficRow(row) {
  const day = String(row?.day ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const out = { id: day, date: day };
  for (const [column, field] of Object.entries(TRAFFIC_COLUMNS)) {
    const value = Number(row?.[field]);
    out[column] = Number.isFinite(value) ? String(value) : "";
  }
  return out;
}

/** Each day's traffic: `{ok: true, rows}`, or `{ok: false, said, refused, denied}`. */
export async function fetchShopifyTraffic({ store, token, days, fetcher }) {
  const got = await graphql({ store, token, query: TRAFFIC, variables: { query: trafficQuery(days) }, fetcher });
  if (!got.ok) return got;
  const answer = got.data?.shopifyqlQuery;
  if (Array.isArray(answer?.parseErrors) && answer.parseErrors.length > 0) return { ok: false, refused: false, said: "Shopify couldn't answer the traffic query" };
  const rows = Array.isArray(answer?.tableData?.rows) ? answer.tableData.rows : [];
  return { ok: true, rows: rows.map(shopifyTrafficRow).filter((row) => row !== null) };
}

/**
 * One run's reading: `{ok: true, sets: {orders, traffic}, said?}` or `{ok: false, said, refused}`. Orders are read
 * from the newest change the sheet keeps (all `keepDays` for a new sheet); traffic for the last week, or the year
 * for a new sheet. Traffic Shopify won't share is left out, and the run says why, so orders still land.
 */
export async function readShopify({ kept, sheets = {}, now, keepDays, fetcher, env, rekey }) {
  const store = storeOf(kept?.store);
  if (store === null) return { ok: false, refused: true, said: "Shopify's store address can't be read any more" };
  const minted = await tokenOf({ ...kept, store }, fetcher, { env, nowMs: now, rekey });
  if (!minted.ok) return minted;
  const problem = scopeProblem(minted.scope);
  if (problem !== null) return { ok: false, refused: true, said: problem };
  const floor = now - keepDays * DAY_MS;
  const newest = newestUpdate(sheets.orders);
  const sinceMs = Number.isFinite(newest) ? Math.max(newest - OVERLAP_MS, floor) : floor;
  const orders = await fetchShopifyOrders({ store, token: minted.token, sinceMs, fetcher });
  if (!orders.ok) return orders;
  const traffic = await fetchShopifyTraffic({ store, token: minted.token, days: (sheets.traffic ?? []).length > 0 ? 7 : 365, fetcher });
  const out = { orders: { rows: orders.rows, more: orders.more }, traffic: { rows: traffic.ok ? traffic.rows : [], more: false } };
  if (traffic.ok) return { ok: true, sets: out };
  return { ok: true, sets: out, said: traffic.denied ? "Orders synced; traffic needs the app to have read_reports" : `Orders synced; traffic didn't: ${traffic.said}` };
}
