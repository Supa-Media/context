/** Small worlds for the note-id tests: a tester, a user, a bound workspace, and an in-memory bucket. */

import { convexTest } from "convex-test";
import type { Id } from "../../_generated/dataModel";
import schema from "../../schema";
import { modules } from "../../test.setup";
import { memoryStore, type MemoryStore } from "../storeStub.helpers";
import { withTreeOf } from "../storeStub.helpers";

export type T = ReturnType<typeof convexTest>;
export type Store = MemoryStore;

export const ADMIN = "staff@example.test";

export function tester(): T {
  return convexTest(schema, modules);
}

export async function user(t: T, email: string): Promise<Id<"users">> {
  return await t.run(async (ctx) => await ctx.db.insert("users", { email, emailVerificationTime: Date.now() } as never));
}

/** A bound workspace (a storage binding row), with the staff and a stranger signed in. */
export async function boundWorkspace(t: T, slug: string): Promise<Id<"workspaces">> {
  const createdBy = await user(t, `${slug}@example.test`);
  return await t.run(async (ctx) => {
    const now = Date.now();
    const workspaceId = await ctx.db.insert("workspaces", {
      slug,
      displayName: `Workspace ${slug}`,
      createdBy,
      kind: "shared",
      structureTemplate: "para",
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("storageBindings", {
      workspaceId,
      provider: "r2",
      bucket: `bucket-${slug}`,
      endpoint: "https://storage.example.test",
      region: "auto",
      accessKeyId: "fake",
      encryptedSecretAccessKey: "fake",
      capabilities: { conditionalWrite: true },
      status: "connected",
      boundBy: createdBy,
      createdAt: now,
      updatedAt: now,
    } as never);
    return workspaceId;
  });
}

/** The memory bucket, with the head that the production store answers with a size. */
export function bucket(files: Record<string, string>): Store {
  const store = memoryStore();
  for (const [key, body] of Object.entries(files)) store.seed(key, body);
  return store;
}

/** The store as the copy reads it: the bare adapter's `head` is answered from the bytes. */
export function storeWithHead(store: Store) {
  return withTreeOf({
    ...store,
    async head(key: string) {
      const object = await store.get(key);
      if (object === null) return null;
      return { etag: object.etag, size: store.bytesOf(key)?.byteLength ?? 0 };
    },
  });
}

export async function rowAt(t: T, workspaceId: Id<"workspaces">, path: string) {
  return await t.run(async (ctx) => {
    const rows = await ctx.db.query("nodes").collect();
    return rows.find((row) => row.workspaceId === workspaceId && row.path === path) ?? null;
  });
}
