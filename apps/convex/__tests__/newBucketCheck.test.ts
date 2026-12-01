/**
 * A managed bucket Context made a moment ago gets a short check, not the full capability probe (t114, 2026-12-01).
 *
 * The full probe is about a dozen round trips in a row. A new managed bucket still has to prove its credential
 * reaches it and can write; its capabilities are R2's, as the adapter declares them. Only a first provisioning's
 * temporary credential marks such a bucket, so every other bucket keeps the full probe.
 *
 * Sabotage (checked): make `isNewManagedBucket` ignore `sessionToken` and the second case fails.
 */

import { describe, expect, test } from "vitest";
import { checkNewBucket, isNewManagedBucket } from "../functions/lib/newBucketCheck";
import { summarizeProbe } from "../functions/lib/verification";

const r2 = { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" };

function store(options: { list?: () => Promise<unknown>; put?: () => Promise<{ etag?: string } | null> } = {}) {
  const calls: string[] = [];
  return {
    calls,
    capabilities: r2,
    list: async () => {
      calls.push("list");
      return (options.list ?? (async () => ({ objects: [] })))();
    },
    put: async (key: string) => {
      calls.push(`put ${key.startsWith(".context/") ? "probe" : key}`);
      return (options.put ?? (async () => ({ etag: "e" })))();
    },
    delete: async () => {
      calls.push("delete");
    },
  };
}

describe("a managed bucket made a moment ago", () => {
  test("is checked in three round trips and keeps R2's capabilities", async () => {
    const s = store();
    const summary = summarizeProbe(await checkNewBucket(s), { bucket: "b" });
    expect(s.calls).toEqual(["list", "put probe", "delete"]);
    expect(summary).toEqual({
      ok: true,
      reachable: true,
      writable: true,
      capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: true },
    });
  });

  test("is told apart only by a first provisioning's temporary credential", () => {
    expect(isNewManagedBucket({ provider: "r2", sessionToken: "t" })).toBe(true);
    expect(isNewManagedBucket({ provider: "r2" })).toBe(false);
    expect(isNewManagedBucket({ provider: "r2", sessionToken: "" })).toBe(false);
    expect(isNewManagedBucket({ provider: "s3", sessionToken: "t" })).toBe(false);
  });

  test("still fails when the credential cannot reach or write the bucket", async () => {
    const unreachable = summarizeProbe(
      await checkNewBucket(store({ list: async () => Promise.reject(new Error("403")) })),
      { bucket: "b" },
    );
    expect(unreachable.ok).toBe(false);
    expect(unreachable.reachable).toBe(false);
    const readOnly = summarizeProbe(await checkNewBucket(store({ put: async () => null })), { bucket: "b" });
    expect(readOnly.ok).toBe(false);
    expect(readOnly.writable).toBe(false);
  });
});
