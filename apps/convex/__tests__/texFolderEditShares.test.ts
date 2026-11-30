/**
 * Nobody but the person, and Tex acting for them, writes in their Tex folder (Architect, 2026-11-30): an edit grant on
 * the Tex folder or anything inside it is refused where the control plane writes a row's list (`setAccessRow`,
 * `packages/shared/src/texFolderEdit.cjs`). A read grant there stays the owner's choice, and a shared workspace's
 * `tex/` folder is nobody's Tex folder.
 *
 * Sabotage: `texFolderEditRefused` answering false makes "an edit grant ... is refused" fail.
 */
import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { setAccessRow } from "../functions/lib/nodes/setAccess";
import { nodeAt } from "../functions/lib/nodes/paths";
import { createUser, createWorkspace, seedTreeRows, setupTest, type TestConvex } from "./fixtures.helpers";

async function listOn(t: TestConvex, workspaceId: Id<"workspaces">, owner: Id<"users">, path: string, userId: Id<"users">, role: "view" | "edit") {
  return await t.run(async (ctx) =>
    await setAccessRow(ctx as unknown as MutationCtx, { workspaceId, path, base: "private", grantees: [{ kind: "user", userId, role }], actor: { userId: owner, role: "owner" } }),
  );
}

describe("edit grants in a person's Tex folder", () => {
  test("an edit grant on the Tex folder or inside it is refused; a read grant, and an edit grant elsewhere, are not", async () => {
    const t = setupTest();
    const owner = await createUser(t, "owner@example.com");
    const other = await createUser(t, "other@example.com");
    const ws = await createWorkspace(t, owner, "texedit-owner", { kind: "personal" });
    await seedTreeRows(t, ws, ["tex/", "tex/heartbeat.md", "tex/routines/", "tex/routines/daily.md", "texts/", "texts/a.md"]);
    for (const path of ["tex", "tex/heartbeat.md", "tex/routines", "tex/routines/daily.md"]) {
      expect(await listOn(t, ws, owner, path, other, "edit"), path).toEqual({ ok: false, code: "FORBIDDEN" });
    }
    expect((await listOn(t, ws, owner, "tex/heartbeat.md", other, "view")).ok).toBe(true);
    expect((await listOn(t, ws, owner, "texts/a.md", other, "edit")).ok).toBe(true);
  });

  test("a shared workspace's tex folder is not a person's", async () => {
    const t = setupTest();
    const owner = await createUser(t, "owner@example.com");
    const other = await createUser(t, "other@example.com");
    const ws = await createWorkspace(t, owner, "texedit-team", { kind: "shared" });
    await seedTreeRows(t, ws, ["tex/", "tex/notes.md"]);
    expect((await listOn(t, ws, owner, "tex/notes.md", other, "edit")).ok).toBe(true);
  });
});

describe("edit grants made before the guard", () => {
  test("are counted on a dry run, then taken away with read grants kept; nothing outside the Tex folder is touched", async () => {
    const t = setupTest();
    const owner = await createUser(t, "owner@example.com");
    const other = await createUser(t, "other@example.com");
    const reader = await createUser(t, "reader@example.com");
    const ws = await createWorkspace(t, owner, "texedit-sweep", { kind: "personal" });
    await seedTreeRows(t, ws, ["tex/", "tex/heartbeat.md", "projects/", "projects/plan.md"]);
    // As if made before the guard: straight into the table, an edit and a read grant on a Tex note, and an edit grant elsewhere.
    await t.run(async (ctx) => {
      const heartbeat = await nodeAt(ctx.db, ws, "tex/heartbeat.md");
      const plan = await nodeAt(ctx.db, ws, "projects/plan.md");
      for (const [node, userId, role] of [[heartbeat!, other, "edit"], [heartbeat!, reader, "view"], [plan!, other, "edit"]] as const) {
        await ctx.db.insert("nodeAccess", { workspaceId: ws, nodeId: node._id, granteeKind: "user", granteeUserId: userId, role, source: "owner", at: 1 });
      }
      await ctx.db.patch(heartbeat!._id, { access: { base: "private" } });
    });
    const run = (dryRun: boolean) => t.mutation(internal.functions.texFolderEditGrants.sweep, { dryRun });
    expect(await run(true)).toMatchObject({ found: 1, revoked: 0, failed: 0, done: true });
    expect(await run(false)).toMatchObject({ found: 1, revoked: 1, failed: 0, done: true });
    expect(await run(true)).toMatchObject({ found: 0 });
    const roles = await t.run(async (ctx) => (await ctx.db.query("nodeAccess").withIndex("by_workspace", (q) => q.eq("workspaceId", ws)).collect()).map((grant) => `${grant.granteeUserId === reader ? "reader" : "other"}:${grant.role}`).sort());
    expect(roles).toEqual(["other:edit", "reader:view"]);
  });
});
