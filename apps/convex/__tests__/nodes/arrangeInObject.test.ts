/**
 * A folder's dragged order and Sort setting where Convex's copy of the tree has stopped
 * (`functions/lib/nodes/arrangeInObject.ts`), through the gateway's real door to a real workspace object. Written to
 * Convex's rows, an order never reached a note made since the copy stopped: it has no row there.
 *
 * SABOTAGE (temporary local edits, reverted): swallow the object's failure and "an object that does not answer" fails.
 */

import { workspaceFacts } from "../../../mcp/src/workspaceStore/facts.js";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../../_generated/api";
import { bodyOf, registerClient, seedConnectedClient, token } from "../controlPlane/fixtures.helpers";
import { createUser, createWorkspace, gatewayPost, setupTest } from "../fixtures.helpers";
import { withSession } from "../session.helpers";
import { putOnObject } from "../treeCopyStop.helpers";
import { world } from "../workspaceObjectWorld.helpers";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** The rows are the object's alone: Convex has none of them, as for notes made since it moved. */
async function stoppedWorld() {
  const w = await world();
  await putOnObject(w.t, w.workspaceId);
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

/** One more person in the workspace, with this role. */
const joined = (w: Pick<Awaited<ReturnType<typeof world>>, "t" | "workspaceId">, role: "member" | "editor") =>
  w.t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { email: `${role}@example.test`, emailVerificationTime: 1 } as never);
    await ctx.db.insert("workspaceMembers", { workspaceId: w.workspaceId, userId, role, joinedAt: 1 });
    return userId;
  });

