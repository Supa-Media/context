/**
 * Convex's access writes hand off to the objects (`lib/accessHandOff/`, `functions/accessObjectPush.ts`; decided by
 * the owner, 2026-11-01: `docs/decisions/identity-and-access/access-in-objects.md`).
 *
 * - `convex`: nothing happens beyond the write.
 * - `dual`: every change leaves an outbox entry naming its object and tables, and the push sends those tables whole.
 * - `object`: a Convex write to a table the object is the authority for is refused, unless written behind it.
 *
 * Sabotage, each confirmed to fail a case here: drop `flushAccessWrites` from the wrapper; treat every scope as the
 * workspace's (a person on `object` keeps taking Convex connection writes); let a volatile patch count (every
 * `touchGrant` is refused once switched); send authority tables to an object on `object` (Convex's older copy
 * overwrites the authority); ack before the object took the round (a failed push loses the change).
 */

import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { getFunctionName } from "convex/server";
import type { ActionCtx, MutationCtx } from "../_generated/server";
import { watchDb } from "../functions/lib/rowWatch/watch";
import { flushAccessWrites, WORKSPACE_SWITCHED } from "../functions/lib/accessHandOff/flush";
import { targetsOf } from "../functions/lib/accessHandOff/record";
import { drainOnce, type PushDoor } from "../functions/accessObjectPush";
import type { AccessDoor } from "../functions/lib/accessObjects/door";
import { asUser, createUser, createWorkspace, errorCode, setupTest, type TestConvex } from "./fixtures.helpers";

type Home = "convex" | "dual" | "object";

async function world() {
  const t = setupTest();
  const owner = await createUser(t, "hand-off-owner@example.com");
  const ownerPersonal = await createWorkspace(t, owner, "hand-off-owner");
  const shared = await createWorkspace(t, owner, "hand-off-shared", { kind: "shared" });
  const guest = await createUser(t, "hand-off-guest@example.com");
  const guestPersonal = await createWorkspace(t, guest, "hand-off-guest");
  return { t, owner, ownerPersonal, shared, guest, guestPersonal };
}

async function setHomes(t: TestConvex, workspaceId: Id<"workspaces">, homes: { access?: Home; personAccess?: Home }) {
  await t.run(async (ctx) => {
    const held = await ctx.db
      .query("workspaceObjectHomes")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique();
    if (held === null) await ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "bucket", since: 0, ...homes });
    else await ctx.db.patch(held._id, homes);
  });
}

/** Run `write` against the wrapped database and flush its access writes, as every mutation in the deployment does. */
async function watched(t: TestConvex, write: (db: MutationCtx["db"]) => Promise<unknown>, writeBehind = false) {
  return await t.run(async (ctx) => {
    const watch = watchDb(ctx.db);
    await write(watch.db);
    await flushAccessWrites({ ...ctx, db: watch.db }, watch.accessWrites, { writeBehind });
  });
}

async function outbox(t: TestConvex) {
  return await t.run(async (ctx) =>
    (await ctx.db.query("accessObjectOutbox").collect()).map((entry) => ({ workspaceId: entry.workspaceId, tables: entry.tables })),
  );
}

async function grant(t: TestConvex, workspaceId: Id<"workspaces">, userId: Id<"users">, clientId = "claude") {
  return await t.run((ctx) =>
    ctx.db.insert("oauthGrants", {
      workspaceId,
      userId,
      clientId,
      scopes: ["context.read"],
      hashedRefreshToken: "a".repeat(64),
      status: "active",
      createdAt: Date.now(),
    }),
  );
}

