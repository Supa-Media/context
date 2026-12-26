/**
 * Who wrote each person's grant (`nodeAccess.grantedBy`) rides the access set the workspace object keeps
 * (`lib/nodes/accessSet.ts`, SUPA-93 step 2), so the object can apply the block rule to an outsider's grants
 * (`docs/decisions/storage-and-credentials/privacy-from-the-object.md`, the 2026-12-24 entry). The set says whether it
 * carries granters: a snapshot built before this cannot tell "no writer" from "writer not copied".
 *
 * Sabotage, confirmed to fail here: `granteeOf` without `...by` (the writer assertions fail), `refreshSnapshot` without
 * `snapshotGranters: true` (the rebuilt-snapshot assertion fails), and `granters` always true (the old-snapshot
 * assertion fails).
 *
 * When each grant was given (`nodeAccess.at`) rides it the same way, and the set says whether it does (`dated`).
 */

import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { refreshSnapshot } from "../functions/lib/nodes/accessBackfill";
import type { ObjectAccessSet } from "../functions/lib/nodes/accessSet";
import { createUser, createWorkspace, setupTest, type TestConvex } from "./fixtures.helpers";

type SentSet = ObjectAccessSet;

async function world() {
  const t = setupTest();
  const owner = await createUser(t, "granters-owner@example.com");
  await createWorkspace(t, owner, "granters-owner");
  const workspaceId = await createWorkspace(t, owner, "granters-shared", { kind: "shared" });
  const reader = await createUser(t, "granters-reader@example.com");
  const group = await t.run(async (ctx) => {
    const nodeId = await ctx.db.insert("nodes", { workspaceId, path: "plan.md", name: "plan.md", kind: "file", noteId: "note-plan", observedAt: 1 });
    await ctx.db.insert("nodeAccess", { workspaceId, nodeId, granteeKind: "user", granteeUserId: reader, role: "view", grantedBy: owner, at: 11, source: "owner" });
    await ctx.db.insert("nodeAccess", { workspaceId, nodeId, granteeKind: "email", granteeEmail: "guest@example.test", role: "edit", grantedBy: owner, at: 12, source: "share" });
    // A grant written before `grantedBy` was kept names no writer, and none is made up for it.
    await ctx.db.insert("nodeAccess", { workspaceId, nodeId, granteeKind: "email", granteeEmail: "old@example.test", role: "view", at: 13, source: "owner" });
    return nodeId;
  });
  return { t, owner, workspaceId, reader, nodeId: group };
}

const sent = async (t: TestConvex, workspaceId: Id<"workspaces">) =>
  (await t.query(internal.functions.nodesPrivacy.accessSet, { workspaceId })) as SentSet;

const planGrantees = (set: SentSet) => set.rows.find((row) => row.token === "note-plan")?.grantees ?? [];

describe("the access set carries who wrote each person's grant", () => {
  test("from a rebuilt snapshot: each person's grant names its writer, and the set says it carries granters", async () => {
    const { t, owner, workspaceId, reader } = await world();
    await t.run(async (ctx) => {
      await refreshSnapshot(ctx, workspaceId);
    });
    const state = await t.run(async (ctx) => await ctx.db.query("nodeAccessState").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique());
    expect(state?.snapshot).toBeDefined();
    expect(state?.snapshotGranters).toBe(true);
    expect(state?.snapshotDates).toBe(true);

    const set = await sent(t, workspaceId);
    expect(set.granters).toBe(true);
    expect(set.dated).toBe(true);
    expect(planGrantees(set)).toEqual(
      expect.arrayContaining([
        { kind: "user", id: reader, role: "view", grantedBy: owner, grantedAt: 11 },
        { kind: "email", id: "guest@example.test", role: "edit", grantedBy: owner, grantedAt: 12 },
        { kind: "email", id: "old@example.test", role: "view", grantedAt: 13 },
      ]),
    );
    expect(planGrantees(set)).toHaveLength(3);
  });

  test("from the scan (no snapshot stored): the writers are read from the grants themselves", async () => {
    const { t, owner, workspaceId, reader } = await world();
    await t.run(async (ctx) => {
      const state = await ctx.db.query("nodeAccessState").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
      if (state !== null) await ctx.db.patch(state._id, { snapshot: undefined, snapshotGranters: undefined, snapshotDates: undefined });
    });
    const set = await sent(t, workspaceId);
    expect(set.granters).toBe(true);
    expect(planGrantees(set)).toContainEqual({ kind: "user", id: reader, role: "view", grantedBy: owner, grantedAt: 11 });
    expect(set.dated).toBe(true);
  });

  test("from a snapshot built before writers were kept: the set says it carries no granters", async () => {
    const { t, workspaceId, reader } = await world();
    await t.run(async (ctx) => {
      await refreshSnapshot(ctx, workspaceId);
      const state = await ctx.db.query("nodeAccessState").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
      // As an older deployment left it: grantees without writers, and no word on them.
      const snapshot = state!.snapshot!.map((entry) => ({ ...entry, grantees: entry.grantees.map(({ kind, id, role }) => ({ kind, id, role })) }));
      await ctx.db.patch(state!._id, { snapshot, snapshotGranters: undefined });
    });
    const set = await sent(t, workspaceId);
    expect(set.granters).toBe(false);
    expect(planGrantees(set)).toContainEqual({ kind: "user", id: reader, role: "view" });
  });

  test("from a snapshot built with writers but before dates were kept: the set says it has the writers and no dates", async () => {
    const { t, owner, workspaceId, reader } = await world();
    await t.run(async (ctx) => {
      await refreshSnapshot(ctx, workspaceId);
      const state = await ctx.db.query("nodeAccessState").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
      const snapshot = state!.snapshot!.map((entry) => ({ ...entry, grantees: entry.grantees.map(({ grantedAt: _at, ...grantee }) => grantee) }));
      await ctx.db.patch(state!._id, { snapshot, snapshotDates: undefined });
    });
    const set = await sent(t, workspaceId);
    expect(set.granters).toBe(true);
    expect(set.dated).toBe(false);
    expect(planGrantees(set)).toContainEqual({ kind: "user", id: reader, role: "view", grantedBy: owner });

    // The next rebuild has them, and says so.
    await t.run(async (ctx) => {
      await refreshSnapshot(ctx, workspaceId);
    });
    const rebuilt = await sent(t, workspaceId);
    expect(rebuilt.dated).toBe(true);
    expect(planGrantees(rebuilt)).toContainEqual({ kind: "user", id: reader, role: "view", grantedBy: owner, grantedAt: 11 });
  });
});
