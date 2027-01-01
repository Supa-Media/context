/**
 * The old search copies (a database and an index for each workspace) are deleted, so nothing may make, ask or release one.
 * What stays is the owner's switch for search by meaning, which is the `meaningIndexes` row itself.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { api } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import { disableMeaningHandler, type MeaningOffReason } from "../../functions/lib/meaningFns/rows";
import { asUser, createUser, createWorkspace, setupTest, type TestConvex } from "../fixtures.helpers";

const ROOT = join(__dirname, "../..");
const sources = (under = "functions"): string[] =>
  readdirSync(join(ROOT, under), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? sources(`${under}/${entry.name}`) : entry.name.endsWith(".ts") ? [`${under}/${entry.name}`] : [],
  );

describe("the old search copies", () => {
  test("their files and their workflow are gone", () => {
    const gone = ["functions/fastSearchProvision.ts", "functions/meaningProvision.ts", "functions/lib/d1.ts", "functions/lib/vectorize.ts", "functions/lib/fastSearch.ts", "functions/lib/fastSearchFns", "../../.github/workflows/old-search-copies.yml"];
    expect(gone.filter((file) => existsSync(join(ROOT, file)))).toEqual([]);
  });

  test("only the account's own deletion still touches a `searchIndexes` row, and nothing names the old services", () => {
    const names = (pattern: RegExp) => sources().filter((file) => !file.startsWith("functions/lib/schema/") && pattern.test(readFileSync(join(ROOT, file), "utf8")));
    expect(names(/["']searchIndexes["']/)).toEqual(["functions/account.ts"]);
    expect(names(/\/d1\/database|\/vectorize\//)).toEqual([]);
  });

  test("an app from before this change still gets its answer about fast search", () => {
    expect(readFileSync(join(ROOT, "functions/fastSearch.ts"), "utf8")).toMatch(/export const status\b/);
  });
});

describe("the owner's switch for search by meaning", () => {
  const rowOf = (t: TestConvex, workspaceId: Id<"workspaces">) =>
    t.run(async (ctx) => await ctx.db.query("meaningIndexes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique());
  const off = (t: TestConvex, workspaceId: Id<"workspaces">, reason: MeaningOffReason) =>
    t.run(async (ctx) => await disableMeaningHandler(ctx as never, { workspaceId, reason }));
  async function world(fields: Partial<Doc<"meaningIndexes">> = {}) {
    const t = setupTest();
    const owner = await createUser(t, "owner@example.invalid");
    const workspaceId = await createWorkspace(t, owner, "acme");
    await t.run(async (ctx) => {
      await ctx.db.insert("meaningIndexes", { workspaceId, enabled: true, enabledAt: 1, status: "ready", createdAt: 1, updatedAt: 1, ...fields } as never);
    });
    return { t, owner, workspaceId };
  }

  test("off is off at once and stays off, with nothing left to release; on is remembered", async () => {
    const { t, owner, workspaceId } = await world();
    await asUser(t, owner).mutation(api.functions.meaningSearch.set, { workspaceId, on: false });
    expect(await rowOf(t, workspaceId)).toMatchObject({ enabled: false, optedOut: true, status: "off" });
    await asUser(t, owner).mutation(api.functions.meaningSearch.set, { workspaceId, on: true });
    const on = await rowOf(t, workspaceId);
    expect(on).toMatchObject({ enabled: true, status: "ready" });
    expect(on?.optedOut).toBeUndefined();
  });

  test("disconnecting storage forgets the row, and keeps an owner's off", async () => {
    const one = await world();
    await off(one.t, one.workspaceId, "storage");
    expect(await rowOf(one.t, one.workspaceId)).toBeNull();
    const two = await world({ enabled: false, optedOut: true, status: "off" });
    await off(two.t, two.workspaceId, "storage");
    expect(await rowOf(two.t, two.workspaceId)).toMatchObject({ enabled: false, optedOut: true, status: "off" });
  });

  test("a deleted workspace keeps nothing, even an owner's off", async () => {
    const { t, workspaceId } = await world({ enabled: false, optedOut: true, status: "off" });
    await off(t, workspaceId, "workspace");
    expect(await rowOf(t, workspaceId)).toBeNull();
  });
});