describe("a workspace on its object", { timeout: 60_000 }, () => {
  test("folder jobs read and write the live object and refuse unavailable settings", async () => {
    const w = await stoppedWorld();
    const workspaceId = w.workspaceId;
    const store = w.stores.get(`workspace:${workspaceId}`)!;
    Object.assign(store, { facts: workspaceFacts(store.sql, store.objects) });
    const jobs = () => w.me.action(api.functions.builtInFolders.jobs, { workspaceId });
    const assign = (path: string) => w.me.action(api.functions.builtInFolders.setJob, { workspaceId, job: "projects", path });
    await assign("Kings/inner");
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

  test("only an owner gives a job, and a member never learns where a private folder doing one is", async () => {
    const w = await stoppedWorld();
    const store = w.stores.get(`workspace:${w.workspaceId}`)!;
    Object.assign(store, { facts: workspaceFacts(store.sql, store.objects) });
    store.rows.putRules({ etag: "r2", accessVersion: 2, folders: [{ prefix: "Kings", visibility: "team" }, { prefix: "Kings/inner", visibility: "private" }], notes: [] });
    await w.me.action(api.functions.builtInFolders.setJob, { workspaceId: w.workspaceId, job: "projects", path: "Kings/inner" });
    const id = await joined(w, "member");
    const member = withSession(w.t, id);
    await expect(member.action(api.functions.builtInFolders.setJob, { workspaceId: w.workspaceId, job: "projects", path: "Kings" })).rejects.toThrow();
    const seen = await member.action(api.functions.builtInFolders.jobs, { workspaceId: w.workspaceId });
    expect(seen.jobs.find((job) => job.job === "projects")?.path).toBeNull();
    expect(seen.jobs.every((job) => !job.canChange && !job.canRemove)).toBe(true);
    expect([seen.guesses, seen.folders]).toEqual([[], []]);
    expect(JSON.stringify(seen)).not.toContain("inner");
  });

  test("an AI client gives and takes a job as its person: an owner only, and refusals come back in words", async () => {
    const w = await stoppedWorld();
    const { workspaceId } = w;
    await registerClient(w.t, "mcp_client_jobs");
    const [owner, editor] = [token("jobs_owner"), token("jobs_editor")];
    const scopes = ["context:read", "context:write", "context:private"];
    await seedConnectedClient(w.t, { workspaceId, userId: w.owner, clientId: "mcp_client_jobs", accessToken: owner, scopes });
    await seedConnectedClient(w.t, { workspaceId, userId: await joined(w, "editor"), clientId: "mcp_client_jobs", accessToken: editor, scopes });
    const ask = async (job: string, path: string | null, accessToken = owner) =>
      (await bodyOf(await gatewayPost(w.t, "/gateway/workspaces/layout", { accessToken, expectedWorkspaceId: workspaceId, job, path }))).layout;
    const role = () => w.stores.get(`workspace:${workspaceId}`)!.rows.get(["in"])[0]?.role;
    expect(await ask("clients", "Kings/inner")).toEqual({ ok: true, job: "clients", folders: ["Kings/inner"] });
    expect(role()).toBe("clients");
    expect(await ask("clients", null, editor)).toMatchObject({ ok: false, message: expect.stringMatching(/owner/i) });
    expect(role()).toBe("clients");
    expect(await ask("clients", null)).toMatchObject({ ok: true });
    expect(role()).not.toBe("clients");
    expect(await ask("archive", "Kings/inner")).toMatchObject({ ok: false, message: expect.stringMatching(/Archive stays at the top/) });
    expect(await ask("projects", null)).toMatchObject({ ok: false, message: expect.stringMatching(/Projects is needed/) });
    expect(await ask("recipes", "Kings")).toMatchObject({ ok: false, message: expect.stringMatching(/about\.md/) });
  });

  test("a view-only member changes no order and no sort, and an unknown sort is refused", async () => {
    const w = await stoppedWorld();
    const member = withSession(w.t, await joined(w, "member"));
    const calls = w.calls();
    await expect(member.action(api.functions.folderOrder.set, { workspaceId: w.workspaceId, parent: "Kings", folders: ["Kings/2.md"] })).rejects.toThrow();
    for (const folder of ["", "Kings"]) await expect(member.action(api.functions.folderSort.set, { workspaceId: w.workspaceId, folder, sort: "custom" })).rejects.toThrow();
    await expect(w.me.action(api.functions.folderSort.set, { workspaceId: w.workspaceId, folder: "Kings", sort: "by-mood" })).rejects.toThrow(/not a way to sort/);
    expect(w.calls()).toBe(calls);
    expect([w.held("b").order, w.held("d").sort]).toEqual([null, null]);
  });

  test("a folder's icon is shown by the object's rules, whatever Convex's rows say", async () => {
    const w = await stoppedWorld();
    const { rows } = w.stores.get(`workspace:${w.workspaceId}`)!;
    for (const [path, icon] of [["Kings", "👑"], ["Kings/inner", "🤫"]]) await w.t.mutation(internal.functions.smallData.setIcon, { workspaceId: w.workspaceId, path: path!, icon: icon! });
    rows.putRules({ etag: "r2", accessVersion: 2, folders: [{ prefix: "Kings", visibility: "team" }, { prefix: "Kings/inner", visibility: "private" }], notes: [] });
    const id = await joined(w, "member");
    const shown = async (who: typeof w.me) => (await who.action(api.functions.folderIcons.list, { workspaceId: w.workspaceId })).map((row) => row.path).sort();
    expect(await shown(withSession(w.t, id))).toEqual(["Kings"]);
    expect(await shown(w.me)).toEqual(["Kings", "Kings/inner"]);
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
    // With nothing beneath to clear, the object is asked only who is named (`fileAccess.ts`).
    const calls = w.calls() + 1;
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
    // Convex has no row for this folder, so only the object can hold the choice; that is not the person's error.
    await w.me.action(api.functions.folderSort.set, { workspaceId: w.workspaceId, folder: "Kings", sort: "name-asc" });
    expect(w.held("d").sort).toBe("name-asc");
  });
});

describe("a workspace with no storage yet", { timeout: 60_000 }, () => {
  test("is told storage is not connected, under a job's name too, and has no folders to set", async () => {
    const t = setupTest();
    const owner = await createUser(t, "new@example.test");
    const workspaceId = await createWorkspace(t, owner, "brand-new");
    const me = withSession(t, owner);
    for (const path of ["inbox/a.md", "notes/a.md"]) {
      await expect(me.action(api.functions.files.writeNote, { workspaceId, path, text: "# A\n" } as never)).rejects.toMatchObject({ data: { code: "STORAGE_NOT_CONNECTED" } });
    }
    const shown = await me.action(api.functions.builtInFolders.jobs, { workspaceId });
    expect(shown.jobs.length).toBeGreaterThan(0);
    expect([shown.jobs.every((job) => job.path === null), shown.folders]).toEqual([true, []]);
    await me.action(api.functions.folderSort.set, { workspaceId, folder: "", sort: "name-asc", inside: true });
    expect(await me.query(api.functions.folderSort.workspaceSort, { workspaceId })).toBe("name-asc");
  });
});
