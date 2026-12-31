/**
 * The control plane's tree reads come from the workspace's object once its notes live there
 * (`lib/nodes/objectTreeStore.ts`): `servedNodesStore`, the store behind the console's file list, walk, paths, map,
 * folder notes, chaos score and folder icons and behind the gateway's manifest and facts, pages the object's rows
 * and judges them by the rules the object holds, through the gateway's real door into a real object on node:sqlite.
 *
 * Parity first: after a real push, the object's store answers exactly what Convex's rows answer, for an owner and for
 * a team member kept out of a private folder. Then: while the object cannot be the whole answer (a push that may narrow
 * or replace the tree, the object behind) nothing answers, and a walk that finds the
 * object behind part way fails rather than mixing the two. A content edit still waiting is read from the object.
 *
 * Sabotage, each confirmed to fail a case here: drop the object branch from `servedNodesStore` (the object-only rows
 * never show), drop the `treeReadsWait` check (a share taken back is served from the object's older rules), drop the
 * `behind` check on the first page (the object's pre-narrowing rules are used), ignore `root` in `filesPage`.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { canSee } from "../functions/lib/privacy";
import { loadPrivacyState } from "../functions/lib/fileOps";
import { objectPathOf, objectRowAt } from "../functions/lib/nodes/objectFacts";
import { NO_BUCKET, servedKeys, servedNodesStore } from "../functions/lib/nodes/manifestStore";
import { ObjectTreeBehind, objectFolderListing, objectTreeClient } from "../functions/lib/nodes/objectTreeStore";
import { workspaceFacts } from "../../mcp/src/workspaceStore/facts.js";
import { attachTreeListing } from "../functions/lib/nodes/treeNames";
import { fileInTree, treeJobs } from "../functions/lib/fileOps/treeChecks";
import { texFolderOf } from "../functions/lib/routines/texFolder";
import type { TestConvex } from "./fixtures.helpers";
import { drainScheduled, seedStorageBinding, seedTreeRows } from "./fixtures.helpers";
import { drain, setFolder, setHome, world } from "./workspaceObjectWorld.helpers";
import { setList } from "./rowAccess.helpers";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** An action's context over the test deployment: what `servedNodesStore` runs its queries and the door's ticket through. */
function actionCtx(t: TestConvex): ActionCtx {
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    runQuery: (ref: any, args: any) => t.query(ref, args),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    runMutation: (ref: any, args: any) => t.mutation(ref, args),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    runAction: (ref: any, args: any) => t.action(ref, args),
  } as unknown as ActionCtx;
}

/** What a reader at `scope` is shown by a served store: its keys, each judged by the store's own rules. */
async function shown(store: Awaited<ReturnType<typeof servedNodesStore>>, scope: "private" | "team") {
  if (store === null) return null;
  const privacy = await loadPrivacyState(store);
  return (await servedKeys(store)).filter((key) => canSee(key, scope, privacy.rules, privacy.overrides));
}

const PATHS = ["plans/a.md", "plans/b.md", "secret/rates.md", "todo.md", "zeta/deep/one.md"];

/** A workspace on its object, its rows and rules pushed through the real door, with `secret/` private. */
async function pushedWorld() {
  const w = await world();
  const { t, owner, workspaceId, stores } = w;
  await seedStorageBinding(t, { workspaceId, boundBy: owner, status: "connected" });
  await seedTreeRows(t, workspaceId, PATHS);
  await setFolder(t, workspaceId, owner, "plans", "team");
  await setFolder(t, workspaceId, owner, "secret", "private");
  await setHome(t, workspaceId, "object");
  await t.run(async (ctx) => {
    const ids = (await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId)).collect()).map((row) => row._id);
    await ctx.db.insert("workspaceObjectOutbox", { workspaceId, nodeIds: ids, access: true, at: Date.now() });
  });
  await drain(t, workspaceId);
  stores.get(`workspace:${workspaceId}`)!.rows.setHome("object");
  return w;
}

/** Convex's own answer, as before this change: the store read with the workspace off its object for the moment. */
async function convexAnswer(t: TestConvex, workspaceId: Id<"workspaces">, scope: "private" | "team") {
  await setHome(t, workspaceId, "bucket");
  try {
    return await shown(await servedNodesStore(actionCtx(t), workspaceId, NO_BUCKET), scope);
  } finally {
    await setHome(t, workspaceId, "object");
  }
}

