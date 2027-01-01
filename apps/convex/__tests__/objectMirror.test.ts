/**
 * What the control plane does with a change a workspace object already took (`functions/objectRowsMirror.ts`,
 * `functions/objectAccessMirror.ts`, the route `POST /gateway/rows/mirror` in `functions/lib/gatewayRoutes/rowsMirror.ts`): it writes the audit trail, sends what
 * names a moved path after it, and keeps no copy of a row (SUPA-93). The queue end to end is `nodes/movedLinks.test.ts`.
 *
 * Sabotage, confirmed to fail here: a tree change with no audit returned early in the route ("a move nobody asked for
 * by hand…"), the trash check dropped from `tree` ("a trash leaves…"), and the bad change stopping the batch.
 */

import { hashToken } from "../functions/lib/crypto";
import { describe, expect, test, vi } from "vitest";
import { getFunctionName } from "convex/server";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { gatewayRowsMirrorHandler, ROWS_MIRROR_MAX_CHANGES } from "../functions/lib/gatewayRoutes/rowsMirror";
import { addMember, createUser, createWorkspace, gatewayPost, setupTest, TEST_GATEWAY_SECRET, type TestConvex } from "./fixtures.helpers";
import { putOnObject } from "./treeCopyStop.helpers";

type World = { t: TestConvex; ws: Id<"workspaces">; owner: Id<"users"> };

async function world(): Promise<World> {
  const t = setupTest();
  const owner = await createUser(t, "object-audit@example.com");
  await createWorkspace(t, owner, "audit-owner");
  const ws = await createWorkspace(t, owner, "audit-shared", { kind: "shared" });
  await putOnObject(t, ws);
  return { t, ws, owner };
}

const post = (w: World, changes: unknown, options?: { secret?: string | null }, workspaceId: string = w.ws) =>
  gatewayPost(w.t, "/gateway/rows/mirror", { workspaceId, changes }, options);
const tree = (moves: unknown[], extra: object = {}) => ({ seq: 1, op: "tree", objectAt: 5, record: { moves, folders: [], removed: [], trash: false, ...extra } });
const move = (from: string, to: string, kind = "file") => ({ id: "o_1", kind, from, to, at: 5 });
const audits = (w: World) => w.t.run(async (ctx) => (await ctx.db.query("auditEvents").collect()).map(({ workspaceId, actorUserId, action, paths, details }) => ({ workspaceId, actorUserId, action, paths, details })));
const repairs = (w: World) => w.t.run(async (ctx) => (await ctx.db.query("linkRepairs").collect()).flatMap((entry) => entry.pairs));
const jobs = (w: World) => w.t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).map((job) => ({ name: job.name, args: job.args[0] })));
const stopped = (seq: number) => ({ seq, reason: "stopped" });

describe("POST /gateway/rows/mirror", () => {
  test("refuses a missing or wrong gateway secret, and writes nothing", async () => {
    const w = await world();
    const change = tree([move("a.md", "b.md")], { audit: { actorUserId: w.owner, action: "move", files: 1 } });
    expect((await post(w, [change], { secret: null })).status).toBe(401);
    expect((await post(w, [change], { secret: `${TEST_GATEWAY_SECRET}-wrong` })).status).toBe(401);
    expect(await audits(w)).toEqual([]);
  });

  test("a body that is not a batch is a 400", async () => {
    const w = await world();
    expect((await post(w, [], {}, "not valid!")).status).toBe(400);
    expect((await post(w, undefined)).status).toBe(400);
    expect((await post(w, "nope")).status).toBe(400);
    expect((await post(w, Array.from({ length: ROWS_MIRROR_MAX_CHANGES + 1 }, () => tree([])))).status).toBe(400);
  });

  test("every change an object makes is answered `stopped`, and no row or grant is written for it", async () => {
    const w = await world();
    const rows = () => w.t.run(async (ctx) => [await ctx.db.query("nodes").collect(), await ctx.db.query("nodeAccess").collect()]);
    const before = await rows();
    const changes = ["wrote", "adopt", "access", "accessPending", "narrowBases"].map((op, seq) => ({ seq, op, objectAt: 1, record: { path: "a.md", rows: [] } }));
    expect(await (await post(w, [...changes, { ...tree([]), seq: 9 }])).json()).toEqual({ applied: [], skipped: [...changes.map(({ seq }) => stopped(seq)), stopped(9)] });
    expect(await rows()).toEqual(before);
    expect(await audits(w)).toEqual([]);
    expect(await repairs(w)).toEqual([]);
  });

  test("an unknown op and a change of the wrong shape are skipped, and the rest goes on", async () => {
    const w = await world();
    const good = { ...tree([move("a.md", "b.md")]), seq: 3 };
    const answer = await (await post(w, [{ seq: 1, op: "later" }, { ...tree([{ from: 1, to: "b.md" }]), seq: 2 }, good])).json();
    expect(answer).toEqual({ applied: [], skipped: [{ seq: 1, reason: "unknown op" }, { seq: 2, reason: "bad change" }, stopped(3)] });
    expect(await repairs(w)).toEqual([{ from: "a.md", to: "b.md" }]);
  });

  test("a transient failure stops the batch and says so; the rest is not attempted", async () => {
    const calls: string[] = [];
    const runMutation = vi.fn(async (ref: never) => {
      calls.push(getFunctionName(ref));
      throw new Error("try again");
    });
    const changes = [{ ...tree([]), seq: 1 }, { ...tree([move("a", "b")]), seq: 2 }, { ...tree([move("c", "d")]), seq: 3 }];
    const answer = await gatewayRowsMirrorHandler({ runMutation } as unknown as ActionCtx, { workspaceId: "ws_1", changes });
    expect(await answer.json()).toEqual({ applied: [], skipped: [stopped(1)], stopped: true });
    expect(calls).toEqual(["functions/objectRowsMirror:tree"]);
  });
});

