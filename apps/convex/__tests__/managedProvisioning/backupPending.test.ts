/**
 * A managed bucket that never landed is tried again, and counted (setup under 3 s, 2026-12-01).
 *
 * Retried: a refused or failed first bucket, and an attempt stalled 15 minutes, every 10 minutes in a workspace's
 * first hour, then hourly, never after a week. Not retried: a reason another attempt cannot fix, or a workspace that
 * already has storage (a move has its own retries, and a long copy must not be restarted under it).
 *
 * Sabotage (checked): drop the storage check in `pending` and "a workspace with storage" fails; drop the stamp in
 * `retryPendingBackups` and "a second pass" fails.
 */
import { describe, expect, test } from "vitest";
import { internal } from "../../_generated/api";
import { seedStorageBinding, setupTest } from "../fixtures.helpers";
import { RETRYABLE, retryDue } from "../../functions/backupPending";
import { paidContext } from "./fixtures.helpers";

const MIN = 60_000;
const NOW = 1_800_000_000_000;

describe("when a bucket is due another attempt", () => {
  const failed = (minutesAgo: number, code = "CLOUDFLARE_REFUSED") => ({
    managedProvisioning: "failed" as const,
    managedProvisioningError: code,
    managedProvisioningAt: NOW - minutesAgo * MIN,
  });
  test("every 10 minutes in the first hour, then hourly, never after a week", () => {
    expect(retryDue(failed(9), NOW - 20 * MIN, NOW)).toBe(false);
    expect(retryDue(failed(10), NOW - 20 * MIN, NOW)).toBe(true);
    expect(retryDue(failed(30), NOW - 3 * 60 * MIN, NOW)).toBe(false);
    expect(retryDue(failed(60), NOW - 3 * 60 * MIN, NOW)).toBe(true);
    expect(retryDue(failed(60), NOW - 8 * 24 * 60 * MIN, NOW)).toBe(false);
  });
  test("only for a reason another attempt can fix, or a stalled attempt", () => {
    expect([...RETRYABLE].sort()).toEqual(["CLOUDFLARE_REFUSED", "PROVISION_FAILED"]);
    expect(retryDue(failed(30, "NOT_ENTITLED"), NOW - 40 * MIN, NOW)).toBe(false);
    const running = (minutesAgo: number) => ({ managedProvisioning: "running" as const, managedProvisioningAt: NOW - minutesAgo * MIN });
    expect(retryDue(running(14), NOW - 20 * MIN, NOW)).toBe(false);
    expect(retryDue(running(15), NOW - 20 * MIN, NOW)).toBe(true);
    expect(retryDue({ managedProvisioning: "ready", managedProvisioningAt: NOW - 60 * MIN }, NOW - 90 * MIN, NOW)).toBe(false);
  });
});

async function failedPlan(t: ReturnType<typeof setupTest>, slug: string, code: string) {
  const { workspaceId, owner } = await paidContext(t, slug);
  await t.run(async (ctx) => {
    const plan = await ctx.db.query("workspacePlans").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
    await ctx.db.patch(plan!._id, {
      managedProvisioning: "failed",
      managedProvisioningError: code,
      managedProvisioningAt: Date.now() - 11 * MIN,
    });
  });
  return { workspaceId, owner };
}

const retries = (t: ReturnType<typeof setupTest>) =>
  t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.name.includes("provisionManagedStorage")),
  );

describe("the backup retry", () => {
  test("queues a refused first bucket once, and a second pass waits", async () => {
    const t = setupTest();
    const { workspaceId } = await failedPlan(t, "retry-refused", "CLOUDFLARE_REFUSED");
    expect(await t.mutation(internal.functions.backupPending.retryPendingBackups, {})).toEqual({ queued: 1, pending: 1 });
    const queued = await retries(t);
    expect(queued.map((job) => job.args[0])).toEqual([{ workspaceId }]);
    expect((await t.mutation(internal.functions.backupPending.retryPendingBackups, {})).queued).toBe(0);
    expect(await retries(t)).toHaveLength(1);
  });

  test("leaves a reason it cannot fix alone, and counts it", async () => {
    const t = setupTest();
    await failedPlan(t, "retry-unentitled", "NOT_ENTITLED");
    expect((await t.mutation(internal.functions.backupPending.retryPendingBackups, {})).queued).toBe(0);
    const counts = await t.query(internal.functions.backupPending.pendingBackups, {});
    expect(counts.total).toBe(1);
    expect(counts.byReason).toEqual({ NOT_ENTITLED: 1 });
    expect(counts.oldestMinutes).toBeGreaterThanOrEqual(10);
  });

  test("a refused bucket is reached behind hundreds of failures it cannot fix (Pass 19 F-14)", async () => {
    // The pass read the first 500 failed rows, oldest first, and only then kept the retryable ones: 500 older
    // NOT_ENTITLED rows left a refused bucket unread for good.
    const t = setupTest();
    const { workspaceId } = await failedPlan(t, "retry-behind", "CLOUDFLARE_REFUSED");
    await t.run(async (ctx) => {
      const plan = await ctx.db.query("workspacePlans").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
      const { _id, _creationTime, ...fields } = plan!;
      for (let n = 0; n < 500; n++) {
        await ctx.db.insert("workspacePlans", { ...fields, managedProvisioningError: "NOT_ENTITLED", managedProvisioningAt: Date.now() - 2 * 60 * MIN + n });
      }
    });
    expect((await t.mutation(internal.functions.backupPending.retryPendingBackups, {})).queued).toBe(1);
    expect((await retries(t)).map((job) => job.args[0])).toEqual([{ workspaceId }]);
  });

  test("never restarts a workspace with storage", async () => {
    const t = setupTest();
    const { workspaceId, owner } = await failedPlan(t, "retry-bound", "PROVISION_FAILED");
    await seedStorageBinding(t, { workspaceId, boundBy: owner });
    expect((await t.mutation(internal.functions.backupPending.retryPendingBackups, {})).queued).toBe(0);
    expect(await retries(t)).toHaveLength(0);
  });
});

test("recent attempts stay visible to operators but out of the retry scan", async () => {
  const t = setupTest();
  const { workspaceId } = await failedPlan(t, "fresh", "CLOUDFLARE_REFUSED");
  await t.run(async ctx => {
    const plan = await ctx.db.query("workspacePlans").withIndex("by_workspace", q => q.eq("workspaceId", workspaceId)).unique();
    await ctx.db.patch(plan!._id, { managedProvisioningAt: Date.now() - MIN });
  });
  expect(await t.mutation(internal.functions.backupPending.retryPendingBackups, {})).toEqual({ queued: 0, pending: 0 });
  expect((await t.query(internal.functions.backupPending.pendingBackups, {})).total).toBe(1);
});
