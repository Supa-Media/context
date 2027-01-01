/**
 * The staff job that empties tables nothing reads (`functions/lib/oldRows.ts`).
 *
 * Sabotage:
 *   name a live table in `GONE`: "names only tables that have left the schema" fails
 *   read a frozen table anywhere: "nothing reads a frozen table" fails
 *   notice writes to `nodeAccess` (`lib/rowWatch/watch.ts`): "an old grant goes without telling any object" fails
 *   delete without rescheduling: "deletes every old row, and nothing else" fails
 */

import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../../_generated/api";
import schema from "../../schema";
import { FROZEN, GONE } from "../../functions/lib/oldRows";
import { createUser, createWorkspace, setupTest, type TestConvex } from "../fixtures.helpers";

const functions = join(__dirname, "../../functions");
const inSchema = new Set(Object.keys(schema.tables));

afterEach(() => vi.useRealTimers());

describe("which tables it may empty", () => {
  test("names only tables that have left the schema, and the frozen ones by name", () => {
    expect(GONE.filter((table) => inSchema.has(table))).toEqual([]);
    expect([...FROZEN].sort()).toEqual(["nodeAccess", "nodeAccessState", "nodeAccessVersions", "nodeLog", "nodePrivacy", "nodeTreeEdits", "nodeTrees"]);
    expect(new Set([...GONE, ...FROZEN]).size).toBe(GONE.length + FROZEN.length);
  });

  test("nothing reads a frozen table but the two that delete from it", () => {
    const asks = new RegExp(`(?:query|insert)\\(\\s*"(?:${FROZEN.join("|")})"`);
    const readers = globSync("**/*.ts", { cwd: functions }).filter((file) => asks.test(readFileSync(join(functions, file), "utf8")));
    expect(readers).toEqual(["nodesPurge.ts"]);
  });
});

describe("the job", () => {
  async function seeded(t: TestConvex) {
    const owner = await createUser(t, "old-rows@example.invalid");
    const workspaceId = await createWorkspace(t, owner, "old-rows");
    await t.run(async (ctx) => {
      for (let seq = 0; seq < 1_200; seq += 1) await ctx.db.insert("nodeTreeEdits", { workspaceId, edits: [], editsDueAt: seq });
      for (let at = 0; at < 7; at += 1) await ctx.db.insert("nodePrivacy", { workspaceId, invalid: false, folders: [], notes: [], observedAt: at });
      await ctx.db.insert("nodes", { workspaceId, path: "kept.md", name: "kept.md", kind: "file", observedAt: 1 });
      await ctx.db.insert("nodeChaosDays", { workspaceId, day: "2026-10-01", all: 40, team: 20 });
    });
    return workspaceId;
  }

  test("a count changes nothing", async () => {
    const t = setupTest();
    await seeded(t);
    const counted = { nodeTreeEdits: 500, nodePrivacy: 5 };
    expect(await t.mutation(internal.functions.nodesPurge.purge, { old: "count" })).toEqual(counted);
    expect(await t.mutation(internal.functions.nodesPurge.purge, { old: "count" })).toEqual(counted);
  });

  test("deletes every old row, and nothing else", async () => {
    vi.useFakeTimers();
    const t = setupTest();
    const workspaceId = await seeded(t);
    await t.mutation(internal.functions.nodesPurge.purge, { old: "delete" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await t.mutation(internal.functions.nodesPurge.purge, { old: "count" })).toEqual({});
    const kept = await t.run(async (ctx) => [
      (await ctx.db.query("nodes").collect()).length,
      (await ctx.db.query("nodeChaosDays").collect()).length,
      (await ctx.db.get(workspaceId)) !== null,
    ]);
    expect(kept).toEqual([1, 1, true]);
  });

  test("an old grant goes without telling any object", async () => {
    vi.useFakeTimers();
    const t = setupTest();
    const workspaceId = await seeded(t);
    await t.run(async (ctx) => {
      const nodeId = (await ctx.db.query("nodes").first())!._id;
      const granteeUserId = (await ctx.db.query("users").first())!._id;
      // An object that decides its own access, which every change recorded here would be sent to.
      await ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "object", since: 1, backfilledAt: 1, access: "object" });
      const grant = { workspaceId, nodeId, role: "view" as const, at: 1, source: "owner" as const };
      await ctx.db.insert("nodeAccess", { ...grant, granteeKind: "email", granteeEmail: "friend@example.invalid" });
      await ctx.db.insert("nodeAccess", { ...grant, granteeKind: "user", granteeUserId });
      for (const row of await ctx.db.query("nodeTreeEdits").collect()) await ctx.db.delete(row._id);
      for (const row of await ctx.db.query("accessObjectOutbox").collect()) await ctx.db.delete(row._id);
    });
    expect(await t.mutation(internal.functions.nodesPurge.purge, { old: "delete" })).toEqual({ nodeAccess: 2 });
    expect(await t.run(async (ctx) => await ctx.db.query("accessObjectOutbox").collect())).toEqual([]);
  });

  test("a call that names neither, or both, deletes nothing", async () => {
    const t = setupTest();
    const workspaceId = await seeded(t);
    await expect(t.mutation(internal.functions.nodesPurge.purge, {})).rejects.toThrow("Name one workspace");
    await expect(t.mutation(internal.functions.nodesPurge.purge, { workspaceId, old: "delete" })).rejects.toThrow("Name one workspace");
    expect(await t.mutation(internal.functions.nodesPurge.purge, { old: "count" })).toEqual({ nodeTreeEdits: 500, nodePrivacy: 5 });
  });
});
