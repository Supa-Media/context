/**
 * A new workspace opened in its workspace object (`functions/workspaceObjectsMove.ts`, `workspaceObjectsMoveRows.ts`,
 * `lib/scaffold/inObject.ts`).
 *
 * Sabotage, each confirmed to fail a case here: leave the home out of the binding's own step, push the rules without
 * asking the object where it is, drop the rows it had before its storage, schedule no retry, lay the folders without
 * waiting for the object, without their access or with their texts in the bucket alone, let a second run take a held workspace, and sweep one tried within
 * the hour.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { modules } from "../test.setup";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { texObjects } from "../../mcp/src/texStore/objects.js";
import { workspaceAccess } from "../../mcp/src/workspaceStore/accessRows.js";
import { workspaceFacts } from "../../mcp/src/workspaceStore/facts.js";
import { workspaceMarks } from "../../mcp/src/workspaceStore/marks.js";
import { workspaceMembers } from "../../mcp/src/workspaceStore/members.js";
import { mirrorOutbox } from "../../mcp/src/workspaceStore/mirrorOutbox.js";
import { personRows } from "../../mcp/src/workspaceStore/personRows.js";
import { phoneIndexClient } from "../../mcp/src/workspaceStore/phoneIndex.js";
import { workspaceRows } from "../../mcp/src/workspaceStore/rows.js";
import { flushAccessWrites } from "../functions/lib/accessHandOff/flush";
import { managedBucketName } from "../functions/lib/managedStorage";
import { createWorkspace, type TestConvex } from "./fixtures.helpers";
import { configured, paidContext, stubCloudflare } from "./managedProvisioning/fixtures.helpers";
import { memoryS3 } from "./storeStub.helpers";
import { durableSql, world } from "./workspaceObjectWorld.helpers";

async function workspace(t: ReturnType<typeof convexTest>, kind: "personal" | "shared", storage: "managed" | "own" | "none"): Promise<Id<"workspaces">> {
  return await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {} as never);
    const workspaceId = await ctx.db.insert("workspaces", { slug: `w${Math.random().toString(36).slice(2, 10)}`, displayName: "W", createdBy: userId, kind, structureTemplate: "para", createdAt: 1, updatedAt: 1 } as never);
    await ctx.db.insert("workspaceMembers", { workspaceId, userId, role: "owner", joinedAt: 1 } as never);
    if (storage !== "none") {
      await ctx.db.insert("storageBindings", {
        workspaceId,
        provider: "r2",
        endpoint: "https://example.invalid",
        region: "auto",
        bucket: storage === "managed" ? managedBucketName(workspaceId) : "their-own-bucket",
        capabilities: { conditionalWrite: true },
        status: "connected",
        boundBy: userId,
        createdAt: 1,
        updatedAt: 1,
      } as never);
    }
    return workspaceId;
  });
}

describe("facts, lease, sweep and census", () => {
  test("facts tell managed storage from a bucket of one's own", async () => {
    const t = convexTest(schema, modules);
    const managed = await workspace(t, "personal", "managed");
    const own = await workspace(t, "shared", "own");
    const none = await workspace(t, "shared", "none");
    expect(await t.query(internal.functions.workspaceObjectsMoveRows.factsFor, { workspaceId: managed })).toMatchObject({ storage: "managed", personal: true, hasPerson: true, notes: "bucket" });
    expect((await t.query(internal.functions.workspaceObjectsMoveRows.factsFor, { workspaceId: own })).storage).toBe("own");
    expect((await t.query(internal.functions.workspaceObjectsMoveRows.factsFor, { workspaceId: none })).storage).toBe("none");
  });

  test("one run at a time holds a workspace, and a released one waits out the hour before the sweep takes it again", async () => {
    const t = convexTest(schema, modules);
    const workspaceId = await workspace(t, "shared", "managed");
    await t.run((ctx) => ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "object", since: 1 } as never));
    expect(await t.query(internal.functions.workspaceObjectsMoveRows.toMove, { now: 10 })).toEqual([workspaceId]);
    expect(await t.mutation(internal.functions.workspaceObjectsMoveRows.claimMove, { workspaceId, now: 10, until: 1000 })).toBe(true);
    expect(await t.mutation(internal.functions.workspaceObjectsMoveRows.claimMove, { workspaceId, now: 20, until: 2000 })).toBe(false);
    expect(await t.query(internal.functions.workspaceObjectsMoveRows.toMove, { now: 20 })).toEqual([]);
    await t.mutation(internal.functions.workspaceObjectsMoveRows.releaseMove, { workspaceId, now: 30, note: "failed_error" });
    expect(await t.query(internal.functions.workspaceObjectsMoveRows.toMove, { now: 40 })).toEqual([]);
    expect(await t.query(internal.functions.workspaceObjectsMoveRows.toMove, { now: 30 + 60 * 60 * 1000 })).toEqual([workspaceId]);
    expect(await t.mutation(internal.functions.workspaceObjectsMoveRows.claimMove, { workspaceId, now: 40, until: 2000 })).toBe(true);
  });

  test("the sweep lists one not wholly open, never no storage, one wholly open or one still on its bucket", async () => {
    const t = convexTest(schema, modules);
    const own = await workspace(t, "shared", "own");
    await workspace(t, "shared", "none");
    await workspace(t, "shared", "managed");
    const moved = await workspace(t, "shared", "managed");
    await t.run(async (ctx) => {
      await ctx.db.insert("workspaceObjectHomes", { workspaceId: own, home: "object", since: 1 } as never);
      await ctx.db.insert("workspaceObjectHomes", { workspaceId: moved, home: "object", since: 1, access: "object", moveNote: "done_texts" } as never);
    });
    expect(await t.query(internal.functions.workspaceObjectsMoveRows.toMove, { now: 10 })).toEqual([own]);
    // One whose first texts were never looked for comes after it, though newer, and one on a computer not at all.
    const [looked, atHome] = [await workspace(t, "shared", "managed"), await workspace(t, "shared", "managed")];
    await t.run(async (ctx) => {
      for (const workspaceId of [looked, atHome]) await ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "object", since: 1, access: "object", moveNote: "done" } as never);
      await ctx.db.patch(atHome, { localServerHash: "hash" } as never);
    });
    expect(await t.query(internal.functions.workspaceObjectsMoveRows.toMove, { now: 10 })).toEqual([own, looked]);
    expect(await t.query(internal.functions.workspaceObjectsMoveRows.census, {})).toMatchObject({ firstTextsLeft: 2 });
  });

  test("the census counts by storage and home, moved and not, in counts only", async () => {
    const t = convexTest(schema, modules);
    await workspace(t, "shared", "own");
    await workspace(t, "personal", "none");
    const moved = await workspace(t, "shared", "managed");
    const fresh = await workspace(t, "personal", "managed");
    await t.run(async (ctx) => {
      await ctx.db.insert("workspaceObjectHomes", { workspaceId: moved, home: "object", since: 1, access: "object" } as never);
    });
    const census = await t.query(internal.functions.workspaceObjectsMoveRows.census, {});
    expect(census).toMatchObject({
      workspaces: 4,
      storage: { none: 1, own: 1, managed: 2 },
      moved: 1,
      notMoved: 2,
      firstTextsLeft: 1,
      next: { notes: 2 },
      lastNote: { never_tried: 2 },
      notes: { bucket: 2, dual: 0, object: 1 },
      ownNotes: { bucket: 1 },
      texFolders: { none: 4, one: 0, many: 0 },
    });
    expect(JSON.stringify(census)).not.toContain(String(fresh));
    // Two live folders doing the `tex` job is counted as many, and a gone one is not counted.
    await t.run(async (ctx) => {
      const base = { workspaceId: fresh, kind: "folder" as const, role: "tex", name: "tex", observedAt: 1 };
      await ctx.db.insert("nodes", { ...base, path: "tex" } as never);
      await ctx.db.insert("nodes", { ...base, path: "Tex 2", name: "Tex 2" } as never);
      await ctx.db.insert("nodes", { ...base, workspaceId: moved, path: "tex" } as never);
      await ctx.db.insert("nodes", { ...base, workspaceId: moved, path: "old", name: "old", goneAt: 5 } as never);
    });
    const after = await t.query(internal.functions.workspaceObjectsMoveRows.census, {});
    expect(after.texFolders).toEqual({ none: 2, one: 1, many: 1 });
  });
});

/** The real object behind the gateway's door, a stubbed Cloudflare and an empty bucket, for a workspace about to be made. */
async function newWorkspace(slug: string, kind: "personal" | "shared") {
  const w = await world();
  const gateway = globalThis.fetch;
  stubCloudflare();
  const cloudflare = globalThis.fetch;
  const bucket: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("https://gateway.example.invalid")) return await gateway(input, init);
    if (url.startsWith("https://api.cloudflare.com")) return await cloudflare(input, init);
    const method = init?.method ?? "GET";
    bucket.push(`${method} ${new URL(url).pathname}`);
    if (method === "PUT") return new Response(null, { status: 200, headers: { etag: '"e1"' } });
    if (method === "DELETE") return new Response(null, { status: 204 });
    if (url.includes("list-type=2")) return new Response("<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>", { status: 200 });
    return new Response(null, { status: 404 });
  });
  await configured(w.t);
  const { workspaceId, owner } = await paidContext(w.t, slug);
  if (kind === "shared") {
    await w.t.run((ctx) => ctx.db.patch(workspaceId, { kind }));
    await createWorkspace(w.t, owner, `${slug}-home`);
  }
  // The whole object, as `workspaceStore.js` builds it: the world's own keeps no members or access.
  const sql = durableSql();
  const objects = texObjects(sql);
  w.stores.set(`workspace:${workspaceId}`, {
    rows: workspaceRows(sql),
    objects,
    marks: workspaceMarks(sql),
    person: personRows(sql),
    phoneIndex: phoneIndexClient(w.env),
    sql,
    transact: (work: () => never) => sql.transact(work),
    access: workspaceAccess(sql),
    members: workspaceMembers(sql),
    facts: workspaceFacts(sql, objects),
    mirror: mirrorOutbox(sql),
    mirrorSoon: () => {},
    now: () => Date.now(),
  } as never);
  return { ...w, workspaceId, owner, bucket };
}

