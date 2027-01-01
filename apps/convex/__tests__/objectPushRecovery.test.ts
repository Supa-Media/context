import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import { world } from "./workspaceObjectWorld.helpers";

async function setup() {
  const { t, workspaceId } = await world();
  const recover = async () => {
    await t.action(internal.functions.accessObjectPush.sweep, {});
    const jobs = await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect());
    return jobs.map(job => job.name.split("/").at(-1)?.replace(".js:", ":")).sort();
  };
  return { t, workspaceId, recover };
}

describe("one minute check for missing access pushes", () => {
  test("no jobs for empty, fresh, or parked queues", async () => {
    const { t, workspaceId, recover } = await setup();
    expect(await recover()).toEqual([]);
    await t.run(async ctx => {
      await ctx.db.insert("accessObjectOutbox", { workspaceId, tables: ["sharedToMe"], sharedRetry: "parked", at: 1 });
      await ctx.db.insert("accessObjectOutbox", { workspaceId, tables: ["reach"], at: Date.now() - 40_000 });
    });
    expect(await recover()).toEqual([]);
  });

  test("lost changes wake their workspace once", async () => {
    const { t, workspaceId, recover } = await setup();
    await t.run(async ctx => {
      for (const at of [1, 2]) await ctx.db.insert("accessObjectOutbox", { workspaceId, tables: ["reach"], at });
    });
    expect(await recover()).toEqual(["accessObjectPush:drain"]);
  });

  test("a handful of parked sharing records wake nothing", async () => {
    const { t, workspaceId, recover } = await setup();
    await t.run(async ctx => {
      for (let i = 0; i < 10; i++) {
        await ctx.db.insert("accessObjectOutbox", { workspaceId, tables: ["sharedToMe"], sharedRetry: "parked", at: 1 });
      }
    });
    expect(await recover()).toEqual([]);
    await t.run(async ctx => {
      await ctx.db.insert("accessObjectOutbox", { workspaceId, tables: ["reach"], at: 1 });
    });
    expect(await recover()).toEqual(["accessObjectPush:drain"]);
  });

  test("many parked retries never hide a change that waits", async () => {
    const { t, workspaceId, recover } = await setup();
    await t.run(async ctx => {
      for (let i = 0; i < 40; i++) {
        await ctx.db.insert("accessObjectOutbox", { workspaceId, tables: ["sharedToMe"], sharedRetry: "parked", at: 1 });
      }
      await ctx.db.insert("accessObjectOutbox", { workspaceId, tables: ["reach"], at: 1 });
    });
    expect(await recover()).toEqual(["accessObjectPush:drain"]);
  });
});
