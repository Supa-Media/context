/**
 * A folder's dragged order and Sort setting where Convex's copy of the tree has stopped
 * (`functions/lib/nodes/arrangeInObject.ts`), through the gateway's real door to a real workspace object. Written to
 * Convex's rows, an order never reached a note made since the copy stopped: it has no row there.
 *
 * SABOTAGE (temporary local edits, reverted): make `arrange` always run `inRows` alone and the first three cases
 * fail; swallow the object's failure and "an object that does not answer" fails.
 */

import { workspaceFacts } from "../../../mcp/src/workspaceStore/facts.js";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../../_generated/api";
import { withSession } from "../session.helpers";
import { putOnObject, stopTreeCopy } from "../treeCopyStop.helpers";
import { setHome, world } from "../workspaceObjectWorld.helpers";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** The rows are the object's alone: Convex has none of them, as for notes made since its copy stopped. */
async function stoppedWorld() {
  const w = await world();
  await putOnObject(w.t, w.workspaceId);
  await stopTreeCopy(w.t);
  await w.lookup("x", "private");
  w.env.WORKSPACE_STORE.get(`workspace:${w.workspaceId}`);
  const { rows } = w.stores.get(`workspace:${w.workspaceId}`)!;
  rows.pinWorkspace(w.workspaceId);
  rows.setHome("object");
  rows.put([
    { id: "d", path: "Kings", kind: "folder", at: 1 },
    { id: "in", path: "Kings/inner", kind: "folder", at: 1, sort: "name-desc" },
    { id: "a", path: "Kings/1.md", kind: "file", at: 1 },
    { id: "b", path: "Kings/2.md", kind: "file", at: 1 },
  ]);
  rows.putRules({ etag: "r", accessVersion: 1, folders: [], notes: [] });
  const held = (id: string) => rows.get([id])[0] as { order: number | null; sort: string | null };
  return { ...w, held, me: withSession(w.t, w.owner) };
}