const recordOf = (t: TestConvex, workspaceId: Id<"workspaces">) =>
  t.run((ctx) => ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique());
const provision = (w: { t: TestConvex; workspaceId: Id<"workspaces"> }) =>
  w.t.action(internal.functions.managedProvisioning.provisionManagedStorage, { workspaceId: w.workspaceId });
const advance = (w: { t: TestConvex; workspaceId: Id<"workspaces"> }) =>
  w.t.action(internal.functions.workspaceObjectsMove.advance, { workspaceId: w.workspaceId });
const scheduled = (t: TestConvex, name: string) =>
  t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.name.includes(name)));

describe("born on its object", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  test("a first binding records the object as the home in the same step, and one run opens it there", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval"] });
    const w = await newWorkspace("born-here", "personal");
    await provision(w);
    expect(await recordOf(w.t, w.workspaceId)).toMatchObject({ home: "object" });
    expect((await scheduled(w.t, "workspaceObjectsMove"))[0]!.args[0]).toEqual({ workspaceId: w.workspaceId });

    await advance(w);
    const held = w.stores.get(`workspace:${w.workspaceId}`)!;
    expect(held.rows.home()).toBe("object");
    expect(held.rows.encryption()).toBe("none");
    expect(held.rows.rules("member")).not.toBeNull();
    expect(await recordOf(w.t, w.workspaceId)).toMatchObject({ home: "object", access: "object", personAccess: "object", moveNote: "done" });
  });

  test("a second run never pushes the control plane's rules or rows over an object that is already the home", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval"] });
    const w = await newWorkspace("born-once", "shared");
    await provision(w);
    await advance(w);
    const before = w.ops().length;
    await advance(w);
    expect(w.ops().slice(before)).toEqual(["ws.state"]);
  });

  test("Tex's notes written before there was storage go with it, and a run that fails tries again by itself", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval"] });
    const w = await newWorkspace("born-late", "shared");
    await w.t.run((ctx) => ctx.db.insert("nodes", { workspaceId: w.workspaceId, path: "tex", name: "tex", kind: "folder", role: "tex", observedAt: 1 } as never));
    await provision(w);
    expect(await recordOf(w.t, w.workspaceId)).toMatchObject({ home: "object" });

    w.fail(["ws.home"]);
    await advance(w);
    expect(w.stores.get(`workspace:${w.workspaceId}`)!.rows.home()).not.toBe("object");
    expect((await recordOf(w.t, w.workspaceId))?.access).toBeUndefined();
    expect((await scheduled(w.t, "workspaceObjectsMove")).map((job) => job.args[0])).toContainEqual({ workspaceId: w.workspaceId, attempt: 1 });

    w.fail([]);
    await advance(w);
    const held = w.stores.get(`workspace:${w.workspaceId}`)!;
    expect(held.rows.home()).toBe("object");
    expect(held.rows.byPath("tex")).toMatchObject({ kind: "folder", role: "tex" });
  });

  test.each(["personal", "shared"] as const)("a new %s workspace's first folders are laid in its object, with their access", async (kind) => {
    // Held, so the layout the binding schedules never runs beside this one: each would lose files to the other.
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval"] });
    const w = await newWorkspace(`laid-${kind}`, kind);
    await provision(w);
    await advance(w);
    await w.t.action(internal.functions.provisioning.verifyStorageBinding, { workspaceId: w.workspaceId, structure: { template: "para", folders: [], kind } } as never);
    const { rows } = w.stores.get(`workspace:${w.workspaceId}`)!;
    for (const path of ["projects", "index.md"]) expect(rows.byPath(path), path).not.toBeNull();
    expect(w.bucket.some((call) => call.startsWith("PUT") && /projects/.test(call))).toBe(false);
    const member = rows.rules("member")!;
    const base = Object.fromEntries((member.folders as { prefix: string; visibility: string }[]).map((entry) => [entry.prefix, entry.visibility]));
    expect(base["projects"]).toBe(kind === "shared" ? "team" : "private");
    expect(rows.byPath("meetings")).toEqual(kind === "personal" ? expect.objectContaining({ role: "meetings" }) : null);
    expect((await w.t.run((ctx) => ctx.db.get(w.workspaceId)))?.meetingsFolder).toBe(kind === "personal" ? "meetings" : undefined);
    // Convex keeps no copy of any of it.
    expect(await w.t.run((ctx) => ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", w.workspaceId)).collect())).toEqual([]);
  });

  /** A bucket that keeps what it is given, behind the gateway's door and Cloudflare. */
  const keeping = (workspaceId: Id<"workspaces">) => {
    const backend = memoryS3(managedBucketName(workspaceId));
    const outer = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      return /^https:\/\/(gateway\.example\.invalid|api\.cloudflare\.com)/.test(url) ? await outer(input, init) : await backend.fetchImpl(input as never, init);
    });
    return backend;
  };
  const textOf = async (w: Awaited<ReturnType<typeof newWorkspace>>, path: string) => {
    const { rows, objects } = w.stores.get(`workspace:${w.workspaceId}`)!;
    const found = await objects.get(rows.byPath(path)?.storageKey ?? "");
    return found === null ? null : await new Response((found as unknown as { body: BodyInit }).body).text();
  };
  const PARA = { template: "para", folders: [], kind: "personal", starters: "web" };

  test("the first notes' texts are in the object, where every reader looks, with a copy in the bucket", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval"] });
    const w = await newWorkspace("first-texts", "personal");
    const backend = keeping(w.workspaceId);
    await provision(w);
    await advance(w);
    await w.t.action(internal.functions.provisioning.verifyStorageBinding, { workspaceId: w.workspaceId, structure: PARA } as never);
    const { rows } = w.stores.get(`workspace:${w.workspaceId}`)!;
    for (const { path, storageKey } of rows.filesPage({ limit: 100 }).rows as { path: string; storageKey: string }[]) {
      expect(await textOf(w, path), path).toBe(backend.objects.get(storageKey)?.body);
    }
    expect(await textOf(w, "projects/about.md")).toContain("# Projects");
  });

  test("a workspace whose first texts went to the bucket alone gets them once, and keeps what it has since saved", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval"] });
    const w = await newWorkspace("missed-texts", "personal");
    const backend = keeping(w.workspaceId);
    await provision(w);
    await advance(w);
    await w.t.action(internal.functions.provisioning.verifyStorageBinding, { workspaceId: w.workspaceId, structure: PARA } as never);
    const { rows, objects } = w.stores.get(`workspace:${w.workspaceId}`)!;
    const first = await textOf(w, "projects/about.md");
    await objects.delete(rows.byPath("projects/about.md")!.storageKey!);
    const older = rows.byPath("index.md")!.storageKey!;
    backend.objects.set(older, { ...backend.objects.get(older)!, body: "older" });
    const index = await textOf(w, "index.md");
    const untried = async () => {
      const record = (await recordOf(w.t, w.workspaceId))!;
      await w.t.run((ctx) => ctx.db.patch(record._id, { moveTriedAt: undefined }));
      return await w.t.query(internal.functions.workspaceObjectsMoveRows.toMove, { now: Date.now() });
    };
    // The sweep starts it, asking for the texts; a bucket that holds one the object refuses is asked again.
    expect(await untried()).toContain(w.workspaceId);
    await w.t.action(internal.functions.workspaceObjectsMove.sweep, {});
    const asked = { workspaceId: w.workspaceId, texts: true };
    expect((await scheduled(w.t, "workspaceObjectsMove")).map((job) => job.args[0])).toContainEqual(asked);
    const put = objects.put;
    objects.put = (async () => null) as never;
    await w.t.action(internal.functions.workspaceObjectsMove.advance, asked);
    objects.put = put;
    expect((await recordOf(w.t, w.workspaceId))?.moveNote).toMatch(/^failed/);
    expect((await scheduled(w.t, "workspaceObjectsMove")).map((job) => job.args[0])).toContainEqual({ ...asked, attempt: 1 });

    await w.t.action(internal.functions.workspaceObjectsMove.advance, asked);
    expect(await textOf(w, "projects/about.md")).toBe(first);
    expect(await textOf(w, "index.md")).toBe(index);
    expect(await untried()).not.toContain(w.workspaceId);
  });

  test("the first folders wait for an object that is not open yet, and open it themselves when nothing else has", async () => {
    const w = await newWorkspace("laid-late", "personal");
    w.fail(["ws.home"]);
    await provision(w);
    const laid = w.t.action(internal.functions.provisioning.verifyStorageBinding, { workspaceId: w.workspaceId, structure: { template: "para", folders: [], kind: "personal" } } as never);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const held = w.stores.get(`workspace:${w.workspaceId}`)!;
    expect(held.rows.byPath("projects")).toBeNull();
    w.fail([]);
    await laid;
    expect(held.rows.home()).toBe("object");
    expect(held.rows.byPath("projects")).not.toBeNull();
    expect(await w.t.run((ctx) => ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", w.workspaceId)).collect())).toEqual([]);
  });

  test("a member removed while who may reach it is copied is gone from the object too", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval"] });
    for (const during of ["ws.members.snapshot", "ws.access.home"]) {
      const w = await newWorkspace(`left-${during.split(".")[2]}`, "shared");
      await provision(w);
      const { workspaceId } = w;
      const gone = await w.t.run(async (ctx) => {
        const userId = await ctx.db.insert("users", {} as never);
        await ctx.db.insert("workspaces", { slug: `gone-${during.length}`, displayName: "G", createdBy: userId, kind: "personal", structureTemplate: "para", createdAt: 1, updatedAt: 1 } as never);
        const personal = (await ctx.db.query("workspaces").order("desc").first())!;
        await ctx.db.insert("workspaceMembers", { workspaceId: personal._id, userId, role: "owner", joinedAt: 1 } as never);
        await ctx.db.insert("workspaceMembers", { workspaceId, userId, role: "editor", joinedAt: 1 } as never);
        return userId;
      });
      let once = true;
      let held: unknown = "never in it";
      w.onCall(async (op) => {
        if (op !== during || !once) return;
        once = false;
        await w.t.run(async (ctx) => {
          const row = (await ctx.db.query("workspaceMembers").withIndex("by_workspace_user", (q) => q.eq("workspaceId", workspaceId).eq("userId", gone)).unique())!;
          await ctx.db.delete(row._id);
          await flushAccessWrites(ctx as never, [{ table: "workspaceMembers", id: row._id, op: "delete", doc: row } as never], { writeBehind: false });
        });
        // A push that ran now would land before the older copy, and nothing would send the removal again.
        await w.t.action(internal.functions.accessObjectPush.drain, { workspaceId });
      });
      await advance(w);
      const members = (w.stores.get(`workspace:${workspaceId}`) as unknown as { members: { member(id: string): unknown; home(): string } }).members;
      held = members.member(String(gone));
      expect(once, during).toBe(false);
      expect(held, during).toBeNull();
      expect(await recordOf(w.t, workspaceId), during).toMatchObject({ access: "object" });
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  test("a layout whose object does not open in time is laid once it does", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "Date"] });
    const w = await newWorkspace("laid-later", "personal");
    w.fail(["ws.home"]);
    await provision(w);
    /** Time passes in steps, so what each step starts can answer before the next. */
    const pass = async (ms: number, until: () => boolean | Promise<boolean> = () => false) => {
      for (let gone = 0; gone < ms && !(await until()); gone += 500) {
        await vi.advanceTimersByTimeAsync(500);
        for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
      }
    };
    const binding = () => w.t.run((ctx) => ctx.db.query("storageBindings").withIndex("by_workspace", (q) => q.eq("workspaceId", w.workspaceId)).unique());
    // The run the binding itself scheduled. It waits on work off this thread, which on a busy runner outlasts the
    // minute's turns, so past the minute it is given up to ten more.
    await pass(60_000);
    await pass(10 * 60_000, async () => (await binding())?.status === "connected");
    expect((await binding())?.status).toBe("connected");
    expect((await binding())?.scaffoldReason).toBeUndefined();
    w.fail([]);
    const { rows } = w.stores.get(`workspace:${w.workspaceId}`)!;
    await pass(5 * 60_000, async () => (await binding())?.scaffoldReason !== undefined);
    expect(rows.byPath("projects")).not.toBeNull();
    expect(await binding()).toMatchObject({ status: "connected", scaffoldReason: "created" });
  });

  test("a layout that can't tell which notes are Context's own is asked again, never settled as somebody's context", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval"] });
    const w = await newWorkspace("laid-unsure", "personal");
    await provision(w);
    await advance(w);
    w.fail(["ws.rows.files"]);
    const lay = { workspaceId: w.workspaceId, structure: { template: "para", folders: [], kind: "personal" } };
    await w.t.action(internal.functions.provisioning.verifyStorageBinding, lay as never);
    const { rows } = w.stores.get(`workspace:${w.workspaceId}`)!;
    expect(rows.byPath("projects")).toBeNull();
    const again = (await scheduled(w.t, "verifyStorageBinding")).map((job) => job.args[0] as { layoutTry?: number }).find((args) => args.layoutTry === 1);
    expect(again).toMatchObject(lay);
    w.fail([]);
    await w.t.action(internal.functions.provisioning.verifyStorageBinding, again as never);
    expect(rows.byPath("projects")).not.toBeNull();
  });

  test.each(["personal", "shared"] as const)("a new %s layout's access that did not go in is tried again", async (kind) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval"] });
    const w = await newWorkspace(`opened-later-${kind}`, kind);
    await provision(w);
    await advance(w);
    w.fail([kind === "shared" ? "ws.write.access" : "ws.write.meetingMonths"]);
    await w.t.action(internal.functions.provisioning.verifyStorageBinding, { workspaceId: w.workspaceId, structure: { template: "para", folders: [], kind } } as never);
    const { rows } = w.stores.get(`workspace:${w.workspaceId}`)!;
    expect(rows.byPath("meetings")).toBeNull();
    // Given once: the try after one that failed later on does not carry it, or it would open a folder closed since.
    const again = (await scheduled(w.t, "workspaceObjectsMove")).map((job) => job.args[0] as { firstAccess?: unknown }).find((args) => args.firstAccess !== undefined);
    w.fail(["ws.access.home"]);
    await w.t.run(async (ctx) => {
      const record = (await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", w.workspaceId)).unique())!;
      await ctx.db.patch(record._id, { access: "dual" });
    });
    await w.t.action(internal.functions.workspaceObjectsMove.advance, { ...again, attempt: 2 } as never);
    expect((await scheduled(w.t, "workspaceObjectsMove")).map((job) => job.args[0])).toContainEqual({ workspaceId: w.workspaceId, attempt: 3 });
    const folders = (rows.rules("member") as { folders: { prefix: string; visibility: string }[] }).folders;
    if (kind === "shared") expect(folders.find((entry) => entry.prefix === "projects")?.visibility).toBe("team");
    else expect(rows.byPath("meetings")).toMatchObject({ role: "meetings" });
  });

  test("a record from before there was storage does not keep a workspace out of its object, and one with notes in its old bucket stays on it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval"] });
    const early = await newWorkspace("recorded-early", "shared");
    await early.t.run((ctx) => ctx.db.insert("workspaceObjectHomes", { workspaceId: early.workspaceId, home: "bucket", since: 1, access: "dual", accessSince: 1 } as never));
    await provision(early);
    await advance(early);
    expect(await recordOf(early.t, early.workspaceId)).toMatchObject({ home: "object", access: "object" });
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();

    const old = await newWorkspace("connected-again", "shared");
    await old.t.run((ctx) => ctx.db.insert("nodes", { workspaceId: old.workspaceId, path: "plan.md", name: "plan.md", kind: "file", storageKey: "notes/n1.md", observedAt: 1 } as never));
    await provision(old);
    expect(await recordOf(old.t, old.workspaceId)).toBeNull();
    expect(await scheduled(old.t, "workspaceObjectsMove")).toEqual([]);
  });
});

