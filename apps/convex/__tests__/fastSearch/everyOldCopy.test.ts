import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { seedAppSecret, setupTest, type TestConvex } from "../fixtures.helpers";
import { bindingRow, context, seedRow } from "./fixtures.helpers";

/** Every workspace's old search copies, counted and then deleted for good by one staff job. */
describe("deleting every old search copy", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function cloudflare(status: (path: string) => number) {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: { method?: string }) => {
      const path = new URL(url).pathname.replace(/^.*accounts\/[^/]+/, "");
      asked.push(`${init?.method} ${path}`);
      const code = status(path);
      return { ok: code < 400, status: code, json: async () => ({ success: code < 400, result: null, errors: [] }) };
    });
    return asked;
  }

  const meaningRow = (t: TestConvex, workspaceId: Id<"workspaces">) =>
    t.run((ctx) => ctx.db.query("meaningIndexes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique());

  async function world() {
    const t = setupTest();
    await seedAppSecret(t, "SEARCH_D1_API_TOKEN", "d1_operator_obviously_fake");
    await seedAppSecret(t, "SEARCH_D1_ACCOUNT_ID", "0123456789abcdef0123456789abcdef");
    const ids: Record<string, Id<"workspaces">> = {};
    const add = async (slug: string, fields: Parameters<typeof seedRow>[2]) => {
      ids[slug] = (await context(t, slug)).workspaceId;
      await seedRow(t, ids[slug], { databaseId: `db-${slug}`, ...fields });
    };
    await add("copied", { historyCopiedAt: 5 });
    await add("switched-off", { historyCopiedAt: 5, optedIn: false, optedOut: true, status: "releasing" });
    await add("not-copied", {});
    await add("before-ours", { generation: undefined, historyCopiedAt: 5 });
    await add("never-made", { databaseId: undefined });
    for (const slug of ["copied", "switched-off"]) {
      const enabled = slug === "copied";
      await t.run((ctx) =>
        ctx.db.insert("meaningIndexes", {
          workspaceId: ids[slug],
          enabled,
          ...(enabled ? {} : { optedOut: true }),
          enabledAt: 1,
          status: enabled ? "ready" : "releasing",
          indexName: `meaning-${slug}`,
          createdAt: 1,
          updatedAt: 1,
        }),
      );
    }
    return { t, ids };
  }

  const COUNTS = { databases: 2, meaningIndexes: 2, rowsOnly: 1, keptForHistory: 1, keptNotOurs: 1 };
  const run = async (t: TestConvex, every: "count" | "delete") => {
    const counts = await t.mutation(internal.functions.fastSearch.releaseForStorage, { every });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    return counts;
  };

  test("a count changes nothing", async () => {
    const { t, ids } = await world();
    const asked = cloudflare(() => 200);
    expect(await run(t, "count")).toEqual(COUNTS);
    expect(asked).toEqual([]);
    expect(await bindingRow(t, ids.copied)).toMatchObject({ status: "ready", optedIn: true });
    expect(await bindingRow(t, ids["never-made"])).not.toBeNull();
  });

  test("a delete takes each copy and then its row, and leaves the meaning switch as the owner set it", async () => {
    const { t, ids } = await world();
    const asked = cloudflare(() => 200);
    expect(await run(t, "delete")).toEqual(COUNTS);
    expect(asked.sort()).toEqual([
      "DELETE /d1/database/db-copied",
      "DELETE /d1/database/db-switched-off",
      "DELETE /vectorize/v2/indexes/meaning-copied",
      "DELETE /vectorize/v2/indexes/meaning-switched-off",
    ]);
    for (const slug of ["copied", "switched-off", "never-made"]) expect(await bindingRow(t, ids[slug])).toBeNull();
    for (const slug of ["not-copied", "before-ours"]) expect(await bindingRow(t, ids[slug])).toMatchObject({ databaseId: `db-${slug}`, status: "ready" });
    const on = await meaningRow(t, ids.copied);
    expect(on).toMatchObject({ enabled: true, status: "ready" });
    expect(on?.indexName).toBeUndefined();
    const off = await meaningRow(t, ids["switched-off"]);
    expect(off).toMatchObject({ enabled: false, optedOut: true, status: "off" });
    expect(off?.indexName).toBeUndefined();
  });

  test("one Cloudflare refused is still named, and the next run takes it", async () => {
    const { t, ids } = await world();
    cloudflare((path) => (path.endsWith("-copied") ? 503 : 200));
    await run(t, "delete");
    expect(await bindingRow(t, ids.copied)).toMatchObject({ databaseId: "db-copied", status: "releasing" });
    expect((await meaningRow(t, ids.copied))?.indexName).toBe("meaning-copied");
    cloudflare(() => 200);
    expect(await run(t, "delete")).toMatchObject({ databases: 1, meaningIndexes: 1 });
    expect(await bindingRow(t, ids.copied)).toBeNull();
    expect((await meaningRow(t, ids.copied))?.indexName).toBeUndefined();
  });

  test("a call that names neither a workspace nor every one, or both, is refused and deletes nothing", async () => {
    const { t, ids } = await world();
    await expect(t.mutation(internal.functions.fastSearch.releaseForStorage, { workspaceId: ids.copied, every: "delete" })).rejects.toThrow();
    await expect(t.mutation(internal.functions.fastSearch.releaseForStorage, {})).rejects.toThrow();
    expect(await bindingRow(t, ids.copied)).toMatchObject({ status: "ready" });
  });
});
