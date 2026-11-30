/**
 * A person's read of a Shopify data-source sheet, kept in the workspace's
 * audit trail (`shopify.sheet.read`).
 *
 * Shopify asks an app that holds protected customer data to keep an access
 * log of it. Here that data is the orders sheet (and the traffic sheet beside
 * it) in a Shopify source's folder: `<source folder>/orders.csv` and
 * `traffic.csv`, beside an `about.md` that says `source: shopify`
 * (the gateway's Shopify `SHOPIFY_SETS` and `datasetPathOf`). An AI client's
 * read of the same sheet is kept with every other AI read, under
 * `.context/reads/` (the gateway's sheet-read log).
 *
 * The row is who (the person), the workspace, the sheet's path and the time.
 * Never a cell, a customer code, or anything else from the sheet. The hourly
 * sync reads and writes these sheets in the gateway and never passes through
 * here, so it is never logged as somebody's read.
 *
 * Only Shopify sheets: any other note or sheet a person opens is not added to
 * the trail. A read that cannot be logged is still answered.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";

/** The sheets a Shopify source keeps, by dataset name. Held equal to `SHOPIFY_SETS` by `shopifySheetReads.test.ts`. */
export const SHOPIFY_SHEET_DATASETS = Object.freeze(["orders", "traffic"]);

/** `<folder>/about.md` for a path named like a Shopify sheet, else null: the only paths worth a second look. */
export function shopifyAboutPathOf(path: string): string | null {
  const slash = path.lastIndexOf("/");
  if (slash <= 0) return null;
  const name = path.slice(slash + 1).toLowerCase();
  if (!SHOPIFY_SHEET_DATASETS.some((dataset) => name === `${dataset}.csv`)) return null;
  return `${path.slice(0, slash)}/about.md`;
}

/** Whether an `about.md`'s front matter says `source: shopify`. */
export function aboutSaysShopify(text: string): boolean {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (match === null) return false;
  return match[1].split(/\r?\n/).some((line) => /^source:\s*["']?shopify["']?\s*$/i.test(line.trim()));
}

/**
 * Log `actorUserId`'s read of `path` in `workspaceId` when it is a Shopify
 * source's sheet. Never throws: the read already succeeded.
 */
export async function logShopifySheetRead(
  ctx: ActionCtx,
  args: { workspaceId: Id<"workspaces">; actorUserId: Id<"users">; path: string },
): Promise<boolean> {
  try {
    const aboutPath = shopifyAboutPathOf(args.path);
    if (aboutPath === null) return false;
    // Whether the folder is a Shopify source is asked at full clearance: only
    // the answer is used, and nothing of the about note reaches the reader.
    const about = await ctx.runAction(internal.functions.files.runFileOperation, {
      workspaceId: args.workspaceId,
      scope: "private",
      grantedNames: [],
      operation: { kind: "read", path: aboutPath },
    });
    if (about.kind !== "file" || about.encrypted || !aboutSaysShopify(about.text)) return false;
    await ctx.runMutation(internal.functions.audit.recordEvent, {
      workspaceId: args.workspaceId,
      actorUserId: args.actorUserId,
      action: "shopify.sheet.read",
      paths: [args.path],
      details: { surface: "app" },
    });
    return true;
  } catch {
    return false;
  }
}
