import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import { world } from "./workspaceObjectWorld.helpers";

async function setup() {
  const { t, workspaceId } = await world();
  const recover = async () => {
    await t.mutation(internal.functions.workspaceObjectPush.sweep, {});
    const jobs = await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect());
    return jobs.map(job => job.name.split("/").at(-1)?.replace(".js:", ":")).sort();
  };
  return { t, workspaceId, recover };
}

describe("one minute check for missing Cloudflare pushes", () => {
  test("no jobs for empty, fresh, or parked queues", async () => {
    const { t, workspaceId, recover } = await setup();
    expect(await recover()).toEqual([]);
    await t.run(async ctx => {
      await ctx.db.insert("accessObjectOutbox", { workspaceId, tables: ["sharedToMe"], sharedRetry: "parked", at: 1 });
      await ctx.db.insert("accessObjectOutbox", { workspaceId, tables: ["reach"], at: Date.now() - 40_000 });
      await ctx.db.insert("workspaceObjectOutbox", { workspaceId, nodeIds: [], access: true, at: Date.now() });
    });
    expect(await recover()).toEqual([]);
  });

  test("lost changes and committed marks wake each queue once, unfinished marks expire independently", async () => {
    const { t, workspaceId, recover } = await setup();
    await t.run(async ctx => {
      for (const at of [1, 2]) await ctx.db.insert("accessObjectOutbox", { workspaceId, tables: ["reach"], at });
      await ctx.db.insert("workspaceObjectOutbox", { workspaceId, nodeIds: [], access: true, at: 1 });
      await ctx.db.insert("workspaceObjectMarks", { workspaceId, openedAt: 1, token: "expired" });
      await ctx.db.insert("workspaceObjectMarks", { workspaceId, openedAt: 1, doneAt: 2, token: "committed" });
      await ctx.db.insert("workspaceObjectMarks", { workspaceId, openedAt: Date.now(), token: "live" });
      await ctx.db.insert("workspaceObjectUnmarked", { workspaceId, source: "test", at: 1, rows: 1, access: true });
    });
    expect(await recover()).toEqual(["accessObjectPush:drain", "workspaceObjectMarks:pruneUnmarked", "workspaceObjectPush:drain"]);
    const marks = await t.run(ctx => ctx.db.query("workspaceObjectMarks").collect());
    expect(marks.map(mark => mark.token).sort()).toEqual(["committed", "live"]);
  });

  test("a lost close alone schedules its workspace drain", async () => {
    const { t, workspaceId, recover } = await setup();
    await t.run(ctx => ctx.db.insert("workspaceObjectMarks", { workspaceId, openedAt: 1, doneAt: 2, token: "committed" }));
    expect(await recover()).toEqual(["workspaceObjectPush:drain"]);
  });

  test("a handful of parked sharing records do not launch a second scan or hide overdue changes", async () => {
    const { t, workspaceId, recover } = await setup();
    await t.run(async ctx => {
      for (let i = 0; i < 10; i++) {
        await ctx.db.insert("accessObjectOutbox", { workspaceId, tables: ["sharedToMe"], sharedRetry: "parked", at: 1 });
      }
    });
    expect(await recover()).toEqual([]);
    await t.run(async ctx => {
      await ctx.db.insert("accessObjectOutbox", { workspaceId, tables: ["reach"], at: 1 });
      await ctx.db.insert("workspaceObjectMarks", { workspaceId, openedAt: 1, doneAt: 2, token: "close" });
    });
    expect(await recover()).toEqual(["accessObjectPush:drain", "workspaceObjectPush:drain"]);
  });

  test("a full page of parked retries still hands off to find later changes", async () => {
    const { t, workspaceId, recover } = await setup();
    await t.run(async ctx => {
      for (let i = 0; i < 32; i++) {
        await ctx.db.insert("accessObjectOutbox", { workspaceId, tables: ["sharedToMe"], sharedRetry: "parked", at: 1 });
      }
      await ctx.db.insert("accessObjectOutbox", { workspaceId, tables: ["reach"], at: 1 });
    });
    expect(await recover()).toEqual(["accessObjectPush:sweep"]);
    expect(await t.query(internal.functions.accessObjectPush.stale, { before: Date.now() })).toEqual([workspaceId]);
  });

  test("large queues still reach the independent sweeps, even after parked entries", async () => {
    const { t, workspaceId, recover } = await setup();
    await t.run(async ctx => {
      for (let i = 0; i < 9; i++) {
        await ctx.db.insert("accessObjectOutbox", { workspaceId, tables: ["sharedToMe"], sharedRetry: i < 4 ? "parked" : "waiting", at: 1 });
        await ctx.db.insert("workspaceObjectOutbox", { workspaceId, nodeIds: [], access: true, at: 1 });
      }
    });
    expect(await recover()).toEqual(["accessObjectPush:sweep", "accessObjectPush:sweep"]);
    const jobs = await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.map(job => job.args)).toEqual([[{}], [{ rows: true }]]);
  });
});