describe("which object a write lands in", () => {
  test.each([2, 20])("an empty snapshot still checks concurrent arrivals and yields after %i rounds", async (rounds) => {
    const { shared } = await world();
    let checked = 0;
    let released = false;
    const push = internal.functions.accessObjectPush;
    const ctx = {
      runQuery: async () => ({ entries: [], homes: { workspace: "dual", person: "dual" } }),
      runMutation: async (ref: typeof push.claim | typeof push.ack | typeof push.release) => {
        if (getFunctionName(ref) === getFunctionName(push.claim)) return true;
        if (getFunctionName(ref) === getFunctionName(push.ack)) {
          checked++;
          return rounds === 20 || checked < rounds;
        }
        released = true;
        return null;
      },
    } as unknown as ActionCtx;
    expect(await drainOnce(ctx, shared, fakeDoor().open)).toBe(rounds === 20 ? "more" : "done");
    expect(checked).toBe(rounds);
    expect(released).toBe(rounds === 20);
  });

  test("a write during a push survives an empty batch without starting a second job", async () => {
    const { t, shared: workspaceId, guest } = await world();
    await setHomes(t, workspaceId, { access: "dual" });
    const push = internal.functions.accessObjectPush;
    expect(await t.mutation(push.claim, { workspaceId, now: Date.now() })).toBe(true);
    await watched(t, (db) => db.insert("workspaceMembers", { workspaceId, userId: guest, role: "member", joinedAt: 1 }));
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.some((job) => job.name.includes("accessObjectPush") && job.name.includes("drain"))).toBe(false);
    expect(await t.mutation(push.ack, { workspaceId, entryIds: [], now: Date.now() })).toBe(true);
    const entryIds = await t.run(async (ctx) => (await ctx.db.query("accessObjectOutbox").collect()).filter((row) => row.workspaceId === workspaceId).map((row) => row._id));
    expect(entryIds.length).toBeGreaterThan(0);
    expect(await t.mutation(push.ack, { workspaceId, entryIds, now: Date.now() })).toBe(false);
    expect(await t.mutation(push.claim, { workspaceId, now: Date.now() })).toBe(true);
  });

  test("a membership changes its workspace's members and its person's reach; a group chat's grant reaches nobody", () => {
    expect(targetsOf({ id: "x", op: "insert", table: "workspaceMembers", doc: { workspaceId: "w", userId: "u" } }).map((target) => "table" in target && target.table)).toEqual(["members", "reach"]);
    expect(targetsOf({ id: "x", op: "insert", table: "oauthGrants", doc: { userId: "u", clientId: "claude" } })).toEqual([{ kind: "person", userId: "u", table: "connections" }]);
    expect(targetsOf({ id: "x", op: "insert", table: "oauthGrants", doc: { userId: "u", clientId: "claude", texGroup: {} } })).toEqual([]);
    expect(targetsOf({ id: "x", op: "insert", table: "oauthGrants", doc: { userId: "u", clientId: "context_texts" } })).toEqual([]);
    // A grant on a row gives its holders a name the person object keeps on their reach row (`rowNames`).
    expect(targetsOf({ id: "x", op: "insert", table: "nodeAccess", doc: { granteeKind: "members", workspaceId: "w" } })).toEqual([
      { kind: "holders", workspaceId: "w", groupId: null, table: "reach" },
    ]);
    expect(targetsOf({ id: "x", op: "insert", table: "nodeAccess", doc: { granteeKind: "user", granteeUserId: "u", workspaceId: "w" } })).toEqual([
      { kind: "person", userId: "u", table: "sharedToMe" },
      { kind: "person", userId: "u", table: "reach" },
    ]);
    expect(targetsOf({ id: "x", op: "insert", table: "nodeAccess", doc: { granteeKind: "group", granteeGroupId: "g", workspaceId: "w" } })).toEqual([
      { kind: "workspace", workspaceId: "w", table: "grantFacts" },
      { kind: "holders", workspaceId: "w", groupId: "g", table: "reach" },
    ]);
    expect(targetsOf({ id: "x", op: "insert", table: "nodeAccess", doc: { granteeKind: "email", granteeEmail: "a@example.invalid", workspaceId: "w" } })).toEqual([
      { kind: "workspace", workspaceId: "w", table: "grantFacts" },
      { kind: "recipient", recipientKind: "email", recipient: "a@example.invalid", table: "reach" },
    ]);
    const group = (op: "insert" | "before" | "after") => targetsOf({ id: "g", op, table: "workspaceGroups", doc: { workspaceId: "w" } }).map((target) => "table" in target && target.table);
    expect([group("insert"), group("before"), group("after")]).toEqual([["members"], ["members", "grantFacts"], ["members", "grantFacts"]]);
  });
});

describe("on convex", () => {
  test("a new member leaves no entry", async () => {
    const { t, shared, guest } = await world();
    await watched(t, (db) => db.insert("workspaceMembers", { workspaceId: shared, userId: guest, role: "member", joinedAt: 1 }));
    expect(await outbox(t)).toEqual([]);
  });
});

