/**
 * The writers with no request behind them tell the workspace's object first too (`functions/lib/rowWatch/objectFirst.ts`),
 * so the gateway can stop asking the control plane, beside every object read, whether the object is behind.
 *
 * Production's report of narrowing writes that opened no mark (`workspaceObjectMarks.report`, 2026-11-02, 72 hours)
 * named the fact fill's `nodeFacts.record` (43 writes) and `bugNotes.shareWithTeam` (3). Here: a fact fill is not a narrowing at all; the trash's
 * erasure is the object's own (`ws.write.erase`), and a narrowing that still
 * skipped the object is held to "behind" by the push that carries it, even when that push fails.
 *
 * Sabotage, each confirmed to fail a case here: put `sealed` back among the fields that place a row (the facts drop is
 * recorded as unmarked), let the trash's erasure claim rows in Convex again where the notes live in the object (the erase case sees no `ws.write.erase`),
 * and drop the drain's cover for
 * unmarked entries (the object serves the old share with no behind while the push fails).
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { asUser, seedStorageBinding, seedTreeRows, type TestConvex } from "./fixtures.helpers";
import { atHome, drain, outbox, setFolder, setHome, world } from "./workspaceObjectWorld.helpers";
import { idKeyFor } from "../functions/lib/nodes/noteIds";
import { ensureCopyRow } from "../functions/lib/noteIds/state";
import { setAccessRow } from "../functions/lib/nodes/setAccess";
import type { MutationCtx } from "../_generated/server";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const marks = (t: TestConvex) => t.run(async (ctx) => await ctx.db.query("workspaceObjectMarks").collect());
const unmarked = (t: TestConvex) => t.run(async (ctx) => await ctx.db.query("workspaceObjectUnmarked").collect());
const liveAt = (t: TestConvex, workspaceId: Id<"workspaces">, path: string) =>
  t.run(async (ctx) => {
    const rows = await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId).eq("path", path)).collect();
    return rows.some((row) => row.goneAt === undefined);
  });

/** A team folder of notes (and whatever else `paths` adds), judged in its object, the object caught up. */
async function inObject(paths: string[] = []) {
  const w = await world();
  const { t, owner, workspaceId } = w;
  await seedStorageBinding(t, { workspaceId, boundBy: owner, status: "connected" });
  await seedTreeRows(t, workspaceId, ["plans/a.md", "plans/b.md", ...paths]);
  await setFolder(t, workspaceId, owner, "plans", "team");
  await setHome(t, workspaceId, "object");
  await t.run(async (ctx) => {
    const ids = (await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId)).collect()).map((row) => row._id);
    await ctx.db.insert("workspaceObjectOutbox", { workspaceId, nodeIds: ids, access: true, at: Date.now() });
  });
  await drain(t, workspaceId);
  atHome(w);
  expect(await w.lookup("plans/a.md", "team")).toMatchObject({ found: true });
  return w;
}

