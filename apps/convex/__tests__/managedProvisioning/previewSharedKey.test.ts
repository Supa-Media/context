/**
 * A PREVIEW'S SEEDED WORKSPACES SHARE ONE STORAGE KEY, AND NOBODY ELSE EVER DOES.
 *
 * Cloudflare caps an account at 500 API tokens, and one per seeded workspace
 * had 37 previews holding about 296. These pin both halves: a preview mints one token for its eight
 * buckets, and production and staging still mint one per workspace, even when
 * a shared key has been put in their secrets by mistake.
 *
 * Sabotage record (temporary local edits, reverted):
 *   isIsolatedPreview dropped from previewSharedKeyFor                 2
 *   isIsolatedPreview dropped from makePreviewSharedKey                2
 *   the bucket check dropped from previewSharedKeyFor                  1
 *   a standing key never kept                                          1
 *   handoff revoking the shared key by id on a preview                 1
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { seedAppSecret, setupTest, type TestConvex } from "../fixtures.helpers";
import { deriveS3SecretAccessKey } from "../../functions/lib/cloudflare";
import { decryptSecret, requireKeyset } from "../../functions/lib/crypto";
import { managedBucketName, MANAGED_R2_ACCOUNT_ID_ENV_VAR } from "../../functions/lib/managedStorage";
import { makePreviewSharedKey, PREVIEW_SHARED_KEY_SECRET } from "../../functions/lib/managedProvisioningFns/previewSharedKey";
import { ACCOUNT_ID, configured, MINTED_ID, MINTED_TOKEN, OPERATOR_TOKEN, paidContext, stubCloudflare } from "./fixtures.helpers";

const CONVEX_CLOUD = ["convex", "cloud"].join(".");
const SHARED_ID = "shared-key-id-obviously-fake";
const SHARED_NAME = "Context — pr42-ctx-shared";

const PREVIEW = {
  APP_ENV: "preview",
  PREVIEW_NAME: "pr42",
  APP_ORIGIN: "https://context-router-pr42.example-sub.workers.dev",
  CONVEX_CLOUD_URL: `https://happy-otter-123.${CONVEX_CLOUD}`,
};
const PRODUCTION = { APP_ENV: "production", APP_ORIGIN: "https://context.lc", CONVEX_CLOUD_URL: `https://prod-example-1.${CONVEX_CLOUD}` };
const STAGING = { APP_ENV: "staging", APP_ORIGIN: "https://staging.context.lc", CONVEX_CLOUD_URL: `https://staging-example-1.${CONVEX_CLOUD}` };

function on(environment: Record<string, string>) {
  for (const [key, value] of Object.entries({ ADMIN_EMAILS: "staff@example.com", ...environment })) vi.stubEnv(key, value);
}

type Calls = ReturnType<typeof stubCloudflare>["calls"];
const mints = (calls: Calls) => calls.filter((call) => call.method === "POST" && call.url.endsWith("/tokens"));
const resourcesOf = (body: string | undefined) => Object.keys(JSON.parse(body ?? "{}").policies[0].resources);

const provision = (t: TestConvex, workspaceId: Id<"workspaces">) =>
  t.action(internal.functions.managedProvisioning.provisionManagedStorage, { workspaceId });
const bindingOf = (t: TestConvex, workspaceId: Id<"workspaces">) =>
  t.run((ctx) => ctx.db.query("storageBindings").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique());
const sharedKey = (buckets: string[]) => JSON.stringify({ accessKeyId: SHARED_ID, secretAccessKey: "0".repeat(64), buckets });

beforeEach(() => vi.stubEnv(MANAGED_R2_ACCOUNT_ID_ENV_VAR, ACCOUNT_ID));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("on a preview", () => {
  beforeEach(() => on(PREVIEW));

  test("the seed mints one key naming exactly its workspaces' buckets, and each is bound to it", async () => {
    const { calls } = stubCloudflare();
    const t = setupTest();
    await t.mutation(internal.functions.seed.preview, {});
    expect(await t.action(internal.functions.seed.previewStorageToken, { token: OPERATOR_TOKEN })).toEqual({ outcome: "made" });

    const workspaces = await t.run((ctx) => ctx.db.query("workspaces").collect());
    expect(workspaces.length).toBeGreaterThanOrEqual(8);
    expect(mints(calls)).toHaveLength(1);
    const minted = mints(calls)[0];
    expect(JSON.parse(minted.body!).name).toBe(SHARED_NAME);
    expect(resourcesOf(minted.body).sort()).toEqual(
      workspaces.map((w) => `com.cloudflare.edge.r2.bucket.${ACCOUNT_ID}_default_${managedBucketName(w._id)}`).sort(),
    );

    for (const workspace of workspaces.slice(0, 3)) {
      await t.run(async (ctx) => {
        const plan = await ctx.db.query("workspacePlans").withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id)).unique();
        if (plan !== null) await ctx.db.delete(plan._id);
        await ctx.db.insert("workspacePlans", {
          workspaceId: workspace._id, managedStorage: true, fastSearch: false, status: "active", createdAt: 0, updatedAt: 0,
        });
      });
      expect((await provision(t, workspace._id)).ok).toBe(true);
      const row = await bindingOf(t, workspace._id);
      expect(row?.accessKeyId).toBe(MINTED_ID);
      expect(row?.bucket).toBe(managedBucketName(workspace._id));
      expect(await decryptSecret(row!.encryptedSecretAccessKey!, requireKeyset(), { workspaceId: workspace._id })).toBe(
        await deriveS3SecretAccessKey(MINTED_TOKEN),
      );
    }
    expect(mints(calls)).toHaveLength(1);
  });

  test("a redeploy keeps the standing key and mints nothing", async () => {
    const { calls } = stubCloudflare();
    const t = setupTest();
    await t.mutation(internal.functions.seed.preview, {});
    await t.action(internal.functions.seed.previewStorageToken, { token: OPERATOR_TOKEN });
    await t.mutation(internal.functions.seed.preview, {});
    expect(await t.action(internal.functions.seed.previewStorageToken, { token: OPERATOR_TOKEN })).toEqual({ outcome: "kept" });
    expect(mints(calls)).toHaveLength(1);
  });

  test("the key is sealed, and neither it nor the token's value is in any row", async () => {
    stubCloudflare();
    const t = setupTest();
    await t.mutation(internal.functions.seed.preview, {});
    await t.action(internal.functions.seed.previewStorageToken, { token: OPERATOR_TOKEN });
    const rows = JSON.stringify(await t.run(async (ctx) => [await ctx.db.query("appSecrets").collect(), await ctx.db.query("adminAuditEvents").collect()]));
    expect(rows).toContain(PREVIEW_SHARED_KEY_SECRET);
    expect(rows).not.toContain(MINTED_TOKEN);
    expect(rows).not.toContain(await deriveS3SecretAccessKey(MINTED_TOKEN));
  });

  test("a refusal says which call and its numbers, never Cloudflare's text", async () => {
    stubCloudflare({ mintFails: true });
    const t = setupTest();
    await t.mutation(internal.functions.seed.preview, {});
    expect(await t.action(internal.functions.seed.previewStorageToken, { token: OPERATOR_TOKEN })).toEqual({
      outcome: "refused", stage: "mint-token", errorCode: "INSUFFICIENT_PERMISSIONS", status: 403, codes: [9109], said: "HTTP 403: 9109 Unauthorized",
    });
  });

  test("a key that cannot be stored is taken back", async () => {
    const { calls } = stubCloudflare();
    const ctx = { runAction: async () => null } as unknown as Parameters<typeof makePreviewSharedKey>[0];
    await expect(
      makePreviewSharedKey(ctx, {
        apiToken: OPERATOR_TOKEN, accountId: ACCOUNT_ID, buckets: ["pr42-ctx-a"],
        store: async () => { throw new Error("no store"); },
      }),
    ).rejects.toThrow("no store");
    expect(calls.some((call) => call.method === "DELETE" && call.url.endsWith(`/tokens/${MINTED_ID}`))).toBe(true);
  });

  test("a workspace the key does not name gets one of its own", async () => {
    const { calls } = stubCloudflare();
    const t = setupTest();
    await configured(t);
    await seedAppSecret(t, PREVIEW_SHARED_KEY_SECRET, sharedKey(["pr42-ctx-another"]));
    const { workspaceId } = await paidContext(t, "made-later");
    expect((await provision(t, workspaceId)).ok).toBe(true);
    expect((await bindingOf(t, workspaceId))?.accessKeyId).toBe(MINTED_ID);
    expect(JSON.parse(mints(calls)[0].body!).name).toBe(`Context — ${managedBucketName(workspaceId)}`);
  });

  test("one workspace leaving its bucket never revokes the key the others are on", async () => {
    const t = setupTest();
    await configured(t);
    const { workspaceId } = await paidContext(t, "leaving");
    await t.run(async (ctx) => {
      const plan = await ctx.db.query("workspacePlans").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique();
      await ctx.db.patch(plan!._id, { managedStorage: false });
    });
    const { calls } = stubCloudflare({ tokenName: SHARED_NAME });
    vi.stubGlobal("fetch", withEmptyBucket(globalThis.fetch));
    await t.action(internal.functions.managedProvisioning.deleteManagedStorageAfterHandoff, {
      workspaceId, bucket: managedBucketName(workspaceId), tokenId: MINTED_ID,
    });
    expect(calls.some((call) => call.method === "DELETE" && call.url.includes("/tokens/"))).toBe(false);
    expect(calls.some((call) => call.method === "DELETE" && call.url.includes("/r2/buckets/"))).toBe(true);
  });
});

/** An object listing that is empty, so a bucket can be deleted at once. */
function withEmptyBucket(inner: typeof fetch): typeof fetch {
  return (async (url: string, init?: RequestInit) =>
    url.endsWith("/objects")
      ? { ok: true, status: 200, text: async () => JSON.stringify({ success: true, errors: [], result: [] }) }
      : await inner(url, init)) as unknown as typeof fetch;
}