describe("on dual", () => {
  test("a new member is queued for the workspace's members and, on its own switch, the person's reach", async () => {
    const { t, shared, guest, guestPersonal } = await world();
    await setHomes(t, shared, { access: "dual" });
    await watched(t, (db) => db.insert("workspaceMembers", { workspaceId: shared, userId: guest, role: "member", joinedAt: 1 }));
    expect(await outbox(t)).toEqual([{ workspaceId: shared, tables: ["members"] }]);

    await setHomes(t, guestPersonal, { personAccess: "dual" });
    await watched(t, async (db) => {
      const row = await db
        .query("workspaceMembers")
        .withIndex("by_workspace_user", (q) => q.eq("workspaceId", shared).eq("userId", guest))
        .unique();
      await db.patch(row!._id, { role: "editor" });
    });
    expect((await outbox(t)).slice(1).sort((a, b) => String(a.workspaceId).localeCompare(String(b.workspaceId)))).toEqual(
      [
        { workspaceId: shared, tables: ["members"] },
        { workspaceId: guestPersonal, tables: ["reach"] },
      ].sort((a, b) => String(a.workspaceId).localeCompare(String(b.workspaceId))),
    );
  });

  test("a connection is queued for its person's own object, whatever workspace it reaches", async () => {
    const { t, shared, guest, guestPersonal } = await world();
    await setHomes(t, guestPersonal, { personAccess: "dual" });
    await watched(t, (db) =>
      db.insert("oauthGrants", { workspaceId: shared, userId: guest, clientId: "claude", scopes: [], hashedRefreshToken: "b".repeat(64), status: "active", createdAt: 1 }),
    );
    expect(await outbox(t)).toEqual([{ workspaceId: guestPersonal, tables: ["connections"] }]);
  });

  test("a grant touched on use is not a change", async () => {
    const { t, shared, guest, guestPersonal } = await world();
    const grantId = await grant(t, shared, guest);
    await setHomes(t, guestPersonal, { personAccess: "dual" });
    await watched(t, (db) => db.patch(grantId, { lastUsedAt: 5 }));
    expect(await outbox(t)).toEqual([]);
  });
});

describe("on object", () => {
  test("a Convex role change is refused; written behind the object it goes through and is not sent back", async () => {
    const { t, shared, guest } = await world();
    const memberId = await t.run((ctx) => ctx.db.insert("workspaceMembers", { workspaceId: shared, userId: guest, role: "member", joinedAt: 1 }));
    await setHomes(t, shared, { access: "object" });
    const refused = await watched(t, (db) => db.patch(memberId, { role: "editor" })).catch((error) => error);
    expect(errorCode(refused)).toBe(WORKSPACE_SWITCHED);
    expect((await t.run((ctx) => ctx.db.get(memberId)))?.role).toBe("member");

    await watched(t, (db) => db.patch(memberId, { role: "editor" }), true);
    expect(await outbox(t)).toEqual([]);
  });

  test("a person on object refuses a Convex connection, while their workspace's members (on its own switch) still flow", async () => {
    const { t, shared, guest, guestPersonal } = await world();
    await setHomes(t, guestPersonal, { personAccess: "object" });
    const refused = await watched(t, (db) =>
      db.insert("oauthGrants", { workspaceId: shared, userId: guest, clientId: "claude", scopes: [], hashedRefreshToken: "c".repeat(64), status: "active", createdAt: 1 }),
    ).catch((error) => error);
    expect(errorCode(refused)).toBe(WORKSPACE_SWITCHED);

    // Reach is a copy: the shared workspace, still on dual, decides the membership, and the person's copy follows.
    await setHomes(t, shared, { access: "dual" });
    await watched(t, (db) => db.insert("workspaceMembers", { workspaceId: shared, userId: guest, role: "member", joinedAt: 1 }));
    expect((await outbox(t)).map((entry) => entry.tables).sort()).toEqual([["members"], ["reach"]]);
  });

  test("touching a grant and texting grants are never refused", async () => {
    const { t, shared, guest, guestPersonal } = await world();
    const grantId = await grant(t, shared, guest);
    await setHomes(t, guestPersonal, { personAccess: "object" });
    await watched(t, (db) => db.patch(grantId, { lastUsedAt: 5 }));
    await watched(t, (db) =>
      db.insert("oauthGrants", { workspaceId: shared, userId: guest, clientId: "context_texts", scopes: [], hashedRefreshToken: "d".repeat(64), status: "active", createdAt: 1 }),
    );
    expect(await outbox(t)).toEqual([]);
  });
});