test("the hourly sweep skips bindings and members for a finished, leased or cooling-down workspace", async () => {
  const t = convexTest(schema, modules);
  const done = await workspace(t, "personal", "managed");
  const leased = await workspace(t, "personal", "managed");
  const cooling = await workspace(t, "personal", "managed");
  await t.run(async ctx => {
    const moved = { home: "object", access: "object", personAccess: "object", texting: "object", moveNote: "done_texts", since: 1 } as const;
    await ctx.db.insert("workspaceObjectHomes", { workspaceId: done, ...moved });
    await ctx.db.insert("workspaceObjectHomes", { workspaceId: leased, home: "object", since: 1, moveLeaseUntil: 100 });
    await ctx.db.insert("workspaceObjectHomes", { workspaceId: cooling, home: "object", since: 1, moveTriedAt: 1 });
    const read = vi.spyOn(ctx.db, "query");
    try {
      const { moveCandidates } = await import("../functions/workspaceObjectsMoveRows");
      expect(await moveCandidates(ctx.db, 10)).toEqual([]);
      expect(read.mock.calls.map(call => call[0])).not.toContain("storageBindings");
      expect(read.mock.calls.map(call => call[0])).not.toContain("workspaceMembers");
    } finally {
      read.mockRestore();
    }
  });
  const partial = await workspace(t, "personal", "managed");
  await t.run(ctx => ctx.db.insert("workspaceObjectHomes", {
    workspaceId: partial, home: "object", access: "object", personAccess: "object", since: 1,
  }));
  expect(await t.query(internal.functions.workspaceObjectsMoveRows.toMove, { now: 10 })).toEqual([partial]);
});
