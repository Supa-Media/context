/**
 * What tells a person's object that somebody outside its workspace was given a note: probing whether `sharedToMe` can
 * be Shared with me's source of candidates (SUPA-93 step 2, `privacy-from-the-object.md` decision 2).
 */
import { describe, expect, test } from "vitest";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { flushAccessWrites } from "../../functions/lib/accessHandOff/flush";
import { outsiderGrantsFor } from "../../functions/lib/grants/outsider";
import { TREE_COPY_STOP_FLAG } from "../../functions/lib/nodes/treeCopyStop";
import { PLAN, objectHome, recordFor, rowIdOf, seedState, world } from "../objectAccessMirror.helpers";

async function outsider() {
  const w = await world();
  const ids = await w.t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { email: "kola@example.test", emailVerificationTime: 1 } as never);
    const personal = await ctx.db.insert("workspaces", { slug: "kola", displayName: "kola", createdBy: userId, kind: "personal", structureTemplate: "para", createdAt: 1, updatedAt: 1 } as never);
    await ctx.db.insert("workspaceMembers", { workspaceId: personal, userId, role: "owner", joinedAt: 1 });
    await ctx.db.insert("workspaceObjectHomes", { workspaceId: personal, home: "object", since: 0, personAccess: "dual" } as never);
    return { userId, personal: personal as Id<"workspaces"> };
  });
  await seedState(w.t, w.ws, 3);
  await objectHome(w.t, w.ws);
  return { ...w, ...ids };
}
const pushes = (w: Awaited<ReturnType<typeof outsider>>) =>
  w.t.run(async (ctx) => (await ctx.db.query("accessObjectOutbox").collect()).filter((row) => row.workspaceId === w.personal).map((row) => row.tables));
const listed = (w: Awaited<ReturnType<typeof outsider>>) => w.t.run(async (ctx) => (await outsiderGrantsFor(ctx as unknown as QueryCtx, w.userId)).length);
const grant = async (w: Awaited<ReturnType<typeof outsider>>) =>
  await w.t.mutation(internal.functions.objectAccessMirror.access, {
    workspaceId: w.ws,
    objectAt: 100,
    record: recordFor(await rowIdOf(w.t, w.ws, PLAN), { grantees: [{ kind: "user", id: w.userId, role: "view" }], actorUserId: w.owner }) as never,
  });

describe("a grant made in the workspace object", () => {
  test("copy running: Convex lists it, and the person's object is told nothing", async () => {
    const w = await outsider();
    expect(await grant(w)).toMatchObject({ applied: true });
    expect({ convex: await listed(w), pushes: await pushes(w) }).toEqual({ convex: 1, pushes: [] });
  });
  test("copy stopped: neither knows of it", async () => {
    const w = await outsider();
    await w.t.run((ctx) => ctx.db.insert("featureFlags", { flagId: TREE_COPY_STOP_FLAG, mode: "everyone", updatedAt: 1, updatedBy: w.owner }));
    expect(await grant(w)).toEqual({ applied: false, reason: "stopped" });
    expect({ convex: await listed(w), pushes: await pushes(w) }).toEqual({ convex: 0, pushes: [] });
  });
  test("control: the same row written by Convex's own hand-off does tell the person's object", async () => {
    const w = await outsider();
    const doc = { workspaceId: w.ws, granteeKind: "user", granteeUserId: w.userId };
    await w.t.run(async (ctx) => await flushAccessWrites(ctx as never, [{ table: "nodeAccess", id: "x", op: "insert", doc }], { writeBehind: false }));
    expect(await pushes(w)).toEqual([["reach", "sharedToMe"]]);
    const mirrored = await outsider();
    await mirrored.t.run(async (ctx) => await flushAccessWrites(ctx as never, [{ table: "nodeAccess", id: "x", op: "insert", doc: { ...doc, granteeUserId: mirrored.userId } }], { writeBehind: true }));
    expect(await pushes(mirrored)).toEqual([]);
  });
});
