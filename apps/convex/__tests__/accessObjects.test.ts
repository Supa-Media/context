/**
 * The record of where each workspace's access is read from (decided by the
 * owner, 2026-11-01, plan "Access lives in the objects";
 * `functions/accessObjectsRows.ts`, `lib/accessObjects/home.ts`).
 *
 * Sabotage, each confirmed to fail a case here: read the workspace switch for
 * the person scope (or the reverse), let a record with no access field read as
 * anything but `convex`, let setting one scope move the other, or overwrite the
 * notes switch when the access switch is set on a workspace with no record.
 */

import { describe, expect, test } from "vitest";
import { convexTest, type TestConvex } from "convex-test";
import schema from "../schema";
import { modules } from "../test.setup";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";

async function workspace(t: ReturnType<typeof convexTest>, kind: "personal" | "shared" = "shared") {
  return await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {} as never);
    return await ctx.db.insert("workspaces", { slug: "acme", displayName: "Acme", createdBy: userId, kind, structureTemplate: "para", createdAt: 1, updatedAt: 1 } as never);
  });
}

/** The notes switch alone, on a record that may already be there. */
const notesHome = (t: TestConvex<typeof schema>, workspaceId: Id<"workspaces">) =>
  t.run(async (ctx) => {
    const record = await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
    if (record === null) await ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "object", since: 5 });
    else await ctx.db.patch(record._id, { home: "object" });
  });

describe("access switch record", () => {
  test("no record, or a notes-only record, is convex for both scopes", async () => {
    const t = convexTest(schema, modules);
    const workspaceId = await workspace(t);
    for (const scope of ["workspace", "person"] as const) {
      expect(await t.query(internal.functions.accessObjectsRows.accessOf, { workspaceId, scope })).toBe("convex");
    }
    await notesHome(t, workspaceId);
    for (const scope of ["workspace", "person"] as const) {
      expect(await t.query(internal.functions.accessObjectsRows.accessOf, { workspaceId, scope })).toBe("convex");
    }
  });

  test("each scope moves alone, and the notes switch is never touched", async () => {
    const t = convexTest(schema, modules);
    const workspaceId = await workspace(t, "personal");
    await t.mutation(internal.functions.accessObjectsRows.recordAccess, { workspaceId, scope: "workspace", home: "dual", now: 10 });
    expect(await t.query(internal.functions.accessObjectsRows.accessOf, { workspaceId, scope: "workspace" })).toBe("dual");
    expect(await t.query(internal.functions.accessObjectsRows.accessOf, { workspaceId, scope: "person" })).toBe("convex");
    expect(await t.query(internal.functions.workspaceObjectsRows.homeOf, { workspaceId })).toBe("bucket");

    await notesHome(t, workspaceId);
    await t.mutation(internal.functions.accessObjectsRows.recordAccess, { workspaceId, scope: "person", home: "object", now: 20 });
    expect(await t.query(internal.functions.accessObjectsRows.accessOf, { workspaceId, scope: "person" })).toBe("object");
    expect(await t.query(internal.functions.accessObjectsRows.accessOf, { workspaceId, scope: "workspace" })).toBe("dual");
    expect(await t.query(internal.functions.workspaceObjectsRows.homeOf, { workspaceId })).toBe("object");
  });

  test("workspaceFacts names a personal workspace's one owner", async () => {
    const t = convexTest(schema, modules);
    const { workspaceId, userId } = await t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", {} as never);
      const workspaceId = await ctx.db.insert("workspaces", { slug: "nora", displayName: "S", createdBy: userId, kind: "personal", structureTemplate: "para", createdAt: 1, updatedAt: 1 } as never);
      await ctx.db.insert("workspaceMembers", { workspaceId, userId, role: "owner", joinedAt: 1 });
      return { workspaceId, userId };
    });
    expect(await t.query(internal.functions.accessObjectsRows.workspaceFacts, { workspaceId })).toEqual({ personal: true, personId: userId });
  });
});
