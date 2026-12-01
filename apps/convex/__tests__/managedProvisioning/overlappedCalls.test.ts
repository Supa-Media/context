/**
 * A new managed bucket's Cloudflare calls overlap where they do not depend on each other (t114, 2026-12-01).
 *
 * One after another they were about three seconds of every new workspace's setup. The permission group and the
 * bucket are asked for together, and so are the bucket's own key and the temporary credential it is served on,
 * which hangs off our own token rather than the key being minted. The bucket still exists before either key.
 *
 * Sabotage (checked): await the temporary credential after the mint and the overlap case fails.
 */
import { describe, expect, test, vi } from "vitest";
import { internal } from "../../_generated/api";
import { setupTest } from "../fixtures.helpers";
import { stubCloudflare, paidContext, configured } from "./fixtures.helpers";

function kind(url: string, method: string): string | null {
  if (url.includes("/tokens/permission_groups")) return "group";
  if (url.includes("/r2/buckets") && method === "POST") return "bucket";
  if (url.includes("/r2/temp-access-credentials")) return "temporary";
  if (url.endsWith("/tokens") && method === "POST") return "mint";
  return null;
}

describe("a new managed bucket's Cloudflare calls", () => {
  test("overlap where they are independent, and both keys wait for the bucket", async () => {
    const t = setupTest();
    stubCloudflare();
    const stubbed = globalThis.fetch;
    const live = new Set<string>();
    const overlapped = new Set<string>();
    const finished: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: { method?: string }) => {
      const name = kind(url, init?.method ?? "GET");
      if (name === null) return stubbed(url, init as RequestInit);
      for (const other of live) overlapped.add([other, name].sort().join("+"));
      live.add(name);
      await new Promise((resolve) => setTimeout(resolve, 20));
      live.delete(name);
      finished.push(name);
      return stubbed(url, init as RequestInit);
    });
    try {
      await configured(t);
      const { workspaceId } = await paidContext(t, "overlapped");
      const result = await t.action(internal.functions.managedProvisioning.provisionManagedStorage, { workspaceId });
      expect(result.ok).toBe(true);
      expect(overlapped).toContain("bucket+group");
      expect(overlapped).toContain("mint+temporary");
      expect(finished.indexOf("bucket")).toBeLessThan(finished.indexOf("mint"));
      expect(finished.indexOf("bucket")).toBeLessThan(finished.indexOf("temporary"));
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});