describe("the tree's copy has stopped", { timeout: 60_000 }, () => {
  test("folder jobs read and write the live object and refuse unavailable settings", async () => {
    const w = await stoppedWorld();
    const workspaceId = w.workspaceId;
    const store = w.stores.get(`workspace:${workspaceId}`)!;
    Object.assign(store, { facts: workspaceFacts(store.sql, store.objects) });
    const jobs = () => w.me.action(api.functions.builtInFolders.jobs, { workspaceId });
    const assign = (path: string) => w.me.action(api.functions.builtInFolders.setJob, { workspaceId, job: "projects", path });
    await assign("Kings/inner");
    // A later change to the stop flag must never bring the old setting back.
    await w.t.run(async (ctx) => {
      for (const flag of await ctx.db.query("featureFlags").collect()) await ctx.db.delete(flag._id);
    });
    const settings = await jobs();
    expect(settings.jobs.find(row => row.job === "projects")?.path).toBe("Kings/inner");
    expect(settings.folders).toContain("Kings/inner");
    await expect(assign("missing")).rejects.toThrow();
    w.hold(true);
    await expect(assign("Kings")).rejects.toThrow();
    await expect(jobs()).rejects.toThrow();
    w.hold(false);
    expect((await jobs()).jobs.find(row => row.job === "projects")?.path).toBe("Kings/inner");
    store.marks.open("pending-narrowing", 60_000);
    await expect(jobs()).rejects.toThrow();
    await expect(assign("Kings")).rejects.toThrow();
    expect(store.rows.get(["in"])[0]?.role).toBe("projects");
  });

  test("a lost order response leaves the copy marked before the object receives the order", async () => {
    const w = await stoppedWorld();
    const workspaceId = w.workspaceId;
    const home = () => w.t.query(internal.functions.workspaceObjectsRows.recordFor, { workspaceId });
    await w.me.action(api.functions.folderSort.set, { workspaceId, folder: "", sort: "custom" });
    expect((await home())?.treeCopyStoppedAt).toBeUndefined();
    let markedBeforeSend = false;
    w.onCall(async op => {
      if (op === "ws.write.arrange") markedBeforeSend = (await home())?.treeCopyStoppedAt !== undefined;
    });
    const send = globalThis.fetch;
    vi.stubGlobal("fetch", async (...args: Parameters<typeof fetch>) => {
      const response = await send(...args);
      if (w.ops().includes("ws.write.arrange")) throw new Error("lost response");
      return response;
    });
    await expect(w.me.action(api.functions.folderOrder.set, { workspaceId, parent: "Kings", folders: ["Kings/2.md"] })).rejects.toThrow(/Try again/);
    expect(markedBeforeSend).toBe(true);
    expect(w.held("b").order).toBe(0);
    expect((await home())?.treeCopyStoppedAt).toEqual(expect.any(Number));
  });

  test("a drag orders notes Convex never had a row for, and Sort is kept on the folder", async () => {
    const w = await stoppedWorld();
    await w.me.action(api.functions.folderOrder.set, { workspaceId: w.workspaceId, parent: "Kings", folders: ["Kings/2.md", "Kings/inner", "Kings/1.md"] });
    await w.me.action(api.functions.folderSort.set, { workspaceId: w.workspaceId, folder: "Kings", sort: "custom" });
    expect([w.held("b").order, w.held("in").order, w.held("a").order]).toEqual([0, 10, 20]);
    expect(w.held("d").sort).toBe("custom");
    // Back to the order with no setting.
    await w.me.action(api.functions.folderSort.set, { workspaceId: w.workspaceId, folder: "Kings", sort: null });
    expect(w.held("d").sort).toBeNull();
  });

  test("the top level's setting stays the workspace's, and Apply to folders inside reaches the object's folders", async () => {
    const w = await stoppedWorld();
    await w.me.action(api.functions.folderSort.set, { workspaceId: w.workspaceId, folder: "", sort: "edited-desc", inside: true });
    expect(await w.me.query(api.functions.folderSort.workspaceSort, { workspaceId: w.workspaceId })).toBe("edited-desc");
    expect(w.held("in").sort).toBeNull();
    // With nothing beneath to clear, the object is not asked.
    const calls = w.calls();
    await w.me.action(api.functions.folderSort.set, { workspaceId: w.workspaceId, folder: "", sort: "custom" });
    expect(w.calls()).toBe(calls);
  });

  test("a folder that is not there is refused, and an object that does not answer is said, never lost quietly", async () => {
    const w = await stoppedWorld();
    await expect(w.me.action(api.functions.folderSort.set, { workspaceId: w.workspaceId, folder: "Gone", sort: "custom" })).rejects.toThrow(/not there/);
    w.hold(true);
    await expect(w.me.action(api.functions.folderOrder.set, { workspaceId: w.workspaceId, parent: "Kings", folders: ["Kings/2.md"] })).rejects.toThrow(/Try again/);
    // The top level's setting is not written either when the folders inside could not be.
    await expect(w.me.action(api.functions.folderSort.set, { workspaceId: w.workspaceId, folder: "", sort: "custom", inside: true })).rejects.toThrow(/Try again/);
    expect(await w.me.query(api.functions.folderSort.workspaceSort, { workspaceId: w.workspaceId })).toBeNull();
  });

  test("somebody who may not edit is refused before the object is asked", async () => {
    const w = await stoppedWorld();
    const stranger = await w.t.run(async (ctx) => await ctx.db.insert("users", { email: "x@example.test", emailVerificationTime: 1 } as never));
    const calls = w.calls();
    await expect(
      withSession(w.t, stranger).action(api.functions.folderOrder.set, { workspaceId: w.workspaceId, parent: "Kings", folders: ["Kings/2.md"] }),
    ).rejects.toThrow();
    expect(w.calls()).toBe(calls);
    expect(w.held("b").order).toBeNull();
  });
});

describe("the tree's copy is kept", { timeout: 60_000 }, () => {
  test("an object-only sort keeps the old copy untrusted after the flag is removed", async () => {
    const w = await stoppedWorld();
    await w.me.action(api.functions.folderSort.set, { workspaceId: w.workspaceId, folder: "Kings", sort: "custom" });
    await w.t.run(async (ctx) => {
      for (const flag of await ctx.db.query("featureFlags").collect()) await ctx.db.delete(flag._id);
    });
    expect(await w.t.query(internal.functions.jobPaths.carry, { workspaceId: w.workspaceId, paths: [] })).toEqual({ stopped: true });
    // Convex has no row for this folder, so only the object can hold the choice; that is not the person's error.
    await w.me.action(api.functions.folderSort.set, { workspaceId: w.workspaceId, folder: "Kings", sort: "name-asc" });
    expect(w.held("d").sort).toBe("name-asc");
  });

  test("a workspace not on its object writes Convex's rows and never asks the object", async () => {
    const w = await stoppedWorld();
    await setHome(w.t, w.workspaceId, "bucket");
    await w.me.action(api.functions.folderOrder.set, { workspaceId: w.workspaceId, parent: "Kings", folders: ["Kings/2.md"] });
    expect(w.ops()).not.toContain("ws.write.arrange");
  });
});
