/**
 * The binding answer's siblings in one query (`functions/bindingSiblings.ts`, Convex overage cut 2026-12-02): the same
 * answers a query for each gives, and each read still failing on its own terms.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted:
 *  - `openStorageBinding` answering a failed note-cap read as a failed binding: "a note cap that cannot be read" fails.
 *  - `bindingSiblingsFor` reading the rotation from a row that is not `in_progress`: "the same answers" fails.
 *  - `unsure` dropped from `openStorageBinding`: "a note cap that cannot be read" fails (the object would keep the guess).
 */

import { describe, expect, test, vi } from "vitest";
import type { Id } from "../../_generated/dataModel";
import { internal } from "../../_generated/api";
import { createUser, createWorkspace, gatewayPost, seedAppSecret, seedStorageBinding, setupTest, type TestConvex } from "../fixtures.helpers";
import { managedBucketName } from "../../functions/lib/managedStorage";
import { CLIENT_A, bodyOf, registerClient, seedConnectedClient, token } from "./fixtures.helpers";

async function connected(t: TestConvex, slug: string) {
  const user = await createUser(t, `${slug}@example.invalid`);
  const workspaceId = (await createWorkspace(t, user, slug)) as Id<"workspaces">;
  await seedStorageBinding(t, { workspaceId, boundBy: user, bucket: managedBucketName(workspaceId) });
  await registerClient(t, CLIENT_A);
  const accessToken = token(`${slug}_owner`);
  await seedConnectedClient(t, { workspaceId, userId: user, clientId: CLIENT_A, accessToken });
  return { workspaceId, accessToken };
}

async function oneByOne(t: TestConvex, workspaceId: Id<"workspaces">) {
  const rotation = await t.query(internal.functions.encryptionKeys.getActiveWorkspaceKeyRotation, { workspaceId });
  return {
    meaningOn: await t.query(internal.functions.meaningSearch.meaningOnForWorkspace, { workspaceId }),
    rotation: rotation === null ? null : { fromGeneration: rotation.fromGeneration, toGeneration: rotation.toGeneration },
    noteCap: await t.query(internal.functions.billing.noteCap, { workspaceId }),
    encryptionMode: await t.query(internal.functions.managedEncryption.gatewayMode, { workspaceId }),
  };
}

function values(read: Record<string, { ok: boolean; value?: unknown }>) {
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(read)) {
    expect(entry.ok, key).toBe(true);
    out[key] = entry.value;
  }
  return out;
}

describe("the binding answer's siblings, in one query", () => {
  test("the same answers a query each gives: a plain workspace, then one encrypting with a rotation under way", async () => {
    const t = setupTest();
    const { workspaceId } = await connected(t, "siblings");
    expect(values(await t.query(internal.functions.bindingSiblings.forWorkspace, { workspaceId }))).toEqual(await oneByOne(t, workspaceId));

    await t.run(async (ctx) => {
      await ctx.db.insert("managedEncryptionWorkspaces", { workspaceId, state: "encrypting", filesDone: 0, runId: 0, updatedAt: Date.now() });
    });
    await t.action(internal.functions.encryptionKeys.openWorkspaceDataKey, { workspaceId, create: true });
    await t.run(async (ctx) => {
      await ctx.db.insert("workspaceKeyRotations", { workspaceId, fromGeneration: "k1", toGeneration: "k2", status: "in_progress", startedAt: 1 } as never);
    });
    const after = values(await t.query(internal.functions.bindingSiblings.forWorkspace, { workspaceId }));
    expect(after).toEqual(await oneByOne(t, workspaceId));
    expect(after.encryptionMode).toBe("migrating");
    expect(after.rotation).toEqual({ fromGeneration: "k1", toGeneration: "k2" });
  });

  test("an old search database is never named to the gateway, nor the platform's token for it sent", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await connected(t, "old-database");
    await seedAppSecret(t, "SEARCH_D1_API_TOKEN", "d1_operator_obviously_fake");
    await seedAppSecret(t, "SEARCH_D1_ACCOUNT_ID", "0123456789abcdef0123456789abcdef");
    await t.run((ctx) => ctx.db.insert("searchIndexes", {
      workspaceId, generation: "premium-v1", optedIn: true, optedInAt: 1, status: "ready",
      databaseId: "db-storage", createdAt: 1, updatedAt: 1,
    }));
    const text = await (await gatewayPost(t, "/gateway/binding", { accessToken, expectedWorkspaceId: workspaceId })).text();
    expect(JSON.parse(text).binding).toBeTruthy();
    for (const kept of ["searchIndex", "db-storage", "d1_operator_obviously_fake", "0123456789abcdef"]) expect(text).not.toContain(kept);
  });

  test("a note cap that cannot be read is no cap, and the binding still opens", async () => {
    const t = setupTest();
    const { accessToken } = await connected(t, "capless");
    const billing = await import("../../functions/lib/billing/freeManaged");
    const spy = vi.spyOn(billing, "noteCapForWorkspace").mockRejectedValue(new Error("down"));
    try {
      const body = await bodyOf(await gatewayPost(t, "/gateway/binding", { accessToken, expectedWorkspaceId: null }));
      expect(body.binding).toBeTruthy();
      expect(body.noteCap).toBeUndefined();
      // Said, so the workspace's object never keeps "no cap" for the next day.
      expect(body.unsure).toBe(true);
    } finally {
      spy.mockRestore();
    }
    const read = await bodyOf(await gatewayPost(t, "/gateway/binding", { accessToken, expectedWorkspaceId: null }));
    expect(read.binding).toBeTruthy();
    expect(read).not.toHaveProperty("unsure");
  });
});
