/**
 * Convex's tree copy stopped behind `files.tree-copy-stopped` (`functions/lib/nodes/treeCopyStop.ts`): the mirror ops
 * (`objectRowsMirror` `wrote`/`adopt`/`tree`, `objectAccessMirror` `access`/`pending`/`dropGrantee`/`narrowBases`)
 * leave the rows alone for a workspace whose every member has the flag, and still write the audit lines.
 *
 * Sabotage, confirmed to fail: dropping the guard in `tree` fails "rows stay put"; returning `true` from
 * `treeCopyStopped` for any member fails "one member without the flag keeps the copy"; skipping `auditTreeChange` on a
 * stopped change fails "the audit line is still written".
 */

import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { PLAN, world, rowIdOf, rowOf, seedState, recordFor, auditOf, type T } from "./objectAccessMirror.helpers";
import { copyStale, TREE_COPY_STOP_FLAG, treeCopyStopped } from "../functions/lib/nodes/treeCopyStop";

const TO = "1-projects/renamed.md";

async function setFlag(t: T, by: Id<"users">, mode: "off" | "people" | "everyone", people: Id<"users">[] = []) {
  await t.run(async (ctx) => {
    await ctx.db.insert("featureFlags", { flagId: TREE_COPY_STOP_FLAG, mode, updatedAt: 1, updatedBy: by });
    for (const userId of people) await ctx.db.insert("featureFlagPeople", { flagId: TREE_COPY_STOP_FLAG, userId, addedAt: 1, addedBy: by });
  });
}

async function addMember(t: T, ws: Id<"workspaces">, email: string): Promise<Id<"users">> {
  return await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { email, emailVerificationTime: 1 } as never);
    await ctx.db.insert("workspaceMembers", { workspaceId: ws, userId, role: "member", joinedAt: 1 });
    return userId;
  });
}

const stopped = (t: T, ws: Id<"workspaces">) => t.run((ctx) => treeCopyStopped(ctx as never, ws));

async function moveWithAudit(t: T, ws: Id<"workspaces">, owner: Id<"users">) {
  const id = await rowIdOf(t, ws, PLAN);
  return await t.mutation(internal.functions.objectRowsMirror.tree, {
    workspaceId: ws,
    objectAt: 100,
    record: {
      moves: [{ id, kind: "file", from: PLAN, to: TO, at: 100 }],
      folders: [],
      removed: [],
      trash: false,
      audit: { actorUserId: owner, action: "move", files: 1 },
    },
  });
}

describe("who the copy stops for", () => {
  test("off with no row: the copy runs", async () => {
    const w = await world();
    expect(await stopped(w.t, w.ws)).toBe(false);
  });

  test("on for every member: stopped", async () => {
    const w = await world();
    await setFlag(w.t, w.owner, "people", [w.owner]);
    expect(await stopped(w.t, w.ws)).toBe(true);
  });

  test("one member without the flag keeps the copy", async () => {
    const w = await world();
    await addMember(w.t, w.ws, "ada@example.test");
    await setFlag(w.t, w.owner, "people", [w.owner]);
    expect(await stopped(w.t, w.ws)).toBe(false);
  });

  test("everyone mode stops it, but never for a workspace with no members", async () => {
    const w = await world();
    await setFlag(w.t, w.owner, "everyone");
    expect(await stopped(w.t, w.ws)).toBe(true);
    expect(await stopped(w.t, w.other)).toBe(false);
  });
});

