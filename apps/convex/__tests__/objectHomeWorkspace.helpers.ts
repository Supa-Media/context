/**
 * A workspace whose notes live in its object, whole: the app's actions, the S3 store against a memory backend, the
 * gateway's door and a workspace object on node:sqlite. The caller puts back the globals and the environment.
 */

import { vi } from "vitest";
import type { Id } from "../_generated/dataModel";
import { PRIVACY_KEY } from "../functions/lib/privacy";
import { encryptSecret, requireKeyset } from "../functions/lib/crypto";
import { workspaceAccess } from "../../mcp/src/workspaceStore/accessRows.js";
import { workspaceMembers } from "../../mcp/src/workspaceStore/members.js";
import { flushMirror } from "../../mcp/src/workspaceStore/mirrorFlush.js";
import { mirrorOutbox } from "../../mcp/src/workspaceStore/mirrorOutbox.js";
import { memoryS3, type MemoryS3 } from "./storeStub.helpers";
import { copyTree, FAKE_STORAGE, gatewayPost, TEST_GATEWAY_SECRET } from "./fixtures.helpers";
import { renderPrivacyManifest } from "./seededRules.helpers";
import { drain, moveOnto, world } from "./workspaceObjectWorld.helpers";

const GATEWAY = "https://gateway.example.invalid";

/** A bound, keyed workspace on the memory bucket, with the object world's door beside it, its notes in its object. */
export async function objectHomeWorkspace() {
  const w = await world();
  const door = globalThis.fetch;
  const backend: MemoryS3 = memoryS3(FAKE_STORAGE.bucket);
  backend.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
  backend.seed("1-projects/plan.md", "# Plan\n");
  const encryptedSecretAccessKey = await encryptSecret(FAKE_STORAGE.secretAccessKey, requireKeyset(), { workspaceId: w.workspaceId });
  await w.t.run((ctx) =>
    ctx.db.insert("storageBindings", {
      workspaceId: w.workspaceId,
      provider: FAKE_STORAGE.provider,
      endpoint: FAKE_STORAGE.endpoint,
      region: FAKE_STORAGE.region,
      bucket: FAKE_STORAGE.bucket,
      accessKeyId: FAKE_STORAGE.accessKeyId,
      encryptedSecretAccessKey,
      capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
      status: "connected" as const,
      lastVerifiedAt: Date.now(),
      boundBy: w.owner,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );
  // The tree is copied and keyed against the bucket alone, as it was before the workspace moved.
  vi.unstubAllEnvs();
  vi.stubGlobal("fetch", backend.fetchImpl);
  await copyTree(w.t, w.workspaceId);
  vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
  vi.stubEnv("GATEWAY_SECRET", TEST_GATEWAY_SECRET);
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? String(input) : input.url;
    return url.startsWith(GATEWAY) ? door(url, init as RequestInit) : backend.fetchImpl(input as never, init);
  });
  await moveOnto(w);
  const bucket = { t: w.t, workspaceId: w.workspaceId as Id<"workspaces">, backend };
  /** The text the workspace's object holds at a key, or `null`. */
  const inObject = (key: string): string | null => {
    const held = w.stores.get(`workspace:${w.workspaceId}`);
    const found = held?.objects.get(key) as { body?: Uint8Array } | null | undefined;
    return found?.body === undefined ? null : new TextDecoder().decode(found.body);
  };
  return { ...w, backend, bucket, inObject };
}

/**
 * The rest of what a real workspace object holds: its access rows and its members, which it judges a move by, its own answer for its
 * names, and the queue that tells the control plane of each change (`POST /gateway/rows/mirror`).
 */
export async function holdsAll(w: Awaited<ReturnType<typeof objectHomeWorkspace>>): Promise<void> {
  const held = w.stores.get(`workspace:${w.workspaceId}`)!;
  const send = async (workspaceId: string, changes: unknown) => await (await gatewayPost(w.t, "/gateway/rows/mirror", { workspaceId, changes })).json();
  // Who is a member is the object's to say too, so a call that names nobody sees nothing.
  const members = workspaceMembers(held.sql);
  members.put("members", [{ userId: w.owner, personalWorkspaceId: w.workspaceId, role: "owner", groups: [], at: 1 }]);
  members.setHome("object");
  const store = Object.assign(held, { members, access: workspaceAccess(held.sql), mirror: mirrorOutbox(held.sql) });
  const flush = async () => await flushMirror(store, send, () => {});
  Object.assign(store, { flushMirror: flush, mirrorSoon: flush });
  await w.t.run(async (ctx) => {
    const home = await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", w.workspaceId)).unique();
    await ctx.db.patch(home!._id, { backfilledAt: 1 });
    await ctx.db.insert("workspaceObjectOutbox", { workspaceId: w.workspaceId, nodeIds: [], all: true, access: true, at: Date.now() });
  });
  await drain(w.t, w.workspaceId);
  (held.rows as unknown as { markBackfilled: (at: number) => void }).markBackfilled(1);
}
