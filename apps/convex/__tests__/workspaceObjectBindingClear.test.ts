/**
 * A change to what a workspace's storage binding is made of clears the sealed copy its object keeps
 * (`lib/rowWatch/watch.ts` `BINDING_TABLES`, `workspaceObjectBinding.ts`;
 * `apps/mcp/src/workspaceStore/bindingRows.js`), through the gateway's real door into a real object on node:sqlite.
 *
 * A kept copy may be served for days, so a clear is owed until the object took it: one that fails is tried again, and the
 * hourly sweep finds one that was lost. Sabotage, each confirmed to fail a case here: drop the binding tables (the data
 * keys among them) from the watch (nothing is owed), drop the scheduled clear (the copy survives), take the mark off
 * before the object answered (a failed clear is never made), drop the owner's zone from the watch (a zone change leaves
 * the copy, and the zone it carries, in place), drop the plan or the search switch from the binding tables (a payment or a
 * switch would reach requests up to a day late).
 */

import { createRequire } from "node:module";
import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { handleWorkspaceStoreDoor } from "../../mcp/src/workspaceStore/door.js";
import { serveWorkspaceStore } from "../../mcp/src/workspaceStore/serve.js";
import { workspaceRows } from "../../mcp/src/workspaceStore/rows.js";
import { bindingRows } from "../../mcp/src/workspaceStore/bindingRows.js";
import { texObjects } from "../../mcp/src/texStore/objects.js";
import { internalMutation } from "../functions/lib/rowWatch/mutations";
import { TEST_GATEWAY_SECRET, createUser, createWorkspace, drainScheduled, seedStorageBinding, setupTest, type TestConvex } from "./fixtures.helpers";
import { openTexStoreTicket } from "./objectTicket.helpers";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const GATEWAY = "https://gateway.example.invalid";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query: string, ...binds: unknown[]) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const all = statement.all(...(binds as never[]));
        return { toArray: () => all };
      }
      statement.run(...(binds as never[]));
      return { toArray: () => [] };
    },
  };
}

type Kept = ReturnType<typeof bindingRows>;

async function world() {
  const t = setupTest();
  const owner = await createUser(t, "binding-clear@example.com");
  const workspaceId = await createWorkspace(t, owner, "binding-clear", { kind: "shared" });
  await seedStorageBinding(t, { workspaceId, boundBy: owner, status: "connected" });
  const sql = durableSql();
  const store = { rows: workspaceRows(sql), objects: texObjects(sql), binding: bindingRows(sql) };
  const env = {
    GATEWAY_SECRET: TEST_GATEWAY_SECRET,
    WORKSPACE_STORE: { idFromName: (name: string) => name, get: () => ({ fetch: (request: Request) => serveWorkspaceStore(store, request) }) },
  };
  const controlPlane = { openTexStoreTicket };
  const ops: string[] = [];
  // Door calls wait on this gate, so the window between a write and its push is pinned open, not raced.
  let open: () => void = () => {};
  let gate: Promise<void> = Promise.resolve();
  let down = false;
  const hold = () => (gate = new Promise((resolve) => (open = resolve)));
  vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
  vi.stubEnv("GATEWAY_SECRET", TEST_GATEWAY_SECRET);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    await gate;
    if (down) throw new Error("the object is not reachable");
    ops.push(JSON.parse(decodeURIComponent(new Headers(init.headers).get("x-tex-call") ?? "{}")).op);
    return await handleWorkspaceStoreDoor(new Request(url, init), env, { controlPlane });
  });
  // The object pins its workspace on the first call, as the gateway's own first call would.
  store.rows.pinWorkspace(workspaceId);
  const kept: Kept = store.binding;
  kept.put({ sealed: "v1.aaaa.bbbb", at: Date.now(), epoch: 0 });
  return { t, owner, workspaceId, kept, ops, hold, release: () => open(), fail: (on: boolean) => void (down = on) };
}

async function setHome(t: TestConvex, workspaceId: Id<"workspaces">, home: "bucket" | "dual" | "object") {
  await t.run(async (ctx) => {
    const held = await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
    if (held === null) await ctx.db.insert("workspaceObjectHomes", { workspaceId, home, since: Date.now() });
    else await ctx.db.patch(held._id, { home });
  });
}

