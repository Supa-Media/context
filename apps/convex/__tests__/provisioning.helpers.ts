/** The workspaces `provisioning.test.ts` connects a stubbed bucket to. */

import { vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { encryptSecret, requireKeyset } from "../functions/lib/crypto";
import { type TestConvex, FAKE_STORAGE, bindFakeStorage, createUser, createWorkspace, setupTest } from "./fixtures.helpers";
import { setupWorld } from "./keyedFixture.onboard.helpers";
import { type MemoryS3Options, memoryS3 } from "./storeStub.helpers";

export interface ConnectOptions extends MemoryS3Options {
  structureTemplate?: "para" | "custom";
  rootPrefix?: string;
  bucket?: string;
}

/**
 * A workspace with a binding row and a stubbed bucket behind it, and **no
 * verification queued**.
 *
 * The row is inserted directly rather than through `bindStorage`, for the same
 * reason `fixtures.helpers.ts` inserts membership rows directly: going through
 * the public function would do something else as well — here, schedule a
 * verification. `convex-test` starts a `runAfter(0)` job eagerly, so that
 * scheduled run would race the explicit `t.action(...)` under test, and two
 * concurrent probes against one bucket produce results neither test wrote.
 * The scheduling itself is covered separately, through the real
 * `bindStorage`, below.
 *
 * The envelope is produced by the real `encryptSecret`, so the decrypt path
 * under test is the real one.
 */
export async function connecting(options: ConnectOptions = {}) {
  const { structureTemplate, rootPrefix, bucket, ...bucketOptions } = options;
  const t: TestConvex = setupTest();
  const owner = await createUser(t, "owner@example.invalid");
  const workspaceId = await createWorkspace(t, owner, "atlas", {
    structureTemplate,
  });

  const bucketName = bucket ?? FAKE_STORAGE.bucket;
  const backend = memoryS3(bucketName, bucketOptions);
  vi.stubGlobal("fetch", backend.fetchImpl);

  await bindingRow({ t, owner, workspaceId }, bucketName, rootPrefix);
  return { t, owner, workspaceId, backend };
}

async function bindingRow({ t, owner, workspaceId }: { t: TestConvex; owner: Id<"users">; workspaceId: Id<"workspaces"> }, bucketName: string, rootPrefix: string | undefined) {
  const encryptedSecretAccessKey = await encryptSecret(
    FAKE_STORAGE.secretAccessKey,
    requireKeyset(),
    { workspaceId },
  );
  await t.run((ctx) =>
    ctx.db.insert("storageBindings", {
      workspaceId,
      provider: FAKE_STORAGE.provider,
      endpoint: FAKE_STORAGE.endpoint,
      region: FAKE_STORAGE.region,
      bucket: bucketName,
      rootPrefix,
      accessKeyId: FAKE_STORAGE.accessKeyId,
      encryptedSecretAccessKey,
      capabilities: { conditionalWrite: false },
      status: "unverified" as const,
      boundBy: owner,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );
}

/** The same thing with the workspace's object open behind it, which a layout is written through. */
export async function connectingWithObject(options: ConnectOptions = {}) {
  const { structureTemplate, rootPrefix, bucket = FAKE_STORAGE.bucket, ...bucketOptions } = options;
  const w = await setupWorld(memoryS3(bucket, bucketOptions), { structureTemplate });
  await bindingRow(w, bucket, rootPrefix);
  await w.t.run(async (ctx) => {
    const record = await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", w.workspaceId)).unique();
    const opened = { home: "object" as const, since: Date.now(), backfilledAt: Date.now() };
    await (record === null ? ctx.db.insert("workspaceObjectHomes", { workspaceId: w.workspaceId, ...opened }) : ctx.db.patch(record._id, opened));
  });
  await w.t.action(internal.functions.workspaceObjectsMove.advance, { workspaceId: w.workspaceId });
  return w;
}

/** The same thing through the real public flow, which *does* schedule. */
export async function connectingViaBindStorage(options: ConnectOptions = {}) {
  const { structureTemplate, rootPrefix, bucket, ...bucketOptions } = options;
  const t: TestConvex = setupTest();
  const owner = await createUser(t, "owner@example.invalid");
  const workspaceId = await createWorkspace(t, owner, "atlas", {
    structureTemplate,
  });

  const bucketName = bucket ?? FAKE_STORAGE.bucket;
  const backend = memoryS3(bucketName, bucketOptions);
  vi.stubGlobal("fetch", backend.fetchImpl);

  await bindFakeStorage(t, owner, workspaceId, {
    ...(bucket ? { bucket } : {}),
    ...(rootPrefix ? { rootPrefix } : {}),
  });
  return { t, owner, workspaceId, backend };
}