/** A door that records every whole-table write, and can be made to fail. */
function fakeDoor() {
  const writes: Array<{ workspaceId: string; table: string; rows: number; epoch: string }> = [];
  let failing = false;
  const open: PushDoor = (workspaceId) =>
    ({
      table: (table) => ({
        async snapshot({ epoch, rows }) {
          if (failing) throw new Error("object down");
          writes.push({ workspaceId: String(workspaceId), table, rows: rows.length, epoch });
          return {};
        },
        async digest() {
          return { count: 0, sha: "" };
        },
      }),
      async setHome() {},
    }) as AccessDoor;
  return { open, writes, fail: (value: boolean) => (failing = value) };
}

describe("through a real mutation", () => {
  test("revoking a connection in the app is queued on dual, and on object queued for the object first", async () => {
    const { t, ownerPersonal, owner } = await world();
    const first = await grant(t, ownerPersonal, owner);
    await setHomes(t, ownerPersonal, { personAccess: "dual" });
    await asUser(t, owner).mutation(api.functions.grants.revokeGrant, { grantId: first });
    expect(await outbox(t)).toEqual([{ workspaceId: ownerPersonal, tables: ["connections"] }]);

    const second = await grant(t, ownerPersonal, owner);
    await setHomes(t, ownerPersonal, { personAccess: "object" });
    expect(await asUser(t, owner).mutation(api.functions.grants.revokeGrant, { grantId: second })).toEqual({ revoked: false, pending: true });
    expect((await t.run((ctx) => ctx.db.get(second)))?.status).toBe("active");
  });
});

describe("the push", () => {
  test("a partial sharing refresh retains only that table until the next complete round", async () => {
    const { t, guestPersonal: workspaceId } = await world();
    await setHomes(t, workspaceId, { personAccess: "object" });
    const id = await t.run((ctx) => ctx.db.insert("accessObjectOutbox", { workspaceId, tables: ["reach", "sharedToMe"], at: 1 }));
    expect(await t.mutation(internal.functions.accessObjectPush.ack, { workspaceId, entryIds: [id], now: 2, retryShared: true })).toBe(false);
    expect(await outbox(t)).toEqual([{ workspaceId, tables: ["sharedToMe"] }]);
    const retry = await t.run((ctx) => ctx.db.query("accessObjectOutbox").unique());
    expect(retry?.sharedRetry).toBe("waiting");
    await t.mutation(internal.functions.accessObjectPush.ack, { workspaceId, entryIds: [retry!._id], now: 3, retryShared: true });
    expect(await t.query(internal.functions.accessObjectPush.stale, { before: 100 })).toEqual([]);
    const door = fakeDoor();
    expect(await t.action(async (ctx) => await drainOnce(ctx, workspaceId, door.open))).toBe("done");
    expect(door.writes.map(({ table }) => table)).toEqual(["sharedToMe"]);
    expect(await outbox(t)).toEqual([]);
  });

  test("sends each named table whole, then empties the outbox; a failed round keeps its entries", async () => {
    const { t, shared, guest } = await world();
    await setHomes(t, shared, { access: "dual" });
    await watched(t, (db) => db.insert("workspaceMembers", { workspaceId: shared, userId: guest, role: "member", joinedAt: 1 }));
    const door = fakeDoor();

    door.fail(true);
    expect(await t.action(async (ctx) => await drainOnce(ctx, shared, door.open))).toBe("failed");
    expect(await outbox(t)).toHaveLength(1);

    door.fail(false);
    expect(await t.action(async (ctx) => await drainOnce(ctx, shared, door.open))).toBe("done");
    expect(door.writes.map(({ table, rows }) => ({ table, rows }))).toEqual([{ table: "members", rows: 2 }]);
    expect(await outbox(t)).toEqual([]);
  });

  test("sends a person's connections to their own object, under the person scope", async () => {
    const { t, guest, guestPersonal } = await world();
    await setHomes(t, guestPersonal, { personAccess: "dual" });
    await watched(t, (db) =>
      db.insert("oauthGrants", { workspaceId: guestPersonal, userId: guest, clientId: "claude", scopes: ["context.read"], hashedRefreshToken: "e".repeat(64), status: "active", createdAt: 1 }),
    );
    const door = fakeDoor();
    expect(await t.action(async (ctx) => await drainOnce(ctx, guestPersonal, door.open))).toBe("done");
    expect(door.writes.map(({ workspaceId, table, rows }) => ({ workspaceId, table, rows }))).toEqual([{ workspaceId: String(guestPersonal), table: "connections", rows: 1 }]);
  });

  test("never sends an authority table to an object that decides it", async () => {
    const { t, shared, guest } = await world();
    await setHomes(t, shared, { access: "dual" });
    await watched(t, (db) => db.insert("workspaceMembers", { workspaceId: shared, userId: guest, role: "member", joinedAt: 1 }));
    await setHomes(t, shared, { access: "object" });
    const door = fakeDoor();
    expect(await t.action(async (ctx) => await drainOnce(ctx, shared, door.open))).toBe("done");
    expect(door.writes).toEqual([]);
    expect(await outbox(t)).toEqual([]);
  });

  test("the drain is scheduled by the write itself", async () => {
    const { t, shared, guest } = await world();
    await setHomes(t, shared, { access: "dual" });
    await watched(t, (db) => db.insert("workspaceMembers", { workspaceId: shared, userId: guest, role: "member", joinedAt: 1 }));
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.some((job) => job.name.includes("accessObjectPush") && job.name.includes("drain"))).toBe(true);
    void internal;
  });
});

