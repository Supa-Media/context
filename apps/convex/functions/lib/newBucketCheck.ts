/**
 * The check for a managed bucket Context made a moment ago (t114, 2026-12-01).
 *
 * The full probe (`probeStore`) proves what a bucket's provider does with conditional writes, deletes and copies:
 * about a dozen storage round trips in a row, and the larger part of a new workspace's setup time. A bucket we just
 * created in our own R2 account has nothing to prove there: R2's capabilities are the adapter's declared ones, the
 * same R2 every other managed workspace already passed the full probe on. What is still worth a round trip is that
 * this credential reaches this bucket and can write to it, so that stays: one list, one write, and the write taken
 * back. Any other bucket, and any later check of this one, still runs the full probe.
 */

import { PROBE_PREFIX } from "../../../mcp/src/store/index.js";
import type { ProbeResult } from "./verification";

interface CheckedStore {
  capabilities?: {
    conditionalWrite?: boolean;
    conditionalCreate?: boolean;
    conditionalDelete?: boolean;
    serverSideCopy?: string | false;
  };
  list(options: { prefix: string; limit: number }): Promise<unknown>;
  put(key: string, body: string): Promise<{ etag?: string } | null>;
  delete(key: string): Promise<unknown>;
}

/** A credential that marks a managed bucket made a moment ago: only a first provisioning serves one. */
export function isNewManagedBucket(credential: { provider: string; sessionToken?: string }): boolean {
  return credential.provider === "r2" && typeof credential.sessionToken === "string" && credential.sessionToken !== "";
}

export async function checkNewBucket(store: CheckedStore): Promise<ProbeResult> {
  const declared = store.capabilities ?? {};
  const result = {
    ok: false,
    reachable: false,
    writable: false,
    capabilities: {
      conditionalWrite: declared.conditionalWrite === true,
      conditionalCreate: declared.conditionalCreate === true,
      conditionalDelete: declared.conditionalDelete === true,
      serverSideCopy: declared.serverSideCopy ?? false,
    },
    errors: [] as string[],
  };
  try {
    await store.list({ prefix: PROBE_PREFIX, limit: 1 });
    result.reachable = true;
  } catch (error) {
    result.errors.push(`list failed: ${message(error)}`);
    return result as unknown as ProbeResult;
  }
  const key = `${PROBE_PREFIX}${crypto.randomUUID()}.probe`;
  try {
    const written = await store.put(key, "context new bucket check");
    result.writable = Boolean(written?.etag);
    if (!result.writable) result.errors.push("put returned no etag; the store may be read-only");
  } catch (error) {
    result.errors.push(`put failed: ${message(error)}`);
    return result as unknown as ProbeResult;
  }
  try {
    await store.delete(key);
  } catch {
    // A probe key left under `.context/probes/` is plumbing the layout guard already passes over.
  }
  result.ok = result.writable;
  return result as unknown as ProbeResult;
}

function message(error: unknown): string {
  return String((error as { message?: unknown })?.message ?? error ?? "unknown error");
}
