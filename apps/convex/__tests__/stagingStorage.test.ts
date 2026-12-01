/**
 * Staff start a staging account's storage by handle (`functions/stagingStorage.ts`), so a person switched to
 * staging Tex on the real line is not refused by every gateway call for having none.
 *
 * Sabotage: drop the staging check and "refuses off staging" fails; drop the binding check and "an account with
 * storage is left alone" fails; skip the start and "starts storage" fails.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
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
