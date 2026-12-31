/**
 * Shopify's privacy webhooks, acted on (`docs/decisions/data-and-metrics/shopify.md`, "Privacy webhooks").
 *
 * Shopify names a store, never a workspace, so the gateway keeps one small index per store: the workspaces that
 * connected it through the deployment's own Shopify app. It is a data sync object of its own, named
 * `shopify-shop:<store>.myshopify.com` (`shopIndexName`), that keeps nothing but those workspace ids; it is written
 * when an owner's approval comes back and before the connection is kept, so a connection made through the app is
 * never one a webhook can't find.
 *
 * - `customers/data_request`: nothing is kept about a customer but the one-way code in the store owner's own sheet,
 *   which the owner already holds, so it is acknowledged and its topic logged.
 * - `customers/redact`: in each indexed workspace, every Shopify source of that store has the rows of that customer
 *   (by the code made from the store and their id, or by an order id Shopify lists) stripped of everything tied to
 *   the person: `customer`, `order_index`, `returning` and `first_source`. The sale itself stays, being the store
 *   owner's own figures.
 * - `app/uninstalled`: each indexed workspace forgets the token it keeps for the store, and its source stops.
 * - `shop/redact` (48 hours after an uninstall): the same forgetting, every row of that store's sheets stripped as
 *   above, and the store's index dropped.
 *
 * Nothing from a payload is logged: not a name, an email, an id or the payload itself. A workspace's notes are its
 * owner's and are never deleted from here; only what ties a row to a person is blanked.
 */

import { objectByName } from "../../objectPlace.js";
import { customerHash, storeOf } from "../connect/shopify.js";
import { cellText, serializeSheet } from "../../sheets/csv.js";
import { datasetPathOf } from "./about.js";
import { sourceFolderOf } from "./run.js";
import { noteAndDataFolder, openStoreFor, readSheet, sheetRowAt, writeOver } from "./runParts.js";

/** The columns of an orders row that tie it to one person. Blanked on a redact; the sale's own figures stay. */
export const PERSON_COLUMNS = Object.freeze(["customer", "order_index", "returning", "first_source"]);
/** The sheet a redact strips: `SHOPIFY_SETS`' orders (traffic is counts by day, nothing about anyone). */
const ORDERS_DATASET = "orders";
const ORDER_ID = /^[0-9]{1,20}$/;
const CUSTOMER_ID = /^[0-9]{1,20}$/;
/** The most order ids one redact names that are honoured; Shopify lists a customer's orders, rarely many. */
const MAX_ORDERS = 5000;

/** The one index object per store. */
export function shopIndexName(store) {
  const checked = storeOf(store);
  if (checked === null || checked !== store) throw new TypeError("a Shopify index belongs to one store");
  return `shopify-shop:${checked}`;
}

/** One call to a store's index (a data sync object of its own): `{status, body}`, or null with no `DATA_SYNC`. */
export async function callShopIndex(env, store, op, fields = {}) {
  const namespace = env?.DATA_SYNC;
  if (!namespace || typeof namespace.idFromName !== "function") return null;
  const stub = objectByName(namespace, shopIndexName(store));
  const response = await stub.fetch("https://data-sync.internal/", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...fields, store, op }),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

/** What a webhook's body asks, checked: `{store, customer?, orders}`, or null. Never the payload itself. */
export function readPrivacyPayload(bytes) {
  let body;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  // `app/uninstalled` carries the shop object (`myshopify_domain`); the privacy topics carry `shop_domain`.
  const store = storeOf(body?.shop_domain ?? body?.myshopify_domain);
  if (store === null) return null;
  const customer = body?.customer?.id;
  const customerId = (typeof customer === "number" && Number.isSafeInteger(customer)) || (typeof customer === "string" && CUSTOMER_ID.test(customer)) ? String(customer) : null;
  const orders = Array.isArray(body?.orders_to_redact)
    ? [...new Set(body.orders_to_redact.slice(0, MAX_ORDERS).map((id) => String(id)).filter((id) => ORDER_ID.test(id)))]
    : [];
  return { store, customerId, orders };
}

/** The row with what ties it to a person blanked. */
const stripped = (row) => {
  const next = { ...row };
  for (const column of PERSON_COLUMNS) if (Object.hasOwn(next, column)) next[column] = "";
  return next;
};

/** The reader a redact reads and writes as: the owner who connected the source, else any owner left. Or null. */
async function redactReader(client, armedBy) {
  const asOwner = (userId) => ({ scope: "private", groups: [], audience: "member", userId });
  try {
    const member = (await client.members.get(armedBy))?.member ?? null;
    if (member?.role === "owner") return asOwner(armedBy);
    let after = null;
    do {
      const page = await client.members.list({ after, limit: 200 });
      const owner = (page?.rows ?? []).find((row) => row?.role === "owner" && typeof row.userId === "string");
      if (owner) return asOwner(owner.userId);
      after = page?.next ?? null;
    } while (after !== null);
  } catch {
    return null;
  }
  return null;
}

/**
 * One Shopify source's orders sheet with the matching rows stripped (`match(row)`), written over the version read.
 * `{ok: true, rows}` (how many were stripped), or `{ok: false, why}` with a short reason and nothing from a row.
 */
export async function redactShopifySource({ deps, client, workspaceId, source, match }) {
  const reader = await redactReader(client, source.armedBy);
  if (reader === null) return { ok: false, why: "no_owner" };
  const found = await noteAndDataFolder(client, reader, source.noteId, "its about.md");
  // Its about.md is gone, and the sheets beside it with their folder: nothing is left to strip.
  if (found.result) return found.result.gone === true ? { ok: true, rows: 0 } : { ok: false, why: "unreachable" };
  const folder = sourceFolderOf(found.path, found.dataFolder);
  if (folder === null) return { ok: false, why: "not_a_source" };
  const sheetPath = datasetPathOf(folder, ORDERS_DATASET);
  const place = await sheetRowAt(client, reader, sheetPath, "");
  if (place.result) return { ok: true, rows: 0 };
  const opened = await openStoreFor(deps, workspaceId, reader.userId);
  if (opened.result) return { ok: false, why: "storage" };
  const read = await readSheet(opened.store, place.row.key, sheetPath);
  if (read.result) return { ok: false, why: "sheet" };
  let rows = 0;
  const next = read.sheet.rows.map((row) => {
    if (!match(row) || PERSON_COLUMNS.every((column) => cellText(row[column] ?? "").trim() === "")) return row;
    rows += 1;
    return stripped(row);
  });
  if (rows === 0) return { ok: true, rows: 0 };
  const wrote = await writeOver({
    store: opened.store,
    client,
    workspaceId,
    armedBy: reader.userId,
    path: sheetPath,
    key: place.row.key,
    current: read.current,
    next: serializeSheet({ columns: read.sheet.columns, rows: next }),
    now: deps.now(),
    details: { rows: next.length, redacted: rows, from: "shopify" },
  });
  return wrote.result === undefined ? { ok: true, rows } : { ok: false, why: "write" };
}

/** Which rows a redact strips: one customer's (by code or a listed order), or, with `all`, every row. */
export async function redactMatcher({ store, customerId, orders, all }) {
  if (all === true) return () => true;
  const code = customerId === null || customerId === undefined ? null : await customerHash(store, `gid://shopify/Customer/${customerId}`);
  const named = new Set(Array.isArray(orders) ? orders : []);
  return (row) => (code !== null && code !== "" && cellText(row?.customer ?? "").trim() === code) || named.has(cellText(row?.id ?? "").trim());
}
