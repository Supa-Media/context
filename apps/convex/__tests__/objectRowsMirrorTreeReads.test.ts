/**
 * What a mirrored tree change reads (`lib/nodes/mirrorTree.ts`, `accessBackfill.ts` `refreshSnapshotAfterMove`),
 * Convex usage 2026-11-28: `objectRowsMirror.tree` was the largest single reader of the cycle.
 *
 * A move that touches no row with a setting bumps the access version without scanning the access rows again, and
 * the snapshot it leaves is the one a full scan builds. A move of a row with a setting still scans. A change with no
 * move reads no reader mirror.
 *
 * Sabotage, confirmed to fail: `refreshSnapshotAfterMove` always calling `refreshSnapshot` (the marker entry is
 * dropped), and `mirrorTree` reading the reader mirror whatever the change (the mirror count goes to 1).
 */

import { beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { boundWorkspace, tester, type T } from "./noteIds/noteIds.helpers";
import { refreshSnapshot, snapshotOf } from "../functions/lib/nodes/accessBackfill";

const reads = vi.hoisted(() => ({ mirrors: 0 }));

vi.mock("../functions/lib/nodes/readerRules", async (original) => {
  const actual = await original<typeof import("../functions/lib/nodes/readerRules")>();
  return {
    ...actual,
    readerMirror: async (...args: Parameters<typeof actual.readerMirror>) => {
      reads.mirrors += 1;
      return await actual.readerMirror(...args);
    },
  };
});

/** The workspace's `nodeAccessState` row (the test harness's `ctx` is untyped, so it is found by a filter). */
async function stateIn(ctx: { db: { query: (table: "nodeAccessState") => { collect: () => Promise<unknown[]> } } }, ws: Id<"workspaces">) {
  return ((await ctx.db.query("nodeAccessState").collect()) as Doc<"nodeAccessState">[]).find((row) => row.workspaceId === ws) ?? null;
}

const FOLDER_NEW = "o_4123456789abcdef0123456789abcdef";

beforeEach(() => {
  reads.mirrors = 0;
});

/**
 * A snapshot entry no row holds, put beside what the scan stored: a scan of the rows drops it, and a version bump
 * without a scan keeps it. That is how these cases tell whether the access rows were read again.
 */
const MARKER = { path: "9-marker/none.md", noteId: "marker", kind: "file" as const, base: "private" as const, grantees: [] };
const scanned = (paths: string[] | undefined) => !(paths ?? []).includes(MARKER.path);

/** `1-projects/plan.md`, and a private `2-areas/secret.md`, with the access snapshot stored as the rows stand. */
async function seed(t: T, ws: Id<"workspaces">) {
  const ids = await t.run(async (ctx) => {
    await ctx.db.insert("workspaceObjectHomes", { workspaceId: ws, home: "object", since: 0 });
    const projects = await ctx.db.insert("nodes", { workspaceId: ws, path: "1-projects", name: "1-projects", kind: "folder", observedAt: 1 });
    const plan = await ctx.db.insert("nodes", {
      workspaceId: ws, path: "1-projects/plan.md", parentId: projects, name: "plan.md", kind: "file", etag: "e1", observedAt: 1,
    });
    const areas = await ctx.db.insert("nodes", { workspaceId: ws, path: "2-areas", name: "2-areas", kind: "folder", observedAt: 1 });
    const secret = await ctx.db.insert("nodes", {
      workspaceId: ws, path: "2-areas/secret.md", parentId: areas, name: "secret.md", kind: "file", etag: "e2", observedAt: 1,
      access: { base: "private" },
    });
    await refreshSnapshot(ctx, ws);
    const state = await stateIn(ctx, ws);
    await ctx.db.patch(state!._id, { snapshot: [...(state!.snapshot ?? []), MARKER] });
    return { plan, secret };
  });
  reads.mirrors = 0;
  return ids;
}

const accessState = (t: T, ws: Id<"workspaces">) =>
  t.run(async (ctx) => await stateIn(ctx, ws));

const accessVersion = (t: T, ws: Id<"workspaces">) =>
  t.run(async (ctx) => ((await ctx.db.query("nodeAccessVersions").collect()) as Doc<"nodeAccessVersions">[]).find((row) => row.workspaceId === ws)?.version);

const change = (overrides: Record<string, unknown> = {}) => ({ moves: [], folders: [], removed: [], trash: false, ...overrides });

describe("objectRowsMirror.tree, the access snapshot after a move", () => {
  test("a move of no row with a setting bumps the version without a scan, and leaves the snapshot a scan builds", async () => {
    const t = tester();
    const ws = await boundWorkspace(t, "tree-reads-plain");
    const { plan } = await seed(t, ws);
    const before = await accessState(t, ws);

    const answer = await t.mutation(internal.functions.objectRowsMirror.tree, {
      workspaceId: ws,
      objectAt: 100,
      record: change({ moves: [{ id: plan, kind: "file", from: "1-projects/plan.md", to: "1-projects/renamed.md", at: 100 }] }),
    });

    expect(answer).toEqual({ applied: true });
    const after = await accessState(t, ws);
    expect(scanned(after?.snapshot?.map((entry) => entry.path))).toBe(false);
    expect(after?.version).toBe((before?.version ?? 0) + 1);
    expect(await accessVersion(t, ws)).toBe(after?.version);
    expect(after?.snapshot).toEqual(before?.snapshot);
    // Without the marker, what was kept is what a scan of the rows builds now.
    expect(after?.snapshot?.filter((entry) => entry.path !== MARKER.path)).toEqual(await t.run(async (ctx) => await snapshotOf(ctx, ws)));
  });

  test("a move of a row with a setting scans again, and the snapshot holds it at its new name", async () => {
    const t = tester();
    const ws = await boundWorkspace(t, "tree-reads-private");
    const { secret } = await seed(t, ws);
    const before = await accessState(t, ws);

    const answer = await t.mutation(internal.functions.objectRowsMirror.tree, {
      workspaceId: ws,
      objectAt: 100,
      record: change({ moves: [{ id: secret, kind: "file", from: "2-areas/secret.md", to: "2-areas/hidden.md", at: 100 }] }),
    });

    expect(answer).toEqual({ applied: true });
    const after = await accessState(t, ws);
    expect(after?.version).toBe((before?.version ?? 0) + 1);
    expect(after?.snapshot?.map((entry) => entry.path)).toEqual(["2-areas/hidden.md"]);
  });

  test("a move of the folder a row with a setting sits in scans again", async () => {
    const t = tester();
    const ws = await boundWorkspace(t, "tree-reads-folder");
    await seed(t, ws);
    const areas = await t.run(async (ctx) => (await ctx.db.query("nodes").collect()).find((row) => row.workspaceId === ws && row.path === "2-areas"));

    const answer = await t.mutation(internal.functions.objectRowsMirror.tree, {
      workspaceId: ws,
      objectAt: 100,
      record: change({ moves: [{ id: areas!._id, kind: "folder", from: "2-areas", to: "1-projects/areas", at: 100 }] }),
    });

    expect(answer).toEqual({ applied: true });
    expect((await accessState(t, ws))?.snapshot?.map((entry) => entry.path)).toEqual(["1-projects/areas/secret.md"]);
  });

  test("with no snapshot stored, a move scans", async () => {
    const t = tester();
    const ws = await boundWorkspace(t, "tree-reads-none");
    const { plan } = await seed(t, ws);
    await t.run(async (ctx) => {
      const state = await stateIn(ctx, ws);
      await ctx.db.delete(state!._id);
    });

    const answer = await t.mutation(internal.functions.objectRowsMirror.tree, {
      workspaceId: ws,
      objectAt: 100,
      record: change({ moves: [{ id: plan, kind: "file", from: "1-projects/plan.md", to: "1-projects/renamed.md", at: 100 }] }),
    });

    expect(answer).toEqual({ applied: true });
    expect((await accessState(t, ws))?.snapshot?.map((entry) => entry.path)).toEqual(["2-areas/secret.md"]);
  });
});

describe("objectRowsMirror.tree, a change with no move", () => {
  test("folders stood up read no reader mirror and touch no access state", async () => {
    const t = tester();
    const ws = await boundWorkspace(t, "tree-reads-folders");
    await seed(t, ws);
    const before = await accessState(t, ws);

    const answer = await t.mutation(internal.functions.objectRowsMirror.tree, {
      workspaceId: ws,
      objectAt: 100,
      record: change({ folders: [{ id: FOLDER_NEW, noteId: null, path: "1-projects/new", role: null, at: 100 }] }),
    });

    expect(answer).toEqual({ applied: true });
    expect(reads.mirrors).toBe(0);
    expect(await accessState(t, ws)).toEqual(before);
  });

  test("a removal reads no reader mirror", async () => {
    const t = tester();
    const ws = await boundWorkspace(t, "tree-reads-removed");
    await seed(t, ws);
    await t.mutation(internal.functions.objectRowsMirror.tree, {
      workspaceId: ws,
      objectAt: 100,
      record: change({ folders: [{ id: FOLDER_NEW, noteId: null, path: "1-projects/new", role: null, at: 100 }] }),
    });

    const answer = await t.mutation(internal.functions.objectRowsMirror.tree, {
      workspaceId: ws,
      objectAt: 200,
      record: change({ removed: [{ id: FOLDER_NEW, at: 200 }] }),
    });

    expect(answer).toEqual({ applied: true });
    expect(reads.mirrors).toBe(0);
  });
});

describe("objectRowsMirror.tree, an erase", () => {
  // Sabotage, confirmed to fail: removing the `refreshSnapshot` call after the removals in `mirrorTree` leaves the
  // erased path in the stored snapshot, and the marker entry (which only a scan drops) stays too.
  test("erasing a private row rescans the access snapshot, so its entry and grantees leave it", async () => {
    const t = tester();
    const ws = await boundWorkspace(t, "tree-reads-erase");
    const { secret } = await seed(t, ws);
    await t.run((ctx) =>
      ctx.db.insert("nodeAccess", { workspaceId: ws, nodeId: secret, granteeKind: "members", role: "view", at: 1, source: "owner" }),
    );
    expect((await accessState(t, ws))?.snapshot?.map((entry) => entry.path)).toContain("2-areas/secret.md");

    const answer = await t.mutation(internal.functions.objectRowsMirror.tree, {
      workspaceId: ws,
      objectAt: 300,
      record: change({ removed: [{ id: secret, at: 300 }], erase: true, trash: true }),
    });

    expect(answer).toEqual({ applied: true });
    const after = await accessState(t, ws);
    expect(after?.snapshot?.map((entry) => entry.path)).not.toContain("2-areas/secret.md");
    expect(scanned(after?.snapshot?.map((entry) => entry.path))).toBe(true);
  });
});