describe("background writers tell the object first", () => {
  test("a fact fill that lands where the notes live in the object writes nothing, and is not recorded as unmarked", async () => {
    const { t, workspaceId } = await inObject();
    await t.mutation(internal.functions.nodeFacts.record, { workspaceId, notes: [{ path: "plans/a.md", links: [], props: null }] });
    const row = await t.run(async (ctx) => await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId).eq("path", "plans/a.md")).first());
    // The object keeps this note's facts (`facts-in-objects.md`); the control plane keeps none, so the pass leaves the
    // row as it was (`background-tree-writers.md`).
    expect(row?.sealed).toBeUndefined();
    expect(await unmarked(t)).toEqual([]);
  });

  test("dropping an encrypted note's facts where the notes live in the object narrows nothing, and is not recorded as unmarked", async () => {
    const { t, workspaceId } = await inObject();
    // Seeded straight into the table, as a fill from before the home switched left it.
    await t.run(async (ctx) => {
      const row = await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId).eq("path", "plans/a.md")).first();
      if (row !== null) await ctx.db.patch(row._id, { sealed: true });
    });
    await t.mutation(internal.functions.nodeFactsDrop.drop, { workspaceId, cursor: null });
    const row = await t.run(async (ctx) => await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId).eq("path", "plans/a.md")).first());
    expect(row?.sealed).toBeUndefined();
    expect(await unmarked(t)).toEqual([]);
  });

  test("emptying the trash where the notes live in the object asks the object to erase, and opens no mark", async () => {
    const trashed = ".context/trash/2026-09-01T05-00-00-000Z/plans/old.md";
    const { t, workspaceId, ops, stores } = await inObject([trashed]);
    stores.get(`workspace:${workspaceId}`)!.rows.setHome("object");
    const before = ops().length;
    await t.action(internal.functions.trashEmptying.eraseWorkspace, { workspaceId });
    // The object is the writer of its rows now (`lib/trash/objectErase.ts`): the control plane removes none itself
    // and so has nothing to tell it first. (This test object keeps no mirror, so its erase is refused and the row
    // stays for the next pass; `__tests__/trash/objectEmptying.test.ts` follows a whole erase.)
    const order = ops().slice(before);
    expect(order).toContain("ws.write.erase");
    expect(order).not.toContain("ws.mark.open");
    expect(await liveAt(t, workspaceId, trashed)).toBe(true);
    expect(await unmarked(t)).toEqual([]);
    expect(await marks(t)).toEqual([]);
  });

  test("a new note brings back a gone row and clears a bare tombstone folder without a narrowing", async () => {
    const { t, workspaceId } = await inObject();
    // A keyed workspace: the switch at `keys` and the flip begun.
    await t.run(async (ctx) => {
      await ctx.db.insert("noteIdLayout", { paused: false, mode: "keys", updatedAt: 1, updatedBy: "test" });
      await ctx.db.patch((await ensureCopyRow(ctx, workspaceId))._id, { keyedAt: 1 });
    });
    const note = (n: string) => `0190a000-0000-7000-8000-00000000000${n}`;
    const adopt = (path: string, noteId: string, at: number) =>
      t.mutation(internal.functions.noteIdsKeyed.adoptKeyed, { workspaceId, path, noteId, key: idKeyFor(noteId, path), etag: `k-${noteId}`, at });
    const remove = (path: string, noteId: string, at: number) =>
      t.mutation(internal.functions.noteIdsKeyed.removeKeyed, { workspaceId, path, key: idKeyFor(noteId, path), at });
    // Two notes removed: each leaves a gone file row, and its emptied folders retired.
    expect(await adopt("drafts/one/x.md", note("a"), 100)).toEqual({ adopted: true });
    expect(await adopt("old/inner/y.md", note("b"), 100)).toEqual({ adopted: true });
    expect(await remove("drafts/one/x.md", note("a"), 200)).toBe(true);
    expect(await remove("old/inner/y.md", note("b"), 200)).toBe(true);
    expect(await liveAt(t, workspaceId, "drafts/one")).toBe(false);
    // A removal hides, and the gateway marks it; this case is about what comes after.
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("workspaceObjectUnmarked").collect()) await ctx.db.delete(row._id);
    });

    // The same name again: the gone file row and its folders come back. A note at a retired folder's name: the bare
    // tombstone is removed so the note can have the name.
    expect(await adopt("drafts/one/x.md", note("c"), 300)).toEqual({ adopted: true });
    expect(await adopt("old/inner", note("d"), 300)).toEqual({ adopted: true });
    expect(await liveAt(t, workspaceId, "drafts/one/x.md")).toBe(true);
    expect(await liveAt(t, workspaceId, "drafts/one")).toBe(true);
    const inner = await t.run(async (ctx) => await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId).eq("path", "old/inner")).collect());
    expect(inner.map((row) => [row.kind, row.goneAt])).toEqual([["file", undefined]]);
    expect(await unmarked(t)).toEqual([]);
  });

  test("a new note born with the access asked for it before it existed narrows nothing", async () => {
    const { t, owner, workspaceId, lookup } = await inObject();
    await t.run(async (ctx) => {
      await ctx.db.insert("noteIdLayout", { paused: false, mode: "keys", updatedAt: 1, updatedBy: "test" });
      await ctx.db.patch((await ensureCopyRow(ctx, workspaceId))._id, { keyedAt: 1 });
    });
    const path = "plans/secret.md";
    // Asked private before the note exists: it waits as a pending entry, and readers already treat the path as closed.
    expect(await t.run(async (ctx) => setAccessRow(ctx as MutationCtx, { workspaceId, path, base: "private", grantees: [], actor: { userId: owner, role: "owner" } }))).toMatchObject({ ok: true });
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("workspaceObjectUnmarked").collect()) await ctx.db.delete(row._id);
    });
    const noteId = "0190a000-0000-7000-8000-00000000000f";
    expect(await t.mutation(internal.functions.noteIdsKeyed.adoptKeyed, { workspaceId, path, noteId, key: idKeyFor(noteId, path), etag: "k-f", at: 100 })).toEqual({ adopted: true });
    const row = await t.run(async (ctx) => await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId).eq("path", path)).first());
    expect(row?.access).toEqual({ base: "private" });
    expect(await unmarked(t)).toEqual([]);
    await drain(t, workspaceId);
    expect(await lookup(path, "team")).toMatchObject({ found: false });
  });

  test("a narrowing that skipped the object still says behind while its push fails, and the push closes it", { timeout: 60_000 }, async () => {
    const { t, owner, workspaceId, lookup, fail } = await inObject();
    fail(["ws.apply"]);
    // The old app path: a public mutation, which cannot tell the object first.
    expect(await asUser(t, owner).mutation(api.functions.nodesAccess.setGrantees, { workspaceId, path: "plans", grantees: [], base: "private" })).toMatchObject({ ok: true });
    expect(await unmarked(t)).toHaveLength(1);
    await drain(t, workspaceId);
    expect(await lookup("plans/a.md", "team")).toMatchObject({ found: true, behind: true });

    // The cover's record says done; a later push closes it with the rows. The real retry comes 30 s later, well past
    // the clock margin a close waits for, so the test moves the record's clock back instead of waiting.
    expect((await marks(t)).map((mark) => mark.doneAt !== undefined)).toEqual([true]);
    await t.run(async (ctx) => {
      for (const mark of await ctx.db.query("workspaceObjectMarks").collect()) await ctx.db.patch(mark._id, { doneAt: 0 });
    });
    fail([]);
    await drain(t, workspaceId);
    expect(await outbox(t, workspaceId)).toEqual([]);
    expect(await lookup("plans/a.md", "team")).toEqual({ path: "plans/a.md", found: false });
    expect(await marks(t)).toEqual([]);
  });
});
