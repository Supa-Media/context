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
  test("no jobs for empty or fresh queues", async () => {
    const { t, workspaceId, recover } = await setup();
    expect(await recover()).toEqual([]);
    await t.run(async ctx => {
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

  test("one parked before 2027 is sent like any other", async () => {
    const { t, workspaceId, recover } = await setup();
    await t.run(async ctx => { await ctx.db.insert("accessObjectOutbox", { workspaceId, tables: ["sharedToMe"], sharedRetry: "parked", at: 1 }); });
    expect(await recover()).toEqual(["accessObjectPush:drain"]);
  });
});
