/**
 * The binding answer's siblings in one query (`functions/bindingSiblings.ts`, Convex overage cut 2026-12-02): the same
 * answers the six queries it replaced gave, and each read still failing on its own terms.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted:
 *  - `openStorageBinding` answering a failed note-cap read as a failed binding: "a note cap that cannot be read" fails.
 *  - `bindingSiblingsFor` reading the rotation from a row that is not `in_progress`: "the same answers" fails.
 */

import { describe, expect, test, vi } from "vitest";
import type { Id } from "../../_generated/dataModel";
import { internal } from "../../_generated/api";
import { createUser, createWorkspace, gatewayPost, seedStorageBinding, setupTest, type TestConvex } from "../fixtures.helpers";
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
    projection: await t.query(internal.functions.fastSearch.projectionTargetForWorkspace, { workspaceId }),
    meaningTarget: await t.query(internal.functions.meaningSearch.writeTargetForWorkspace, { workspaceId }),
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
  test("the same answers the six queries gave: a plain workspace, then one encrypting with a rotation under way", async () => {
    const t = setupTest();
    const { workspaceId } = await connected(t, "siblings");
    const strip = ({ meaningTarget, ...rest }: Awaited<ReturnType<typeof oneByOne>>) => ({
      ...rest,
      meaningTarget: meaningTarget === null ? null : { indexName: meaningTarget.indexName, state: meaningTarget.state },
    });
    expect(values(await t.query(internal.functions.bindingSiblings.forWorkspace, { workspaceId }))).toEqual(strip(await oneByOne(t, workspaceId)));

    await t.run(async (ctx) => {
      await ctx.db.insert("managedEncryptionWorkspaces", { workspaceId, state: "encrypting", filesDone: 0, runId: 0, updatedAt: Date.now() });
    });
    await t.action(internal.functions.encryptionKeys.openWorkspaceDataKey, { workspaceId, create: true });
    await t.run(async (ctx) => {
      await ctx.db.insert("workspaceKeyRotations", { workspaceId, fromGeneration: "k1", toGeneration: "k2", status: "in_progress", startedAt: 1 } as never);
    });
    const after = values(await t.query(internal.functions.bindingSiblings.forWorkspace, { workspaceId }));
    expect(after).toEqual(strip(await oneByOne(t, workspaceId)));
    expect(after.encryptionMode).toBe("migrating");
    expect(after.rotation).toEqual({ fromGeneration: "k1", toGeneration: "k2" });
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
    } finally {
      spy.mockRestore();
    }
  });
});