describe("the control plane's tree reads come from the workspace object", () => {
  test("parity: after a push, the object's store shows each reader exactly what Convex's rows show", async () => {
    const { t, workspaceId, ops } = await pushedWorld();
    for (const scope of ["private", "team"] as const) {
      const before = ops().length;
      const fromObject = await shown(await servedNodesStore(actionCtx(t), workspaceId, NO_BUCKET), scope);
      expect(ops().slice(before)).toContain("ws.rows.files");
      expect(fromObject).toEqual(await convexAnswer(t, workspaceId, scope));
    }
    expect(await shown(await servedNodesStore(actionCtx(t), workspaceId, NO_BUCKET), "team")).not.toContain("secret/rates.md");
    expect(await shown(await servedNodesStore(actionCtx(t), workspaceId, NO_BUCKET), "private")).toContain("secret/rates.md");
  });

  test("an object-home read is the object's rows: a row only the object holds shows, and Convex's are not consulted", async () => {
    const { t, workspaceId, stores } = await pushedWorld();
    const held = stores.get(`workspace:${workspaceId}`)!;
    held.rows.put([{ id: "only-in-object", path: "plans/c.md", kind: "file", etag: "c", at: Date.now() + 1000 }]);
    // Convex's tree is no longer served: an answer can only have come from the object.
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("nodeTrees").collect()) await ctx.db.delete(row._id);
    });
    const keys = await shown(await servedNodesStore(actionCtx(t), workspaceId, NO_BUCKET), "team");
    expect(keys).toContain("plans/c.md");
  });

  // Until 2026-12-31 these three asked Convex's rows, which stopped on Dec 26: a routine made later had no run log,
  // and a name taken later read as free. Sabotage: answer either from `functions/testRows` and this fails.
  test("a name taken and a folder's job are the object's word, not the rows Convex stopped keeping", async () => {
    const { t, workspaceId, stores } = await pushedWorld();
    const held = stores.get(`workspace:${workspaceId}`)!;
    held.rows.put([
      { id: "later-note", path: "plans/later.md", kind: "file", etag: "l", at: Date.now() + 1000 },
      { id: "later-tex", path: "helper", kind: "folder", role: "tex", at: Date.now() + 1000 },
    ]);
    Object.assign(held, { facts: workspaceFacts(held.sql, held.objects) });
    const store = Object.create(NO_BUCKET) as typeof NO_BUCKET;
    attachTreeListing(actionCtx(t), workspaceId, store);
    expect(await fileInTree(store, "plans/later.md")).toBe(true);
    expect(await fileInTree(store, "plans/never.md")).toBe(false);
    expect((await treeJobs(store))?.jobs.tex).toBe("helper");
    expect((await treeJobs(store))?.claimed).toContainEqual({ path: "helper", role: "tex" });
    expect(await texFolderOf(actionCtx(t), workspaceId)).toBe("helper");
  });

  // Sabotage: answer "nothing taken" or no jobs where the object fails, and this fails.
  test("an object that fails says nothing is free and names no job", async () => {
    const { t, workspaceId, fail } = await pushedWorld();
    const store = Object.create(NO_BUCKET) as typeof NO_BUCKET;
    attachTreeListing(actionCtx(t), workspaceId, store);
    fail(["ws.rows.names", "ws.facts.rows"]);
    await expect(fileInTree(store, "plans/a.md")).rejects.toMatchObject({ data: { code: "NOT_SERVED" } });
    await expect(treeJobs(store)).rejects.toThrow();
    expect(await texFolderOf(actionCtx(t), workspaceId)).toBeNull();
  });

  // Sabotage: answer either from `functions/testRows` and this fails.
  test("which note is at a path, and where a note is, are the object's word; a failing object says neither", async () => {
    const { t, workspaceId, stores, fail } = await pushedWorld();
    const id = "0199b000-0000-7000-8000-000000000009";
    stores.get(`workspace:${workspaceId}`)!.rows.put([{ id: "later-share", noteId: id, path: "plans/shared.md", kind: "file", etag: "s", at: Date.now() + 1000 }]);
    const ctx = actionCtx(t);
    expect(await objectRowAt(ctx, workspaceId, "plans/shared.md")).toEqual({ kind: "file", noteId: id });
    expect(await objectRowAt(ctx, workspaceId, "plans/none.md")).toBeNull();
    expect(await objectPathOf(ctx, workspaceId, id, "file")).toBe("plans/shared.md");
    expect(await objectPathOf(ctx, workspaceId, id, "folder")).toBeNull();
    fail(["ws.share.list", "ws.share.entry"]);
    await expect(objectRowAt(ctx, workspaceId, "plans/shared.md")).rejects.toThrow();
    await expect(objectPathOf(ctx, workspaceId, id, "file")).rejects.toThrow();
  });

  test("single levels skip descendants and unrelated pages, including across a folder cursor", async () => {
    const { t, workspaceId, stores, ops } = await pushedWorld();
    const held = stores.get(`workspace:${workspaceId}`)!;
    const paths = ["plans/📁/one.md", "plans/📁/two.md", "plans/📁0.md", "plans/📁/nested/x.md"];
    held.rows.put(paths.map((path, i) => ({ id: `extra-${i}`, path, kind: "file", at: Date.now() })));
    const store = (await servedNodesStore(actionCtx(t), workspaceId, NO_BUCKET))!;
    const before = ops().length;
    const first = await store.list({ prefix: "plans/", delimiter: "/", limit: 3 });
    expect(first.objects.map((o) => o.key)).toEqual(["plans/a.md", "plans/b.md"]);
    expect(first.delimitedPrefixes).toEqual(["plans/📁/"]);
    expect(first.cursor).toBe("plans/📁/");
    const next = await store.list({ prefix: "plans/", delimiter: "/", cursor: first.cursor });
    expect(next.objects.map((o) => o.key)).toEqual(["plans/📁0.md"]);
    expect(next.truncated).toBe(false);
    const nested = await store.list({ prefix: "plans/📁/", delimiter: "/" });
    expect(nested.objects.map((o) => o.key)).toEqual(["plans/📁/one.md", "plans/📁/two.md"]);
    expect(nested.delimitedPrefixes).toEqual(["plans/📁/nested/"]);
    expect(ops().slice(before)).toEqual(["ws.rows.level", "ws.rows.level", "ws.rows.level"]);
  });

  test("a workspace still on the bucket never asks its object", async () => {
    const { t, owner, workspaceId, ops } = await world();
    await seedTreeRows(t, workspaceId, PATHS);
    await setFolder(t, workspaceId, owner, "secret", "private");
    const keys = await shown(await servedNodesStore(actionCtx(t), workspaceId, NO_BUCKET), "private");
    expect(keys).toEqual(expect.arrayContaining(PATHS));
    expect(ops()).not.toContain("ws.rows.files");
  });

  test("a share taken back and not yet pushed is not answered at all, never from the object's older rules or Convex's rows", async () => {
    const { t, workspaceId, ops } = await pushedWorld();
    // The object stays reachable; only the push has not run yet (its scheduled drain waits below).
    expect(
      await setList(t, { workspaceId, path: "plans", grantees: [], base: "private" }),
    ).toMatchObject({ ok: true });
    const before = ops().length;
    expect(await servedNodesStore(actionCtx(t), workspaceId, NO_BUCKET)).toBeNull();
    expect(ops().slice(before)).not.toContain("ws.rows.files");
    await drainScheduled(t);
    await drain(t, workspaceId);
    const after = ops().length;
    expect(await shown(await servedNodesStore(actionCtx(t), workspaceId, NO_BUCKET), "team")).not.toContain("plans/a.md");
    expect(ops().slice(after)).toContain("ws.rows.files");
  });

  test("a content edit still waiting is read from the object, and a long outbox is not", async () => {
    const { t, workspaceId, ops } = await pushedWorld();
    await t.run(async (ctx) => {
      await ctx.db.insert("workspaceObjectOutbox", { workspaceId, nodeIds: [], access: false, at: Date.now() });
    });
    const before = ops().length;
    expect(await shown(await servedNodesStore(actionCtx(t), workspaceId, NO_BUCKET), "team")).toContain("plans/a.md");
    expect(ops().slice(before)).toContain("ws.rows.files");
    // Past the cap the read cannot see whether a later entry narrows, so nothing answers.
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("workspaceObjectOutbox").collect()) await ctx.db.delete(row._id);
      for (let n = 0; n < 50; n += 1) {
        await ctx.db.insert("workspaceObjectOutbox", { workspaceId, nodeIds: [], access: false, at: n });
      }
    });
    const mid = ops().length;
    expect(await servedNodesStore(actionCtx(t), workspaceId, NO_BUCKET)).toBeNull();
    expect(ops().slice(mid)).not.toContain("ws.rows.files");
  });

  test("an object with a mark open is not read, and Convex's rows don't answer for it", async () => {
    const { t, workspaceId, stores } = await pushedWorld();
    const held = stores.get(`workspace:${workspaceId}`)!;
    held.marks.open("a-narrowing-in-flight", 60_000);
    held.rows.put([{ id: "only-in-object", path: "plans/c.md", kind: "file", etag: "c", at: Date.now() + 1000 }]);
    // The object waits its two seconds for the mark, then says behind.
    expect(await servedNodesStore(actionCtx(t), workspaceId, NO_BUCKET)).toBeNull();
  });

  test("a walk that finds the object behind part way fails rather than mixing the object's rows with Convex's", async () => {
    const { t, workspaceId, stores, onCall } = await pushedWorld();
    const store = await servedNodesStore(actionCtx(t), workspaceId, NO_BUCKET);
    expect(store).not.toBeNull();
    const held = stores.get(`workspace:${workspaceId}`)!;
    onCall(async (op) => {
      if (op === "ws.rows.files") held.marks.open("late-mark", 60_000);
    });
    await expect(servedKeys(store!)).rejects.toBeInstanceOf(ObjectTreeBehind);
  });
});