describe("a move", () => {
  test("a move nobody asked for by hand writes no audit line, and its links and pins are sent after it", async () => {
    const w = await world();
    await post(w, [tree([move("a/x.md", "b/x.md"), move("areas/ops", "areas/run", "folder")])]);
    expect(await audits(w)).toEqual([]);
    expect(await repairs(w)).toEqual([{ from: "a/x.md", to: "b/x.md" }, { from: "areas/ops/about.md", to: "areas/run/about.md" }]);
    expect(await w.t.run(async (ctx) => (await ctx.db.query("linkRepairs").collect()).map((entry) => entry.places))).toEqual([[{ from: "a/x.md", to: "b/x.md" }, { from: "areas/ops", to: "areas/run" }]]);
  });

  test("a folder a setting names is followed there", async () => {
    const w = await world();
    await w.t.run((ctx) => ctx.db.patch(w.ws, { meetingsFolder: "inbox/meetings" }));
    await post(w, [tree([move("inbox", "0-inbox", "folder")])]);
    expect(await w.t.run(async (ctx) => (await ctx.db.get(w.ws))?.meetingsFolder)).toBe("0-inbox/meetings");
  });

  test("a trash leaves links, places and settings for a restore, and is told as what it was", async () => {
    const w = await world();
    await w.t.run((ctx) => ctx.db.patch(w.ws, { meetingsFolder: "a" }));
    const trashed = ".context/trash/2026-12-01T00-00-00-000Z/a";
    const asked = (action: string) => ({ trash: true, audit: { actorUserId: w.owner, action, files: 2 } });
    await post(w, [tree([move("a", trashed, "folder")], asked("trash")), tree([move(trashed, "a", "folder")], asked("restore"))]);
    expect(await repairs(w)).toEqual([]);
    expect(await jobs(w)).toEqual([]);
    expect(await w.t.run(async (ctx) => (await ctx.db.get(w.ws))?.meetingsFolder)).toBe("a");
    const by = { workspaceId: w.ws, actorUserId: w.owner };
    expect(await audits(w)).toEqual([
      { ...by, action: "file.archive", paths: ["a", trashed], details: { files: 2, recoverable: true, trash: true } },
      { ...by, action: "file.move", paths: [trashed, "a"], details: { files: 2, restoredFromTrash: true } },
    ]);
  });

  test("a move and an archive are told by who asked; an archive names what was archived, not a merge's own moves", async () => {
    const w = await world();
    await post(w, [
      tree([move("a.md", "b.md")], { audit: { actorUserId: w.owner, action: "move", files: 1 } }),
      tree([move("p/x.md", "archive/p/x.md")], { audit: { actorUserId: "nobody", action: "move", files: 3, archived: { from: "p", to: "archive/p" } } }),
    ]);
    expect(await audits(w)).toEqual([
      { workspaceId: w.ws, actorUserId: w.owner, action: "file.move", paths: ["a.md", "b.md"], details: { files: 1 } },
      { workspaceId: w.ws, actorUserId: undefined, action: "file.archive", paths: ["p", "archive/p"], details: { files: 3, recoverable: true } },
    ]);
  });
});

