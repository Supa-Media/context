/**
 * A folder's dragged order and Sort setting where Convex's copy of the tree has stopped
 * (`functions/lib/nodes/arrangeInObject.ts`), through the gateway's real door to a real workspace object. Written to
 * Convex's rows, an order never reached a note made since the copy stopped: it has no row there.
 *
 * SABOTAGE (temporary local edits, reverted): make `arrangeInObject` always answer false and the first three cases
 * fail; swallow the object's failure and "an object that does not answer" fails.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../../_generated/api";
import { withSession } from "../session.helpers";
import { putOnObject, stopTreeCopy } from "../treeCopyStop.helpers";
import { setHome, world } from "../workspaceObjectWorld.helpers";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** The rows are the object's alone: Convex has none of them, as for notes made since its copy stopped. */
async function stoppedWorld({ stopped = true } = {}) {
  const w = await world();
  await putOnObject(w.t, w.workspaceId);
  if (stopped) await stopTreeCopy(w.t);
  await w.lookup("x", "private");
  w.env.WORKSPACE_STORE.get(`workspace:${w.workspaceId}`);
  const { rows } = w.stores.get(`workspace:${w.workspaceId}`)!;
  rows.pinWorkspace(w.workspaceId);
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

test("while the copy is kept, Convex's own rows are written and the object is not asked to arrange", { timeout: 60_000 }, async () => {
  const w = await stoppedWorld({ stopped: false });
  await setHome(w.t, w.workspaceId, "object");
  await w.me.action(api.functions.folderOrder.set, { workspaceId: w.workspaceId, parent: "Kings", folders: ["Kings/2.md"] });
  expect(w.ops()).not.toContain("ws.write.arrange");
});