describe("the object's file pages", () => {
  test("page in path order, beneath a root, after a cursor, files only and never gone rows", async () => {
    const { workspaceId, stores } = await pushedWorld();
    const rows = stores.get(`workspace:${workspaceId}`)!.rows;
    rows.put([{ id: "gone-one", path: "plans/gone.md", kind: "file", at: Date.now() + 1000 }]);
    rows.remove(["gone-one"], Date.now() + 2000);
    const all = [];
    let after: string | null = null;
    for (;;) {
      const page: { rows: { path: string }[]; cursor: string | null } = rows.filesPage({ after, limit: 2 });
      all.push(...page.rows.map((row) => row.path));
      if (page.cursor === null) break;
      after = page.cursor;
    }
    expect(all).toEqual([...PATHS].sort());
    expect(rows.filesPage({ root: "plans" }).rows.map((row: { path: string }) => row.path)).toEqual(["plans/a.md", "plans/b.md"]);
    expect(rows.filesPage({ root: "zeta" }).rows.map((row: { path: string }) => row.path)).toEqual(["zeta/deep/one.md"]);
    expect(rows.filesPage({ root: "plans", after: "plans/a.md" }).rows.map((row: { path: string }) => row.path)).toEqual(["plans/b.md"]);
  });

  test("an object whose notes do not live there yet answers not served", async () => {
    const { t, workspaceId, stores } = await pushedWorld();
    stores.get(`workspace:${workspaceId}`)!.rows.setHome("dual");
    // The control plane still says object, so only the object's own answer can send this to Convex.
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("nodeTrees").collect()) await ctx.db.delete(row._id);
    });
    expect(await servedNodesStore(actionCtx(t), workspaceId, NO_BUCKET)).toBeNull();
  });
});

