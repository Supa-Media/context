import { expect, test } from "vitest";
import { internal } from "../_generated/api";
import { createUser, createWorkspace, setupTest } from "./fixtures.helpers";

test("routine recovery skips repeated paths at a page boundary and visits each workspace once", async () => {
  const t = setupTest();
  const user = await createUser(t, "routine-sweep@example.invalid");
  const ids = [
    await createWorkspace(t, user, "sweep-a"),
    await createWorkspace(t, user, "sweep-b", { kind: "shared" }),
  ];
  expect(await t.mutation(internal.functions.routines.sweepRoutineWorkspaces, {})).toBe(0);
  await t.run(async ctx => {
    for (const workspaceId of ids) {
      for (let i = 0; i < 18; i++) {
        await ctx.db.insert("routines", {
          workspaceId, path: "routines/daily/" + i + ".md",
          cadence: { unit: "day", every: 1 }, paused: false, send: "text", to: [],
          writerUserId: user, writerSource: "signal", nextRunAt: Date.now() + 60000, updatedAt: Date.now(),
        });
      }
    }
  });
  expect(await t.mutation(internal.functions.routines.sweepRoutineWorkspaces, {})).toBe(2);
  const queued = await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect());
  expect(queued.filter(job => job.name.includes("reconcileRoutines")).map(job => job.args[0].workspaceId).sort()).toEqual(ids.sort());
});