/** A watched write, as every mutation in the deployment makes one (`lib/rowWatch/mutations.ts`). */
async function watched<T>(t: TestConvex, write: (db: MutationCtx["db"]) => Promise<T>): Promise<T> {
  const made = internalMutation({ args: {}, handler: async (ctx) => await write(ctx.db) }) as unknown as { _handler: (ctx: MutationCtx, args: object) => Promise<T> };
  return await t.run(async (ctx) => await made._handler(ctx as MutationCtx, {}));
}

/** When the change this workspace's object has not cleared for was made, or `undefined` when nothing is owed. */
const owed = (t: TestConvex, workspaceId: Id<"workspaces">) =>
  t.run(async (ctx) => (await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique())?.bindingClearDue).then((at) => at ?? undefined);

const bindingRow = (t: TestConvex, workspaceId: Id<"workspaces">) =>
  t.run(async (ctx) => (await ctx.db.query("storageBindings").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique())!);

describe("a binding change clears the object's kept copy", () => {
  test("a bucket credential change: the copy is cleared, and the clear is owed until it is", async () => {
    const { t, workspaceId, kept, ops, hold, release } = await world();
    await setHome(t, workspaceId, "object");
    const row = await bindingRow(t, workspaceId);
    hold();
    await watched(t, (db) => db.patch(row._id, { accessKeyId: "rotated-key-id" }));
    expect(await owed(t, workspaceId)).toEqual(expect.any(Number));
    expect(kept.get().sealed).not.toBeNull();

    release();
    await drainScheduled(t);
    expect(kept.get()).toMatchObject({ sealed: null, epoch: 1 });
    expect(await owed(t, workspaceId)).toBeUndefined();
    expect(ops).toEqual(["ws.binding.clear"]);
  });

  test("managed encryption starting clears it too", async () => {
    const { t, workspaceId, kept } = await world();
    await setHome(t, workspaceId, "object");
    await watched(t, (db) => db.insert("managedEncryptionWorkspaces", { workspaceId, state: "encrypting", filesDone: 0, runId: 1, updatedAt: Date.now() } as never));
    expect(await owed(t, workspaceId)).toEqual(expect.any(Number));
    await drainScheduled(t);
    expect(kept.get().sealed).toBeNull();
  });

  test("a new data key, and a rotation starting, each clear it", async () => {
    const { t, workspaceId, kept } = await world();
    await setHome(t, workspaceId, "object");
    await watched(t, (db) => db.insert("workspaceDataKeys", { workspaceId, generation: "g1", encryptedDataKey: "sealed-fake", createdAt: Date.now() } as never));
    expect(await owed(t, workspaceId)).toEqual(expect.any(Number));
    await drainScheduled(t);
    expect(kept.get()).toMatchObject({ sealed: null, epoch: 1 });
    kept.put({ sealed: "v1.aaaa.bbbb", at: Date.now(), epoch: 1 });
    await watched(t, (db) => db.insert("workspaceKeyRotations", { workspaceId, fromGeneration: "g1", toGeneration: "g2", status: "in_progress", startedAt: Date.now() } as never));
    expect(await owed(t, workspaceId)).toEqual(expect.any(Number));
    await drainScheduled(t);
    expect(kept.get()).toMatchObject({ sealed: null, epoch: 2 });
  });

  test("the plan (its note cap) and the search switch, made, changed and removed, each clear it", async () => {
    const { t, workspaceId, owner, kept } = await world();
    await setHome(t, workspaceId, "object");
    const now = Date.now();
    let epoch = 0;
    const clears = async (write: (db: MutationCtx["db"]) => Promise<unknown>) => {
      kept.put({ sealed: "v1.aaaa.bbbb", at: Date.now(), epoch });
      await watched(t, write);
      expect(await owed(t, workspaceId)).toEqual(expect.any(Number));
      await drainScheduled(t);
      epoch += 1;
      expect(kept.get()).toMatchObject({ sealed: null, epoch });
    };
    let plan!: Id<"workspacePlans">;
    await clears(async (db) => (plan = await db.insert("workspacePlans", { workspaceId, managedStorage: true, fastSearch: false, status: "none", createdAt: now, updatedAt: now } as never)));
    await clears((db) => db.patch(plan, { status: "active", updatedAt: now }));
    await clears((db) => db.delete(plan));
    let meaning!: Id<"meaningIndexes">;
    await clears(async (db) => (meaning = await db.insert("meaningIndexes", { workspaceId, enabled: true, enabledBy: owner, enabledAt: now, status: "ready", createdAt: now, updatedAt: now })));
    await clears((db) => db.patch(meaning, { enabled: false, optedOut: true, status: "off", updatedAt: now }));
    await clears((db) => db.delete(meaning));
  });

  test("a field no store is built from leaves the copy alone", async () => {
    const { t, workspaceId, kept } = await world();
    await setHome(t, workspaceId, "object");
    const row = await bindingRow(t, workspaceId);
    await watched(t, (db) => db.patch(row._id, { scaffoldQueuedAt: Date.now() }));
    await watched(t, (db) => db.patch(row._id, { noteCount: 12, noteCountedAt: Date.now(), noteCountTruncated: false }));
    expect(await owed(t, workspaceId)).toBeUndefined();
    expect(kept.get().sealed).not.toBeNull();
  });

  test("the owner's zone changing clears the copy, which carries that zone, in every workspace they made and no other", async () => {
    const { t, owner, workspaceId, kept } = await world();
    await setHome(t, workspaceId, "object");
    const other = await createUser(t, "binding-clear-other@example.com");
    const theirs = await createWorkspace(t, other, "binding-clear-theirs", { kind: "shared" });
    await setHome(t, theirs, "object");
    // Set, changed and removed: each is a change to what the copy says.
    const zoneId = await watched(t, (db) => db.insert("accountTimeZones", { userId: owner, timeZone: "America/Chicago", updatedAt: Date.now() }));
    expect(await owed(t, workspaceId)).toEqual(expect.any(Number));
    expect(await owed(t, theirs)).toBeUndefined();
    await drainScheduled(t);
    expect(kept.get()).toMatchObject({ sealed: null, epoch: 1 });
    kept.put({ sealed: "v1.aaaa.bbbb", at: Date.now(), epoch: 1 });
    await watched(t, (db) => db.patch(zoneId, { timeZone: "Europe/Paris", updatedAt: Date.now() }));
    expect(await owed(t, workspaceId)).toEqual(expect.any(Number));
    await drainScheduled(t);
    expect(kept.get()).toMatchObject({ sealed: null, epoch: 2 });
    kept.put({ sealed: "v1.aaaa.bbbb", at: Date.now(), epoch: 2 });
    await watched(t, (db) => db.delete(zoneId));
    expect(await owed(t, workspaceId)).toEqual(expect.any(Number));
    await drainScheduled(t);
    expect(kept.get()).toMatchObject({ sealed: null, epoch: 3 });
    expect(await owed(t, theirs)).toBeUndefined();
  });

  test("a workspace switched back off its object has its copy cleared all the same", async () => {
    const { t, workspaceId, kept } = await world();
    await setHome(t, workspaceId, "object");
    await watched(t, async (db) => {
      const home = await db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
      await db.patch(home!._id, { home: "dual" });
    });
    await drainScheduled(t);
    expect(kept.get()).toMatchObject({ sealed: null, epoch: 1 });
  });

  test("a clear the object did not take stays owed, and the hourly sweep makes it", async () => {
    const { t, workspaceId, kept, fail } = await world();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    // The clear the change itself schedules never runs, as when it is lost.
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    await setHome(t, workspaceId, "object");
    const row = await bindingRow(t, workspaceId);
    fail(true);
    await watched(t, (db) => db.patch(row._id, { accessKeyId: "rotated-key-id" }));
    await t.action(internal.functions.workspaceObjectBinding.clear, { workspaceId, attempt: 99 });
    expect(kept.get().sealed).not.toBeNull();
    const at = (await owed(t, workspaceId))!;

    fail(false);
    expect(await t.query(internal.functions.workspaceObjectPush.stale, { before: at })).toEqual([]);
    expect(await t.query(internal.functions.workspaceObjectPush.stale, { before: at + 1 })).toEqual([workspaceId]);
    await t.action(internal.functions.workspaceObjectBinding.clear, { workspaceId });
    expect(kept.get()).toMatchObject({ sealed: null, epoch: 1 });
    expect(await owed(t, workspaceId)).toBeUndefined();
  });

  test("a change made while the object clears for an older one is still owed", async () => {
    const { t, workspaceId } = await world();
    await setHome(t, workspaceId, "object");
    const row = await bindingRow(t, workspaceId);
    await watched(t, (db) => db.patch(row._id, { accessKeyId: "one" }));
    const first = (await owed(t, workspaceId))!;
    await watched(t, (db) => db.patch(row._id, { accessKeyId: "two" }));
    await t.mutation(internal.functions.workspaceObjectPush.ack, { workspaceId, at: first });
    expect(await owed(t, workspaceId)).toBeGreaterThan(first);
  });
});
