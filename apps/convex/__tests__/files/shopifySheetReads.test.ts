/**
 * A person opening a Shopify source's sheet is in the workspace's audit trail
 * (`lib/filesFns/shopifySheetReads.ts`): who, which workspace, the path and
 * when, and nothing from the sheet. Any other sheet or note is not logged.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted:
 *  - `readNoteHandler` without its `logShopifySheetRead` call: 1 failure (the
 *    person's read is missing).
 *  - `aboutSaysShopify` answering true for any front matter: 2 failures (the
 *    stripe sheet is logged, and the unit check).
 */

import { describe, expect, test } from "vitest";
import { api } from "../../_generated/api";
import { asUser } from "../fixtures.helpers";
import { fixture } from "./fixtures.helpers";
import { aboutSaysShopify, SHOPIFY_SHEET_DATASETS, shopifyAboutPathOf } from "../../functions/lib/filesFns/shopifySheetReads";

const ORDERS = "2-areas/data/shop/orders.csv";
const CUSTOMER_CODE = "c-7f3a9e21d4";
const ORDERS_CSV = `id:text,date:date,customer:text,total:number\n1001,2026-11-20,${CUSTOMER_CODE},42\n`;

async function withSources() {
  const f = await fixture();
  const write = (path: string, text: string) =>
    asUser(f.t, f.owner).action(api.functions.files.writeNote, { workspaceId: f.workspaceId, path, text });
  await write("2-areas/data/shop/about.md", "---\nsource: shopify\ndataset: orders\n---\n\n# Shop\n");
  await write(ORDERS, ORDERS_CSV);
  await write("2-areas/data/payments/about.md", "---\nsource: stripe\n---\n\n# Payments\n");
  await write("2-areas/data/payments/orders.csv", ORDERS_CSV);
  return f;
}

const auditOf = (f: Awaited<ReturnType<typeof fixture>>) => f.t.run((ctx) => ctx.db.query("auditEvents").collect());

describe("who opened a Shopify sheet", { timeout: 60_000 }, () => {
  test("a person's read is logged with who, workspace, path and time, and nothing from the sheet", async () => {
    const f = await withSources();
    const before = Date.now();
    const read = await asUser(f.t, f.owner).action(api.functions.files.readNote, { workspaceId: f.workspaceId, path: ORDERS });
    expect(read.text).toContain(CUSTOMER_CODE);
    const logged = (await auditOf(f)).filter((event) => event.action === "shopify.sheet.read");
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ workspaceId: f.workspaceId, actorUserId: f.owner, paths: [ORDERS], details: { surface: "app" } });
    expect(logged[0].at).toBeGreaterThanOrEqual(before);
    expect(JSON.stringify(logged[0])).not.toContain(CUSTOMER_CODE);
    expect(JSON.stringify(logged[0])).not.toContain("1001");
  });

  test("another source's sheet, and a plain note, are not logged", async () => {
    const f = await withSources();
    await asUser(f.t, f.owner).action(api.functions.files.readNote, { workspaceId: f.workspaceId, path: "2-areas/data/payments/orders.csv" });
    await asUser(f.t, f.owner).action(api.functions.files.readNote, { workspaceId: f.workspaceId, path: "2-areas/data/shop/about.md" });
    await asUser(f.t, f.owner).action(api.functions.files.readNote, { workspaceId: f.workspaceId, path: "index.md" });
    expect((await auditOf(f)).filter((event) => event.action === "shopify.sheet.read")).toHaveLength(0);
  });
});

describe("what counts as a Shopify sheet", () => {
  test("the datasets are the Shopify source's own", () => {
    // Keep this list in step with the gateway's Shopify source datasets
    // (orders and traffic). Do not import that module from Convex: it would
    // pull the whole data-connect graph into the Convex CI filter.
    expect([...SHOPIFY_SHEET_DATASETS].sort()).toEqual(["orders", "traffic"]);
  });

  test("only a sheet named for one, beside an about note saying source: shopify", () => {
    expect(shopifyAboutPathOf(ORDERS)).toBe("2-areas/data/shop/about.md");
    expect(shopifyAboutPathOf("2-areas/data/shop/traffic.csv")).toBe("2-areas/data/shop/about.md");
    expect(shopifyAboutPathOf("2-areas/data/shop/refunds.csv")).toBeNull();
    expect(shopifyAboutPathOf("orders.csv")).toBeNull();
    expect(aboutSaysShopify("---\nsource: shopify\n---\n")).toBe(true);
    expect(aboutSaysShopify("---\nsource: stripe\n---\n\nsource: shopify\n")).toBe(false);
    expect(aboutSaysShopify("# no front matter\n")).toBe(false);
  });
});