describe("one folder's listing comes from the workspace object", () => {
  const listServed = (t: TestConvex, workspaceId: Id<"workspaces">, path: string, scope: "private" | "team") =>
    t.query(internal.functions.testRows.listServed, { workspaceId, path, scope });

  test("parity: the object's listing equals Convex's for every folder, owner and team", async () => {
    const { t, workspaceId } = await pushedWorld();
    for (const scope of ["private", "team"] as const) {
      for (const path of ["", "plans", "secret", "zeta", "zeta/deep", "nothing"]) {
        const fromObject = await objectFolderListing(actionCtx(t), workspaceId, { path, scope, grantedNames: [], audience: "member" });
        expect(fromObject).not.toBeNull();
        // Convex answers only for a workspace that is not on its object, so it is taken off for the comparison.
        expect(await listServed(t, workspaceId, path, scope)).toBeNull();
        await setHome(t, workspaceId, "bucket");
        const { kind, ...convex } = (await listServed(t, workspaceId, path, scope)) as Record<string, unknown>;
        await setHome(t, workspaceId, "object");
        expect(kind).toBe("listing");
        expect(fromObject).toEqual(convex);
      }
    }
    const team = await objectFolderListing(actionCtx(t), workspaceId, { path: "", scope: "team", grantedNames: [], audience: "member" });
    expect(JSON.stringify(team)).not.toContain("secret/rates.md");
  });

  test("a change waiting in the outbox, or a mark open, leaves the listing to Convex", async () => {
    const { t, workspaceId, stores } = await pushedWorld();
    expect(
      await setList(t, { workspaceId, path: "plans", grantees: [], base: "private" }),
    ).toMatchObject({ ok: true });
    expect(await objectFolderListing(actionCtx(t), workspaceId, { path: "plans", scope: "team", grantedNames: [], audience: "member" })).toBeNull();
    await drainScheduled(t);
    await drain(t, workspaceId);
    expect(await objectFolderListing(actionCtx(t), workspaceId, { path: "", scope: "team", grantedNames: [], audience: "member" })).not.toBeNull();
    stores.get(`workspace:${workspaceId}`)!.marks.open("listing-mark", 60_000);
    expect(await objectFolderListing(actionCtx(t), workspaceId, { path: "", scope: "team", grantedNames: [], audience: "member" })).toBeNull();
  });

  test("a workspace not on its object has no tree client", async () => {
    const { t, workspaceId, ops } = await world();
    await seedTreeRows(t, workspaceId, PATHS);
    expect(await objectTreeClient(actionCtx(t), workspaceId)).toBeNull();
    expect(ops()).not.toContain("ws.rows.listing");
  });
});