describe.each([["production", PRODUCTION], ["staging", STAGING]])("on %s", (_name, environment) => {
  beforeEach(() => on(environment));

  test("each workspace gets a key of its own, naming its bucket alone, even with a shared key in the secrets", async () => {
    const { calls } = stubCloudflare();
    const t = setupTest();
    await configured(t);
    const first = await paidContext(t, "first-customer");
    const second = await paidContext(t, "second-customer");
    const buckets = [first, second].map(({ workspaceId }) => managedBucketName(workspaceId));
    await seedAppSecret(t, PREVIEW_SHARED_KEY_SECRET, sharedKey(buckets));
    for (const { workspaceId } of [first, second]) {
      expect((await provision(t, workspaceId)).ok).toBe(true);
      expect((await bindingOf(t, workspaceId))?.accessKeyId).toBe(MINTED_ID);
    }
    expect(mints(calls).map((call) => resourcesOf(call.body))).toEqual(
      buckets.map((bucket) => [`com.cloudflare.edge.r2.bucket.${ACCOUNT_ID}_default_${bucket}`]),
    );
  });

  test("a shared key is never made", async () => {
    const { calls } = stubCloudflare();
    const ctx = { runAction: async () => null } as unknown as Parameters<typeof makePreviewSharedKey>[0];
    await expect(
      makePreviewSharedKey(ctx, { apiToken: OPERATOR_TOKEN, accountId: ACCOUNT_ID, buckets: ["ctx-a", "ctx-b"], store: async () => {} }),
    ).rejects.toThrow(/only on a preview/);
    expect(calls).toHaveLength(0);
  });
});