describe("sending every person's reach again", () => {
  test("queues reach for each person whose access is not on convex, and nothing on a dry run", async () => {
    {
      const { t, ownerPersonal, guestPersonal } = await world();
      await setHomes(t, ownerPersonal, { personAccess: "object" });
      await setHomes(t, guestPersonal, { personAccess: "convex" });
      const dry = await t.mutation(internal.functions.accessReachResend.resend, { dryRun: true });
      expect(dry).toMatchObject({ people: 2, queued: 1, done: true });
      expect(await outbox(t)).toEqual([]);
      const real = await t.mutation(internal.functions.accessReachResend.resend, { dryRun: false });
      expect(real).toMatchObject({ people: 2, queued: 1 });
      expect(await outbox(t)).toEqual([{ workspaceId: ownerPersonal, tables: ["reach"] }]);
    }
  });

  test("a resend tells the object of a workspace on a Mac that it is there, so the reach rows it writes say so", async () => {
    const { t, shared: workspaceId } = await world();
    await setHomes(t, workspaceId, { access: "object" });
    await t.run((ctx) => ctx.db.patch(workspaceId, { localServerHash: "a".repeat(64) }));
    const jobs = () => t.run(async (ctx) => (await ctx.db.query("accessTakeAways").collect()).map((job) => [job.kind, job.workspaceId]));
    await t.mutation(internal.functions.accessReachResend.resend, { dryRun: true });
    expect(await jobs()).toEqual([]);
    await t.mutation(internal.functions.accessReachResend.resend, { dryRun: false });
    expect(await jobs()).toEqual([["rename", workspaceId]]);
  });

  test("with `members`, queues the people in a group of each workspace, and nothing else", async () => {
    const { t, shared, guest, ownerPersonal } = await world();
    await setHomes(t, shared, { access: "object" });
    await setHomes(t, ownerPersonal, { access: "object", personAccess: "object" });
    await t.run(async (ctx) => {
      const groupId = await ctx.db.insert("workspaceGroups", { workspaceId: shared, name: "crew", createdBy: guest, createdAt: 1 } as never);
      await ctx.db.insert("workspaceGroupMembers", { groupId, workspaceId: shared, userId: guest, addedBy: guest, addedAt: 1 });
    });
    expect(await t.mutation(internal.functions.accessReachResend.resend, { dryRun: true, members: true })).toMatchObject({ people: 1, queued: 1, done: true });
    expect(await t.run((ctx) => ctx.db.query("accessObjectOutbox").collect())).toEqual([]);
    await t.mutation(internal.functions.accessReachResend.resend, { dryRun: false, members: true });
    expect(await t.run((ctx) => ctx.db.query("accessObjectOutbox").collect())).toMatchObject([{ workspaceId: shared, tables: [], adds: { userIds: [String(guest)], inviteIds: [] } }]);
  });
});