describe("a stopped copy", () => {
  test("rows stay put, and the tree audit line is still written", async () => {
    const w = await world();
    await setFlag(w.t, w.owner, "people", [w.owner]);
    const answer = await moveWithAudit(w.t, w.ws, w.owner);
    expect(answer).toEqual({ applied: false, reason: "stopped" });
    expect(await rowOf(w.t, w.ws, PLAN)).not.toBeNull();
    expect(await rowOf(w.t, w.ws, TO)).toBeNull();
    expect(await auditOf(w.t, "file.move")).toHaveLength(1);
  });

  test("the same move with the flag off is copied (the guard is the only difference)", async () => {
    const w = await world();
    const answer = await moveWithAudit(w.t, w.ws, w.owner);
    expect(answer).toEqual({ applied: true });
    expect(await rowOf(w.t, w.ws, TO)).not.toBeNull();
  });

  test("an access change leaves the row's access alone and still writes the visibility audit", async () => {
    const w = await world();
    await seedState(w.t, w.ws, 3);
    await setFlag(w.t, w.owner, "people", [w.owner]);
    const before = (await rowOf(w.t, w.ws, PLAN))?.access;
    const answer = await w.t.mutation(internal.functions.objectAccessMirror.access, {
      workspaceId: w.ws,
      objectAt: 40,
      record: {
        ...recordFor(await rowIdOf(w.t, w.ws, PLAN), { base: "team", baseVersion: 3, version: 4 }),
        audit: { actorUserId: w.owner, to: "team", visibility: "team", exception: false },
      },
    });
    expect(answer).toEqual({ applied: false, reason: "stopped" });
    expect((await rowOf(w.t, w.ws, PLAN))?.access).toEqual(before);
    expect(await auditOf(w.t, "visibility.note")).toHaveLength(1);
  });

  test("a grantee take-away writes its audit line and no rows", async () => {
    const w = await world();
    const ada = await addMember(w.t, w.ws, "ada@example.test");
    await setFlag(w.t, w.owner, "people", [w.owner, ada]);
    const answer = await w.t.mutation(internal.functions.objectAccessMirror.dropGrantee, {
      workspaceId: w.ws,
      objectAt: 50,
      record: { kind: "user", id: ada, actorUserId: w.owner, baseVersion: 0, version: 1, dropped: 2 },
    });
    expect(answer).toEqual({ applied: false, reason: "stopped" });
    const audits = await auditOf(w.t, "access.list");
    expect(audits).toHaveLength(1);
    expect(audits[0]?.details).toMatchObject({ removedCount: 2, copyStopped: true });
  });
});

describe("durable recovery guard", () => {
  const copies = internal.functions.workspaceObjectsRows;
  const stale = (t: T, workspaceId: Id<"workspaces">) => t.run(ctx => copyStale(ctx, workspaceId));
  test("a new member resumes writes but cannot certify a stale tree, even after a successful delta", async () => {
    const { t, ws, owner } = await world();
    await t.mutation(copies.recordHome, { workspaceId: ws, home: "object", now: 1 });
    await setFlag(t, owner, "people", [owner]);
    expect(await moveWithAudit(t, ws, owner)).toMatchObject({ reason: "stopped" });
    const first = await t.query(copies.recordFor, { workspaceId: ws });
    expect(first?.treeCopyStoppedAt).toBeGreaterThan(0);
    await moveWithAudit(t, ws, owner);
    expect((await t.query(copies.recordFor, { workspaceId: ws }))?.treeCopyStoppedAt).toBe(first?.treeCopyStoppedAt);
    await addMember(t, ws, "other@example.test");
    expect(await stopped(t, ws)).toBe(false);
    expect(await moveWithAudit(t, ws, owner)).toEqual({ applied: true });
    expect(await stale(t, ws)).toBe(true);
    await expect(t.mutation(copies.recordHome, { workspaceId: ws, home: "dual", now: 2 })).rejects.toThrow("TREE_RECOVERY_REQUIRED");
  });

  test("a historical stop is idempotent, scoped to the object's workspace and independent of the flag", async () => {
    const { t, ws, other } = await world();
    await t.mutation(copies.recordHome, { workspaceId: ws, home: "object", now: 1 });
    await expect(t.mutation(copies.recordHome, { workspaceId: other, home: "object", now: 1, markPriorStop: true })).rejects.toThrow("NOT_OBJECT_HOME");
    expect(await stale(t, ws)).toBe(false);
    for (let i = 0; i < 2; i++) await t.mutation(copies.recordHome, { workspaceId: ws, home: "object", now: 1, markPriorStop: true });
    expect(await stale(t, ws)).toBe(true);
    expect(await stale(t, other)).toBe(false);
  });

  test("a missing workspace or an ambiguous record cannot authorize fallback", async () => {
    const { t, ws, other } = await world();
    await t.run(async (ctx) => {
      await ctx.db.delete(other);
      for (let i = 0; i < 2; i++) await ctx.db.insert("workspaceObjectHomes", { workspaceId: ws, home: "object", since: 1 });
    });
    expect(await stale(t, other)).toBe(true);
    expect(await stale(t, ws)).toBe(true);
  });
});