describe("a change of access", () => {
  test("a visibility change is told, and its activity line and search tier follow; one nobody asked for is not", async () => {
    const w = await world();
    const change = (audit?: object) => ({ seq: 1, op: "access", objectAt: 5, record: { path: "a.md", ...(audit === undefined ? {} : { audit }) } });
    await post(w, [change()]);
    expect(await audits(w)).toEqual([]);
    expect(await jobs(w)).toEqual([]);

    await post(w, [change({ actorUserId: w.owner, to: "private", visibility: "team", exception: true })]);
    expect(await audits(w)).toEqual([{ workspaceId: w.ws, actorUserId: w.owner, action: "visibility.note", paths: ["a.md"], details: { visibility: "team", exception: true } }]);
    const args = (await jobs(w)).map((job) => job.args);
    expect(args).toEqual([
      { workspaceId: w.ws, scope: "private", operation: { kind: "indexNotes", written: [], gone: [], retiered: ["a.md"] } },
      { workspaceId: w.ws, scope: "private", actorName: "@audit-owner", operation: { kind: "visibilityLine", action: "visibility.note", path: "a.md", to: "private", teamVisible: true } },
    ]);
  });

  test("a folder's tier is told as the folder's, with a line and no exception", async () => {
    const w = await world();
    await post(w, [{ seq: 1, op: "access", objectAt: 5, record: { path: "plans", kind: "folder", rowId: "row-1", audit: { actorUserId: w.owner, action: "visibility.folder", to: "team", visibility: "team" } } }]);
    expect(await audits(w)).toEqual([{ workspaceId: w.ws, actorUserId: w.owner, action: "visibility.folder", paths: ["plans"], details: { visibility: "team" } }]);
    expect((await jobs(w)).map((job) => (job.args as { operation: object }).operation)).toContainEqual({ kind: "visibilityLine", action: "visibility.folder", path: "plans", to: "team", teamVisible: true });
  });

  test("a list is told by who came and went, an address only as its digest, with no activity line", async () => {
    const w = await world();
    const list = (record: object) => ({ seq: 1, op: "access", objectAt: 5, record: { path: "a.md", rowId: "row-1", audit: { actorUserId: w.owner, action: "access.list" }, added: [], removed: [], ...record } });
    await w.t.run(async (ctx) => await ctx.db.patch((await ctx.db.query("workspaceObjectHomes").first())!._id, { access: "object" }));
    await post(w, [
      list({ added: [{ kind: "email", id: "Ada@example.com", role: "edit", grantedBy: w.owner, grantedAt: 4 }], removed: [{ kind: "group", id: "g1", role: "view" }] }),
      list({ baseChanged: true }),
    ]);
    const digest = await hashToken("ada@example.com");
    expect(await audits(w)).toEqual([
      { workspaceId: w.ws, actorUserId: w.owner, action: "access.list", paths: [], details: { nodeId: "row-1", addedCount: 1, removedCount: 1, added: `email:${digest}:edit`, removed: "group:g1:view" } },
    ]);
    expect(JSON.stringify(await audits(w))).not.toContain("example.com");
    const queued = await jobs(w);
    expect(queued.flatMap((job) => (job.args as { operation?: { kind: string } }).operation?.kind ?? [])).toEqual(["indexNotes", "indexNotes"]);
    // Who the address is goes back to the object, which can't say; the list that only changed its base asks nothing.
    expect(await w.t.run(async (ctx) => (await ctx.db.query("accessObjectOutbox").collect()).map(({ workspaceId, tables }) => [workspaceId, tables]))).toEqual([[w.ws, ["grantFacts"]]]);
  });

  test("a removed account's grants are told with how many went; ids that name nobody are not", async () => {
    const w = await world();
    const member = await createUser(w.t, "object-audit-member@example.com");
    await addMember(w.t, w.ws, member, "member", w.owner);
    const drop = (record: object) => ({ seq: 1, op: "dropGrantee", objectAt: 5, record });
    await post(w, [drop({ id: member, actorUserId: w.owner, dropped: 2 }), drop({ id: "nobody", actorUserId: w.owner }), drop({ id: member, actorUserId: "nobody" })]);
    expect(await audits(w)).toEqual([{ workspaceId: w.ws, actorUserId: w.owner, action: "access.list", paths: [], details: { removedCount: 2, removed: `user:${member}` } }]);
  });
});
