/**
 * Staff start a staging account's storage by handle (`functions/stagingStorage.ts`), so a person switched to
 * staging Tex on the real line is not refused by every gateway call for having none.
 *
 * Sabotage: drop the staging check and "refuses off staging" fails; drop the binding check and "an account with
 * storage is left alone" fails; skip the start and "starts storage" fails.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { createHash } from "node:crypto";
import { internal } from "../_generated/api";
import { createUser, createWorkspace, seedStorageBinding, setupTest, type TestConvex } from "./fixtures.helpers";
import { MANAGED_R2_ACCOUNT_ID_ENV_VAR } from "../functions/lib/managedStorage";

const deployments: TestConvex[] = [];
const STAGING_DEPLOYMENT = "fake-staging-123";

afterEach(async () => {
  for (const t of deployments.splice(0)) {
    await t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) {
        if (job.state.kind === "pending") await ctx.scheduler.cancel(job._id);
      }
    });
  }
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function deployment() {
  const t = setupTest();
  deployments.push(t);
  return t;
}

function onStaging() {
  vi.stubEnv("APP_ENV", "staging");
  vi.stubEnv("APP_ORIGIN", "https://staging.context.lc");
  vi.stubEnv("STAGING_CONVEX_DEPLOYMENT", STAGING_DEPLOYMENT);
  vi.stubEnv("CONVEX_CLOUD_URL", `https://${STAGING_DEPLOYMENT}.convex.cloud`);
  vi.stubEnv(MANAGED_R2_ACCOUNT_ID_ENV_VAR, "0123456789abcdef0123456789abcdef");
  vi.stubGlobal("fetch", async () => {
    throw new Error("offline");
  });
}

const run = (t: TestConvex, handle: string, dryRun: boolean) => t.mutation(internal.functions.stagingStorage.startStagingStorage, { handle, dryRun });

describe("staff start a staging account's storage", () => {
  test("refuses off staging, and changes nothing", async () => {
    const t = deployment();
    const owner = await createUser(t, "someone@example.invalid");
    await createWorkspace(t, owner, "someone");
    expect(await run(t, "@someone", false)).toMatchObject({ staging: false, found: false, started: "none" });
    expect(await t.run((ctx) => ctx.db.query("workspacePlans").collect())).toEqual([]);
  });

  test("a dry run reports and starts nothing", async () => {
    onStaging();
    const t = deployment();
    const owner = await createUser(t, "someone@example.invalid");
    await createWorkspace(t, owner, "someone");
    expect(await run(t, "someone", true)).toMatchObject({ staging: true, found: true, personal: true, hasStorage: false, started: "none" });
    expect(await t.run((ctx) => ctx.db.query("workspacePlans").collect())).toEqual([]);
  });

  test("starts storage for an account with none", async () => {
    onStaging();
    const t = deployment();
    const owner = await createUser(t, "someone@example.invalid");
    await createWorkspace(t, owner, "someone");
    expect(await run(t, "@someone", false)).toMatchObject({ found: true, hasStorage: false, started: "started" });
    const plan = await t.run((ctx) => ctx.db.query("workspacePlans").unique());
    expect(plan).toMatchObject({ managedStorage: true, managedProvisioning: "running" });
  });

  test("asks again where storage we keep was chosen and never finished", async () => {
    onStaging();
    const t = deployment();
    const owner = await createUser(t, "someone@example.invalid");
    const workspaceId = await createWorkspace(t, owner, "someone");
    await t.run((ctx) => ctx.db.insert("workspacePlans", { workspaceId, managedStorage: true, fastSearch: false, status: "none", managedProvisioning: "failed", managedProvisioningError: "x", createdAt: 1, updatedAt: 1 }));
    expect(await run(t, "someone", false)).toMatchObject({ provisioning: "running", started: "asked_again" });
    const plan = await t.run((ctx) => ctx.db.query("workspacePlans").unique());
    expect(plan).toMatchObject({ managedProvisioning: "running" });
    expect(plan?.managedProvisioningError).toBeUndefined();
  });

  test("an account with storage is left alone", async () => {
    onStaging();
    const t = deployment();
    const owner = await createUser(t, "someone@example.invalid");
    const workspaceId = await createWorkspace(t, owner, "someone");
    await seedStorageBinding(t, { workspaceId, boundBy: owner, bucket: "fake-bucket" });
    expect(await run(t, "someone", false)).toMatchObject({ hasStorage: true, started: "none" });
    expect(await t.run((ctx) => ctx.db.query("workspacePlans").collect())).toEqual([]);
  });
});

describe("by the number's hash", () => {
  test("finds the personal workspace of the account a number is linked to", async () => {
    onStaging();
    const t = deployment();
    const owner = await createUser(t, "texter@example.invalid");
    await createWorkspace(t, owner, "texter");
    const other = await createUser(t, "other@example.invalid");
    await createWorkspace(t, other, "other");
    await t.run((ctx) => ctx.db.insert("phoneLinks", { userId: owner, phone: "+15555550100", linkedAt: 1 }));
    const hash = createHash("sha256").update("+15555550100").digest("hex");
    expect(await t.mutation(internal.functions.stagingStorage.startStagingStorage, { phoneSha256: hash, dryRun: false })).toMatchObject({ found: true, started: "started" });
    const plans = await t.run((ctx) => ctx.db.query("workspacePlans").collect());
    expect(plans).toHaveLength(1);
    expect(await t.mutation(internal.functions.stagingStorage.startStagingStorage, { phoneSha256: "0".repeat(64), dryRun: true })).toMatchObject({ found: false });
  });
});

describe("reset", () => {
  test("only when asked: drops a binding that no longer opens and starts storage we keep", async () => {
    onStaging();
    const t = deployment();
    const owner = await createUser(t, "aged@example.invalid");
    const workspaceId = await createWorkspace(t, owner, "aged-staging");
    await seedStorageBinding(t, { workspaceId, boundBy: owner, bucket: "an-old-bucket" });
    expect(await run(t, "aged-staging", false)).toMatchObject({ hasStorage: true, ourBucket: false, started: "none" });
    expect(await t.run((ctx) => ctx.db.query("storageBindings").collect())).toHaveLength(1);
    expect(await t.mutation(internal.functions.stagingStorage.startStagingStorage, { handle: "aged-staging", dryRun: true, reset: true })).toMatchObject({ started: "none" });
    expect(await t.mutation(internal.functions.stagingStorage.startStagingStorage, { handle: "aged-staging", dryRun: false, reset: true })).toMatchObject({ started: "reset", provisioning: "running" });
    expect(await t.run((ctx) => ctx.db.query("storageBindings").collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("workspacePlans").unique())).toMatchObject({ managedStorage: true, managedProvisioning: "running" });
  });

  test("never off staging", async () => {
    const t = deployment();
    const owner = await createUser(t, "aged@example.invalid");
    const workspaceId = await createWorkspace(t, owner, "aged-staging");
    await seedStorageBinding(t, { workspaceId, boundBy: owner, bucket: "an-old-bucket" });
    expect(await t.mutation(internal.functions.stagingStorage.startStagingStorage, { handle: "aged-staging", dryRun: false, reset: true })).toMatchObject({ staging: false, started: "none" });
    expect(await t.run((ctx) => ctx.db.query("storageBindings").collect())).toHaveLength(1);
  });
});

describe("readiness opens the binding, not the row", () => {
  const check = (t: TestConvex, handle: string) => t.action(internal.functions.stagingStorage.checkStagingStorage, { handle });

  test("refuses off staging", async () => {
    const t = deployment();
    const owner = await createUser(t, "someone@example.invalid");
    await createWorkspace(t, owner, "someone");
    expect(await check(t, "someone")).toEqual({ staging: false, found: false, opens: false });
  });

  test("an account with no storage does not open", async () => {
    onStaging();
    const t = deployment();
    const owner = await createUser(t, "someone@example.invalid");
    await createWorkspace(t, owner, "someone");
    expect(await check(t, "someone")).toEqual({ staging: true, found: true, opens: false });
    expect(await check(t, "nobody-here")).toEqual({ staging: true, found: false, opens: false });
  });

  test("a row the gateway would not be handed reads as not opening, where the row alone said storage", async () => {
    onStaging();
    const t = deployment();
    const owner = await createUser(t, "someone@example.invalid");
    const workspaceId = await createWorkspace(t, owner, "someone");
    await seedStorageBinding(t, { workspaceId, boundBy: owner, bucket: "fake-bucket", status: "error" });
    expect(await run(t, "someone", true)).toMatchObject({ hasStorage: true, status: "error" });
    expect(await check(t, "someone")).toEqual({ staging: true, found: true, opens: false });
  });

  test("a connected row opens", async () => {
    onStaging();
    const t = deployment();
    const owner = await createUser(t, "someone@example.invalid");
    const workspaceId = await createWorkspace(t, owner, "someone");
    await seedStorageBinding(t, { workspaceId, boundBy: owner, bucket: "fake-bucket", status: "connected" });
    expect(await check(t, "someone")).toEqual({ staging: true, found: true, opens: true });
  });

  test("the report names the row's status", async () => {
    onStaging();
    const t = deployment();
    const owner = await createUser(t, "someone@example.invalid");
    const workspaceId = await createWorkspace(t, owner, "someone");
    await seedStorageBinding(t, { workspaceId, boundBy: owner, bucket: "fake-bucket" });
    const report = await run(t, "someone", true);
    expect(typeof report.status).toBe("string");
  });
});
