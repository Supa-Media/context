/**
 * A workspace's first binding says its tree is whole (`lib/noteIds/born.ts`),
 * for a managed bucket or one its owner brings, so it serves at once.
 *
 * Sabotage: drop the `keyIfBornEmpty` call from `storage.applyBinding` and the
 * first two cases fail (no tree row).
 */

import { describe, expect, test } from "vitest";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { managedBucketName } from "../../functions/lib/managedStorage";
import { tester, user, type T } from "./noteIds.helpers";

async function newWorkspace(t: T): Promise<{ ws: Id<"workspaces">; owner: Id<"users"> }> {
  const owner = await user(t, "owner@example.test");
  const ws = await t.run(async (ctx) => {
    const now = Date.now();
    const ws = await ctx.db.insert("workspaces", {
      slug: "fresh",
      displayName: "Fresh",
      createdBy: owner,
      kind: "personal",
      structureTemplate: "para",
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("workspaceMembers", { workspaceId: ws, userId: owner, role: "owner", joinedAt: now });
    return ws;
  });
  return { ws, owner };
}

async function bind(t: T, ws: Id<"workspaces">, owner: Id<"users">, bucket: string): Promise<void> {
  await t.mutation(internal.functions.storage.applyBinding, {
    actorUserId: owner,
    workspaceId: ws,
    provider: "r2",
    endpoint: "https://storage.example.test",
    region: "auto",
    bucket,
    accessKeyId: "fake",
    encryptedSecretAccessKey: "fake",
  });
}

const treeOf = (t: T, ws: Id<"workspaces">) =>
  t.run(async (ctx) => (await ctx.db.query("nodeTrees").collect()).find((tree) => tree.workspaceId === ws) ?? null);

describe("a new workspace", () => {
  test("bound to its managed bucket serves an empty tree at once, on built paths", async () => {
    const t = tester();
    const { ws, owner } = await newWorkspace(t);
    await bind(t, ws, owner, managedBucketName(ws));
    expect(await treeOf(t, ws)).toMatchObject({ status: "ready", paths: "built" });
  });

  test("bound to a bucket its owner brings does too: files already there are not picked up", async () => {
    const t = tester();
    const { ws, owner } = await newWorkspace(t);
    await bind(t, ws, owner, "owners-own-bucket");
    expect(await treeOf(t, ws)).toMatchObject({ status: "ready", paths: "built" });
  });

  test("that already has tree rows is not called whole", async () => {
    const t = tester();
    const { ws, owner } = await newWorkspace(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("nodes", { workspaceId: ws, path: "inbox", name: "inbox", kind: "folder", observedAt: 1 });
    });
    await bind(t, ws, owner, managedBucketName(ws));
    expect(await treeOf(t, ws)).toBeNull();
  });
});
