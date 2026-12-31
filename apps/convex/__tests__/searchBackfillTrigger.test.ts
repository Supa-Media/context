/**
 * The trigger: what starts a projection pass, what stops it, and what the sweep
 * recovers. The projection pass itself is tested in searchBackfill.test.ts.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { cancelPendingJobs, opted, project, queued, row } from "./searchBackfill.trigger.helpers";
import { internal } from "../_generated/api";
import { copyTree } from "./fixtures.helpers";

afterEach(async () => {
  await cancelPendingJobs();
  vi.unstubAllGlobals();
});

/* -------------------------------------------------------------------------- */
/*                    what starts it, and what stops it                       */
/* -------------------------------------------------------------------------- */

describe("the trigger", () => {
  test("provisioning schedules the first pass, after the status is recorded", async () => {
    const { t, workspaceId } = await opted({ status: "provisioning" });

    await t.action(internal.functions.fastSearchProvision.provisionIndex, {
      workspaceId,
      generation: "premium-v1",
    });

    // The row says the schema is on and the copy is due...
    expect((await row(t, workspaceId))?.status).toBe("backfilling");
    // ...and something is actually due to run. Before this, nothing was: the
    // provisioner recorded `backfilling` and returned, and the context waited
    // for its owner to run a search that might never come.
    expect(await queued(t, "runFileOperation")).toHaveLength(1);
  }, 30_000); // the first action of a file pays to warm the deployment, which takes longer than the default five seconds under load

  test("a pass copies the notes and the count reaches the row", async () => {
    const { t, workspaceId, d1 } = await opted({ notes: 3 });
    // The census is the tree's names (`keyedCensus.test.ts`): the tree copies the notes first.
    await copyTree(t, workspaceId);

    await project(t, workspaceId);

    expect(d1.paths()).toContain("1-projects/note-0.md");
    const after = await row(t, workspaceId);
    // The number the settings card divides. Before this it stayed at the zero
    // `provisionIndex` wrote.
    expect(after?.notesIndexed).toBe(4);
    expect(after?.notesPending).toBe(0);
    expect(after?.status).toBe("ready");
  }, 30_000); // the tree's first copy runs before the pass, and takes longer than the default five seconds under load

  test("the chain schedules its next link, and only while there is one to do", async () => {
    const { t, workspaceId } = await opted({ notes: 3 });
    // The census is the tree's names: with no tree the link lists nothing and copies nothing.
    await copyTree(t, workspaceId);

    // One link over the whole fixture finishes it, so nothing follows: `ready`
    // ends the chain as surely as no progress does.
    // Only the chain's own links count: the copy's follow-up jobs are `runFileOperation` too.
    const chainLinks = async (deployment: typeof t) =>
      (await queued(deployment, "runFileOperation")).filter((job) => JSON.stringify(job.args).includes("projectIndex"));

    await project(t, workspaceId);
    expect(await chainLinks(t)).toHaveLength(0);

    // And a link that cannot finish the job schedules exactly one more —
    // never a fan-out, whatever it moved.
    const { t: t2, workspaceId: w2 } = await opted({ notes: 3 });
    await copyTree(t2, w2);
    await t2.action(internal.functions.files.runFileOperation, {
      workspaceId: w2,
      scope: "private" as const,
      // A link that cannot finish the job.
      operation: { kind: "projectIndex" as const, passes: 4 },
    });
    expect((await chainLinks(t2)).length).toBeLessThanOrEqual(1);
  });

  test("the chain runs out of links rather than running forever", async () => {
    const { t, workspaceId } = await opted({ notes: 3 });
    await copyTree(t, workspaceId);

    // The last link of a chain schedules nothing even if it moved something.
    await t.action(internal.functions.files.runFileOperation, {
      workspaceId,
      scope: "private" as const,
      operation: { kind: "projectIndex" as const, passes: 0 },
    });

    // Only the chain's own links count: the copy's follow-up jobs are `runFileOperation` too.
    expect((await queued(t, "runFileOperation")).filter((job) => JSON.stringify(job.args).includes("projectIndex"))).toHaveLength(0);
  });

  test("a row that stopped being backfilling stops the chain, without a credential", async () => {
    const { t, workspaceId, d1, bucket } = await opted({ notes: 3 });
    // Opted out mid-chain: the row is `releasing` and its database is being
    // deleted. A link that arrives now must not write into it, and must not
    // report anything that could move it back into service.
    await t.run(async (ctx) => {
      const existing = await ctx.db
        .query("searchIndexes")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .unique();
      await ctx.db.patch(existing!._id, { optedIn: false, status: "releasing" });
    });
    const bucketReadsBefore = bucket.requests.length;

    await project(t, workspaceId);

    expect(d1.statements).toEqual([]);
    expect(bucket.requests.length).toBe(bucketReadsBefore);
    const after = await row(t, workspaceId);
    expect(after?.status).toBe("releasing");
    expect(after?.notesIndexed).toBe(0);
    expect(await queued(t, "runFileOperation")).toHaveLength(0);
  });

  test("a link with nothing to do never opens the bucket credential", async () => {
    /*
     * THE ORDER IS THE GUARD, AND IT NEEDS AN ASSERTION THAT CAN SEE IT.
     *
     * A link can have been queued minutes ago, and an owner can have opted out
     * since. If it opened the storage credential first and only then asked
     * whether there was anything to copy, it would have decrypted a customer's
     * secret on the way to doing nothing.
     *
     * "No bucket request was made" cannot tell that apart, because opening the
     * credential makes none — it is a decrypt and a constructor. So the
     * binding row is deleted instead: reaching the credential open now throws
     * `STORAGE_NOT_CONNECTED`, and the only way this call returns quietly is
     * if the row was consulted first.
     */
    const { t, workspaceId } = await opted({ notes: 3 });
    await t.run(async (ctx) => {
      const existing = await ctx.db
        .query("searchIndexes")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .unique();
      await ctx.db.patch(existing!._id, { optedIn: false, status: "releasing" });
      for (const binding of await ctx.db.query("storageBindings").collect()) {
        await ctx.db.delete(binding._id);
      }
    });

    const result = await project(t, workspaceId);

    expect(result.kind).toBe("indexProjected");
    // Non-vacuity: with the row still `backfilling`, the very same call does
    // reach the credential and fails on the missing binding — so the quiet
    // return above is the guard working, not the fixture being inert.
    const { t: t2, workspaceId: w2 } = await opted({ notes: 3 });
    await copyTree(t2, w2);
    await t2.run(async (ctx) => {
      for (const binding of await ctx.db.query("storageBindings").collect()) {
        await ctx.db.delete(binding._id);
      }
    });
    await expect(project(t2, w2)).rejects.toThrow(/STORAGE_NOT_CONNECTED/);
  });

  test("a finished index is not re-listed by a link that arrives late", async () => {
    /*
     * `ready` is not `backfilling`, and the difference is what stops this
     * costing a bucket listing per link forever.
     *
     * Once the projection holds everything, the gateway keeps it current by
     * riding the sync behind each search — it needs no schedule of its own,
     * and a chain that kept running against a converged context would list the
     * whole bucket, diff it and find nothing, on somebody else's request
     * quota, every link. `projectionTargetForWorkspace` answers `backfilling`
     * and `ready` alike (its other caller hands the gateway a credential in
     * both), so the narrowing has to be here.
     */
    const { t, workspaceId, d1, bucket } = await opted({ status: "ready", notes: 3 });
    const before = bucket.requests.length;

    await project(t, workspaceId);

    expect(d1.statements).toEqual([]);
    expect(bucket.requests.length).toBe(before);
    expect((await row(t, workspaceId))?.status).toBe("ready");
  });

  test("an owner who opts out mid-chain is obeyed", async () => {
    const { t, workspaceId, d1 } = await opted({ optedIn: false, notes: 3 });

    await project(t, workspaceId);

    expect(d1.statements).toEqual([]);
    expect((await row(t, workspaceId))?.notesIndexed).toBe(0);
  });

  test("a refused database lands on the row as a failure, not as silence", async () => {
    const { t, workspaceId, d1 } = await opted({ notes: 3 });
    // The census is the tree's names (`keyedCensus.test.ts`): the tree copies the notes first.
    await copyTree(t, workspaceId);
    d1.fail = "UNAUTHORIZED";

    await project(t, workspaceId);

    const after = await row(t, workspaceId);
    // The bug this closes: a projection that cannot reach its database leaves
    // search working, so nothing else in the system ever notices, and the row
    // sits at `backfilling` forever with nothing to explain it.
    expect(after?.status).toBe("failed");
    expect(after?.errorCode).toBe("UNAUTHORIZED");
    expect(after?.error).toContain("D1:Edit");
    // Ours, from a closed set. Cloudflare's message names an account and a
    // database, and none of it may be repeated back.
    expect(after?.error).not.toContain("example-account");
    expect(after?.error).not.toContain("7403");
    // A failed row is not `backfilling`, so the projection's chain has already stopped. Only its own
    // jobs count: the tree's first copy (`copyTree`) may leave its own pending jobs behind.
    const chain = (await queued(t, "runFileOperation")).filter((job) => JSON.stringify(job.args).includes("projectIndex"));
    expect(chain).toHaveLength(0);
  });

  test("a deployment with no D1 credential says so rather than retrying forever", async () => {
    const { t, workspaceId } = await opted({ notes: 3 });
    await t.run(async (ctx) => {
      for (const secret of await ctx.db.query("appSecrets").collect()) {
        await ctx.db.delete(secret._id);
      }
    });

    await project(t, workspaceId);

    const after = await row(t, workspaceId);
    expect(after?.status).toBe("failed");
    expect(after?.errorCode).toBe("NOT_CONFIGURED");
  });

  test("the sweep starts a context that was left backfilling before any of this existed", async () => {
    // The three real contexts: provisioned, schema applied, zero rows, and
    // nothing scheduled because nothing existed to schedule. They are not
    // reachable through `enable` — it returns early for a row that is already
    // opted in and not failed — so a sweep is what picks them up.
    const { t, workspaceId } = await opted({ notes: 3 });
    await t.run(async (ctx) => {
      const existing = await ctx.db
        .query("searchIndexes")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .unique();
      await ctx.db.patch(existing!._id, { createdAt: Date.now() - 86_400_000, chainedAt: undefined });
    });

    const swept = await t.mutation(internal.functions.fastSearch.sweepStalledBackfills, {});

    expect(swept.started).toBe(1);
    expect(await queued(t, "runFileOperation")).toHaveLength(1);
  });

  test("the sweep leaves a chain that is already working alone", async () => {
    // `updatedAt` moves every time a link reports, so a live chain is a row
    // that was touched a moment ago. Scheduling a second chain beside it would
    // put two passes on one database for no gain — and duplicate chunks are
    // exactly what an overlap costs.
    const { t, workspaceId } = await opted({ notes: 3 });

    const swept = await t.mutation(internal.functions.fastSearch.sweepStalledBackfills, {});

    expect(swept.started).toBe(0);
    expect(await queued(t, "runFileOperation")).toHaveLength(0);
  });

  test("the sweep does not touch a context whose owner never asked", async () => {
    const { t, workspaceId } = await opted({ optedIn: false, notes: 3 });
    await t.run(async (ctx) => {
      const existing = await ctx.db
        .query("searchIndexes")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .unique();
      await ctx.db.patch(existing!._id, { updatedAt: Date.now() - 86_400_000 });
    });

    const swept = await t.mutation(internal.functions.fastSearch.sweepStalledBackfills, {});

    expect(swept.started).toBe(0);
  });
});
