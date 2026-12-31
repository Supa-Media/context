/**
 * An AI client's read of a Shopify source's sheet, kept with every other AI read under `.context/reads/`
 * (`live/readLog.js`, `docs/decisions/gateway-protocol/stored-reads.md`).
 *
 * Shopify asks an app that holds protected customer data to keep an access log of it. Here that data is a Shopify
 * source's sheets, `<source folder>/orders.csv` and `traffic.csv` (`SHOPIFY_SETS`, `datasetPathOf`), beside an
 * `about.md` that says `source: shopify`. `read_note` and `fetch` were already kept; a sheet is read through
 * `read_sheet` (`fetch` of a `.csv` becomes one, `tools/v2`), or `read_file` past a sheet's size, and neither was.
 *
 * The record is the stored read's own: who (the person and the client), the workspace, the path and the time. Never
 * a cell. Only Shopify sources' sheets: any other sheet is not newly logged. A person's open in the app
 * (`live/noteReadRoute.js`) is kept beside them under `.context/sheet-opens/`, apart from what an AI read. The hourly sync reads the
 * sheet in the data sync object, never through a tool call, so it is never somebody's read.
 */

import { normalizePath } from "../../notes/paths.js";
import { isSheetPath } from "../../sheets/csv.js";
import { getWithLegacyFallback } from "../../storageLayout.js";
import { storeAgentRead, storePersonOpen } from "../../live/readLog.js";
import { SHOPIFY_SETS } from "../connect/shopify.js";
import { frontMatterFields } from "./about.js";

/** The tools that hand back a sheet's rows. */
export const SHEET_READ_TOOLS = new Set(["read_sheet", "read_file"]);

/** `<folder>/about.md` for a path named like a Shopify source's sheet, else null. */
export function shopifyAboutPathOf(path) {
  if (typeof path !== "string" || !isSheetPath(path)) return null;
  const slash = path.lastIndexOf("/");
  if (slash <= 0) return null;
  const name = path.slice(slash + 1).toLowerCase();
  if (!SHOPIFY_SETS.some((set) => name === `${set.dataset}.csv`)) return null;
  return `${path.slice(0, slash)}/about.md`;
}

/** Whether a source's about.md text says `source: shopify`. */
export function aboutSaysShopify(text) {
  return String(frontMatterFields(String(text ?? "")).source ?? "").trim().toLowerCase() === "shopify";
}

/** Whether `path` in `store` is a Shopify source's sheet. Never throws. */
export async function isShopifySheet(store, path) {
  const about = shopifyAboutPathOf(path);
  if (about === null) return false;
  try {
    const object = await getWithLegacyFallback(store, about);
    if (!object) return false;
    return aboutSaysShopify(new TextDecoder().decode(new Uint8Array(await object.arrayBuffer())));
  } catch {
    return false;
  }
}

/**
 * Keep one AI read of a Shopify sheet, behind the response: `name` and `args` are the call's, `result` its answer. A
 * refusal, another tool, or another sheet records nothing. Never throws.
 */
export function recordSheetRead(store, name, args, result) {
  if (!SHEET_READ_TOOLS.has(name) || !result || result.isError) return;
  const path = normalizePath(args?.path);
  if (path) keepSheetRead(store, path, () => storeAgentRead(store, { tool: name, path }));
}

/** The same for a person opening the sheet in the app: `store.actor` says who. */
export function recordPersonSheetRead(store, path) {
  keepSheetRead(store, path, () => storePersonOpen(store, { path }));
}

function keepSheetRead(store, path, keep) {
  if (shopifyAboutPathOf(path) === null) return;
  const work = (async () => {
    if (await isShopifySheet(store, path)) await keep();
  })().catch(() => null);
  if (typeof store?.defer === "function") {
    try {
      store.defer(work);
    } catch {
      // A host that refuses deferred work still gets the write it started.
    }
  }
}
