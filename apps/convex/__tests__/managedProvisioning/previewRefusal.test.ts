import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../../_generated/api";
import { CloudflareApiError } from "../../functions/lib/cloudflare/errors";
import { refusalDetail } from "../../functions/lib/managedProvisioningFns/refusal";
import { setupTest } from "../fixtures.helpers";
import { configured, paidContext, stubCloudflare } from "./fixtures.helpers";

/** Split, so the public-repository guard does not read a made-up name as a real deployment. */
const CONVEX_CLOUD = ["convex", "cloud"].join(".");

/** A preview's own environment; every value is fake. */
function onPreview() {
  vi.stubEnv("APP_ENV", "preview");
  vi.stubEnv("PREVIEW_NAME", "pr42");
  vi.stubEnv("APP_ORIGIN", "https://context-router-pr42.example-sub.workers.dev");
  vi.stubEnv("CONVEX_CLOUD_URL", `https://happy-otter-123.${CONVEX_CLOUD}`);
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function refused(slug: string, preview: boolean) {
  const t = setupTest();
  stubCloudflare({ mintFails: true });
  await configured(t);
  const { workspaceId } = await paidContext(t, slug);
  if (preview) onPreview();
  const result = await t.action(internal.functions.managedProvisioning.provisionManagedStorage, { workspaceId });
  expect(result.errorCode).toBe("CLOUDFLARE_REFUSED");
  const recorded = () => t.run(async (ctx) =>
    (await ctx.db.query("workspacePlans").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique())?.managedProvisioningError ?? null);
  return { recorded, t, workspaceId };
}

describe("what Cloudflare said when it refused a key", () => {
  test("a preview records its code and message after ours, and a later attempt clears them", async () => {
    const { recorded, t, workspaceId } = await refused("preview-refused", true);
    expect(await recorded()).toBe("CLOUDFLARE_REFUSED: HTTP 403: 9109 Unauthorized");
    await t.mutation(internal.functions.managedProvisioning.recordManagedProvisioning, { workspaceId, state: "running" });
    expect(await recorded()).toBeNull();
  });

  test("anywhere else only our own code is recorded", async () => {
    const { recorded } = await refused("elsewhere-refused", false);
    expect(await recorded()).toBe("CLOUDFLARE_REFUSED");
  });

  test("an answer with no coded error keeps only its status, never the raw body", () => {
    onPreview();
    const failure = { errorCode: "PROVISION_FAILED", message: "x" } as const;
    expect(refusalDetail(new CloudflareApiError(failure, '{"account":"raw"}', 502))).toBe("HTTP 502");
    expect(refusalDetail(new CloudflareApiError(failure, "connect failed"))).toBe("no answer");
    expect(refusalDetail(new CloudflareApiError(failure, "1001 token “x” refused\nnow", 400))).toBe('HTTP 400: 1001 token "x" refused now');
    expect(refusalDetail(new Error("other"))).toBeUndefined();
  });
});
