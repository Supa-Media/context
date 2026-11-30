/**
 * The audit line, the activity line and the search retier a note's visibility change writes behind a workspace object
 * (`functions/objectAccessMirror.ts` `access`, with `record.audit`). The same three things `setNoteVisibilityHandler`
 * (`functions/lib/filesFns/visibility.ts`) writes after its row change, so the app's object path and its Convex path
 * leave the same trail.
 */

import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { PLAN, world, rowIdOf, seedState, objectHome, recordFor, auditOf } from "./objectAccessMirror.helpers";

type Pending = { name: string; args: { workspaceId?: Id<"workspaces">; scope?: string; actorName?: string | null; operation?: { kind?: string } & Record<string, unknown> } };

async function pendingJobs(t: Awaited<ReturnType<typeof world>>["t"]): Promise<Pending[]> {
  return (await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect()))
    .filter((job) => job.state.kind === "pending")
    .map((job) => ({ name: job.name, args: job.args[0] as Pending["args"] }));
}

const runFileOperations = (jobs: Pending[]) => jobs.filter((job) => job.name.includes("runFileOperation"));

const audit = {
  actorUserId: "", // filled per test with the owner's id
  to: "team" as const,
  visibility: "team" as const,
  exception: false,
};

describe("objectAccessMirror.access with a visibility audit", () => {
  test("a record with audit writes one visibility.note audit row with the actor and details", async () => {
    const w = await world();
    await seedState(w.t, w.ws, 3);
    await objectHome(w.t, w.ws);
    const answer = await w.t.mutation(internal.functions.objectAccessMirror.access, {
      workspaceId: w.ws,
      objectAt: 40,
      record: {
        ...recordFor(await rowIdOf(w.t, w.ws, PLAN), { base: "team", baseVersion: 3, version: 4 }),
        audit: { ...audit, actorUserId: w.owner, to: "team", visibility: "team", exception: true },
      },
    });
    expect(answer).toEqual({ applied: true });
    const audits = await auditOf(w.t, "visibility.note");
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      workspaceId: w.ws,
      actorUserId: w.owner,
      paths: [PLAN],
      details: { visibility: "team", exception: true },
    });
  });

  test("the audit is written when the object's change is refused in Convex too: the object already decided it", async () => {
    const w = await world();
    await seedState(w.t, w.ws, 3);
    const rowId = await rowIdOf(w.t, w.ws, PLAN);
    await w.t.run((ctx) => ctx.db.delete(rowId as Id<"nodes">));
    const answer = await w.t.mutation(internal.functions.objectAccessMirror.access, {
      workspaceId: w.ws,
      objectAt: 40,
      record: { ...recordFor(rowId, { base: "private", baseVersion: 3, version: 4 }), audit: { ...audit, actorUserId: w.owner, to: "private", visibility: "private", exception: false } },
    });
    expect(answer).toEqual({ applied: false, reason: "no_row" });
    expect(await auditOf(w.t, "visibility.note")).toHaveLength(1);
  });

  test("the activity line and the search retier are scheduled behind the change, with the same fields the action sends", async () => {
    const w = await world();
    await seedState(w.t, w.ws, 3);
    await objectHome(w.t, w.ws);
    await w.t.mutation(internal.functions.objectAccessMirror.access, {
      workspaceId: w.ws,
      objectAt: 40,
      record: {
        ...recordFor(await rowIdOf(w.t, w.ws, PLAN), { base: "private", baseVersion: 3, version: 4 }),
        audit: { ...audit, actorUserId: w.owner, to: "private", visibility: "private", exception: true },
      },
    });
    const jobs = runFileOperations(await pendingJobs(w.t));
    expect(jobs).toHaveLength(2);
    expect(jobs).toContainEqual({
      name: expect.any(String),
      args: {
        workspaceId: w.ws,
        scope: "private",
        operation: { kind: "indexNotes", written: [], gone: [], retiered: [PLAN] },
      },
    });
    expect(jobs).toContainEqual({
      name: expect.any(String),
      args: {
        workspaceId: w.ws,
        scope: "private",
        actorName: null,
        operation: { kind: "visibilityLine", action: "visibility.note", path: PLAN, to: "private", teamVisible: false },
      },
    });
  });

  test("the activity line names the owner's personal context when they have one", async () => {
    const w = await world();
    await w.t.run(async (ctx) => {
      const now = Date.now();
      const personal = await ctx.db.insert("workspaces", {
        slug: "seyi-personal",
        displayName: "personal",
        createdBy: w.owner,
        kind: "personal",
        structureTemplate: "para",
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("workspaceMembers", { workspaceId: personal, userId: w.owner, role: "owner", joinedAt: now });
    });
    await seedState(w.t, w.ws, 3);
    await objectHome(w.t, w.ws);
    await w.t.mutation(internal.functions.objectAccessMirror.access, {
      workspaceId: w.ws,
      objectAt: 40,
      record: {
        ...recordFor(await rowIdOf(w.t, w.ws, PLAN), { base: "team", baseVersion: 3, version: 4 }),
        audit: { ...audit, actorUserId: w.owner, to: "team", visibility: "team", exception: false },
      },
    });
    const line = runFileOperations(await pendingJobs(w.t)).find((job) => job.args.operation?.kind === "visibilityLine");
    expect(line?.args).toMatchObject({ actorName: "@seyi-personal", operation: { teamVisible: true, to: "team" } });
  });

  test("a record without audit writes no audit and schedules nothing", async () => {
    const w = await world();
    await seedState(w.t, w.ws, 3);
    await objectHome(w.t, w.ws);
    await w.t.mutation(internal.functions.objectAccessMirror.access, {
      workspaceId: w.ws,
      objectAt: 40,
      record: recordFor(await rowIdOf(w.t, w.ws, PLAN), { base: "team", baseVersion: 3, version: 4 }),
    });
    expect(await auditOf(w.t, "visibility.note")).toEqual([]);
    expect(runFileOperations(await pendingJobs(w.t))).toEqual([]);
  });
});
