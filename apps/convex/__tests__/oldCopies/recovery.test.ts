import { expect, test } from "vitest";
import { internal } from "../../_generated/api";
import { clearScheduled, putOnObject, stopTreeCopy } from "../treeCopyStop.helpers";
import { copiesFixture } from "./oldCopies.helpers";

test("hourly Archive recovery finds unfinished copies even without a date folder, manual Archive passes do not", async () => {
  const f = await copiesFixture();
  const pending = () => f.t.run(async ctx =>
    (await ctx.db.system.query("_scheduled_functions").collect()).filter(
      job => job.name.includes("hideWorkspace") && job.state.kind === "pending",
    ),
  );
  const hourly = () => f.t.mutation(internal.functions.archiveTidy.catchUp, { includeOldCopies: true });
  await f.t.mutation(internal.functions.archiveTidy.catchUp, {});
  expect(await pending()).toHaveLength(0);
  await hourly();
  expect(await pending()).toMatchObject([{ args: [{ workspaceId: f.ws }] }]);
  await clearScheduled(f.t);
  await f.t.mutation(internal.functions.oldCopies.beginPass, { workspaceId: f.ws, now: Date.now() });
  await hourly();
  expect(await pending()).toHaveLength(0);
  await f.t.run(async ctx => {
    const record = await ctx.db.query("oldCopyHides").first();
    await ctx.db.patch(record!._id, { passAt: Date.now() - 16 * 60_000 });
  });
  await hourly();
  expect(await pending()).toHaveLength(1);
  await clearScheduled(f.t);
  await putOnObject(f.t, f.ws);
  await stopTreeCopy(f.t);
  await hourly();
  expect(await pending()).toHaveLength(0);
});

test("continued hourly scans retain the recovery flag without starting shared workspace migrations", async () => {
  const f = await copiesFixture();
  const last = await f.t.run(async ctx => {
    const original = (await ctx.db.get(f.ws))!;
    await ctx.db.patch(f.ws, { kind: "shared" });
    let workspaceId = f.ws;
    for (let i = 1; i <= 20; i++) {
      workspaceId = await ctx.db.insert("workspaces", {
        kind: i === 20 ? "personal" : "shared", slug: "recovery-" + i, displayName: "Archive test",
        structureTemplate: "para", createdAt: original.createdAt, updatedAt: original.updatedAt, createdBy: original.createdBy,
      });
      await ctx.db.insert("noteIdCopies", { workspaceId, status: "done", runId: 1, files: 0, copied: 0,
        failed: 0, failures: [], updatedAt: 1, keyedAt: 1 });
    }
    return workspaceId;
  });
  const jobs = () => f.t.run(async ctx => (await ctx.db.system.query("_scheduled_functions").collect())
    .filter(job => job.state.kind === "pending"));
  await f.t.mutation(internal.functions.archiveTidy.catchUp, { includeOldCopies: true });
  expect((await jobs()).filter(job => job.name.includes("hideWorkspace"))).toHaveLength(0);
  const next = (await jobs()).find(job => job.name.includes("archiveTidy:catchUp"));
  expect(next?.args).toMatchObject([{ includeOldCopies: true, cursor: expect.any(String) }]);
  await f.t.mutation(internal.functions.archiveTidy.catchUp, next!.args[0]);
  expect((await jobs()).filter(job => job.name.includes("hideWorkspace"))).toMatchObject([{ args: [{ workspaceId: last }] }]);
});
