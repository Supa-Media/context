/**
 * The owner's switch for search by meaning, and what a storage disconnect or a
 * deleted workspace leaves behind. The gateway's own index answers searches;
 * these rows hold the owner's choice.
 *
 * Sabotage:
 *   `applyBinding` not asking, or asking on every bind: "other storage forgets the switch" or "a repaired key" fails
 *   the storage change forgetting `optedOut`: "a storage disconnect keeps an owner's off" fails
 *   `set` checking `editor` instead of `owner`: "only the owner can switch it" fails
 */

import { afterEach, describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import { storageMoved } from "../functions/storage";
import type { Doc, Id } from "../_generated/dataModel";
import {
  addMember,
  asUser,
  createUser,
  createWorkspace,
  seedStorageBinding,
  setupTest,
  type TestConvex,
} from "./fixtures.helpers";

const deployments: TestConvex[] = [];

afterEach(async () => {
  for (const t of deployments.splice(0)) {
    await t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) {
        if (job.state.kind === "pending") await ctx.scheduler.cancel(job._id);
      }
    });
  }
});

function deployment() {
  const t = setupTest();
  deployments.push(t);
  return t;
}

/** A workspace with its own owner (createWorkspace is rate-limited per owner), bound or not. */
async function workspace(t: TestConvex, slug: string, bound = true) {
  const owner = await createUser(t, `${slug}@example.invalid`);
  const workspaceId = await createWorkspace(t, owner, slug);
  if (bound) await seedStorageBinding(t, { workspaceId, boundBy: owner });
  return { owner, workspaceId };
}

const row = (t: TestConvex, workspaceId: Id<"workspaces">) =>
  t.run(
    async (ctx) =>
      await ctx.db
        .query("meaningIndexes")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .unique(),
  );

/** A row in `status`, as if an index had been set up for `workspaceId`. */
async function seedRow(
  t: TestConvex,
  workspaceId: Id<"workspaces">,
  fields: Partial<Doc<"meaningIndexes">> = {},
) {
  await t.run(async (ctx) => {
    await ctx.db.insert("meaningIndexes", {
      workspaceId,
      enabled: true,
      enabledAt: 1,
      status: "ready",
      indexName: `context-meaning-${workspaceId}`,
      createdAt: 1,
      updatedAt: Date.now(),
      ...fields,
    });
  });
}

describe("the answer old app builds ask for", () => {
  test("is on for a member, with nothing to change, and nothing for a stranger", async () => {
    const t = setupTest();
    const { owner, workspaceId } = await workspace(t, "old-build", false);
    const { owner: stranger } = await workspace(t, "old-build-stranger", false);
    expect(await asUser(t, owner).query(api.functions.fastSearch.status, { workspaceId })).toEqual({ state: "on", canChange: false });
    await expect(asUser(t, stranger).query(api.functions.fastSearch.status, { workspaceId })).rejects.toThrow();
    await expect(t.query(api.functions.fastSearch.status, { workspaceId })).rejects.toThrow();
  });
});

describe("the owner's switch", () => {
  test("off keeps the row, so it stays off; on is remembered", async () => {
    const t = deployment();
    const { owner, workspaceId } = await workspace(t, "switch");
    await seedRow(t, workspaceId, { status: "ready", notesIndexed: 12 });

    const off = await asUser(t, owner).mutation(api.functions.meaningSearch.set, { workspaceId, on: false });
    expect(off.state).toBe("off");
    const kept = await row(t, workspaceId);
    expect(kept?.status).toBe("off");
    expect(kept?.indexName).toBeUndefined();
    expect(kept?.notesIndexed).toBeUndefined();

    const on = await asUser(t, owner).mutation(api.functions.meaningSearch.set, { workspaceId, on: true });
    expect(on.state).toBe("on");
    const back = await row(t, workspaceId);
    expect(back?.enabled).toBe(true);
    expect(back?.optedOut).toBeUndefined();
    expect(back?.enabledBy).toBe(owner);
  });

  test("only the owner can switch it, and only the owner sees the counts", async () => {
    const t = deployment();
    const { workspaceId } = await workspace(t, "roles");
    await seedRow(t, workspaceId, { status: "ready", notesIndexed: 40, notesPending: 2 });
    const editor = await createUser(t, "editor@example.invalid");
    await addMember(t, workspaceId, editor, "editor");

    await expect(
      asUser(t, editor).mutation(api.functions.meaningSearch.set, { workspaceId, on: false }),
    ).rejects.toThrow();
    expect((await row(t, workspaceId))?.enabled).toBe(true);

    const seen = await asUser(t, editor).query(api.functions.meaningSearch.status, { workspaceId });
    expect(seen).toEqual({ state: "on", canChange: false, notesIndexed: undefined, notesPending: undefined });
  });

  test("a workspace with no row reads as off", async () => {
    const t = deployment();
    const { owner, workspaceId } = await workspace(t, "not-yet");
    const seen = await asUser(t, owner).query(api.functions.meaningSearch.status, { workspaceId });
    expect(seen.state).toBe("off");
    expect(seen.canChange).toBe(true);
  });
});

describe("what storage and deletion leave behind", () => {
  test("a storage disconnect forgets the switch when it was on", async () => {
    const t = deployment();
    const { owner, workspaceId } = await workspace(t, "unplugged");
    await seedRow(t, workspaceId, { status: "ready" });
    await asUser(t, owner).mutation(api.functions.storage.disconnectStorage, { workspaceId });
    expect(await row(t, workspaceId)).toBeNull();
  });

  test("a storage disconnect keeps an owner's off", async () => {
    const t = deployment();
    const { owner, workspaceId } = await workspace(t, "disconnect-off");
    await seedRow(t, workspaceId, { status: "releasing", enabled: false, optedOut: true });
    await asUser(t, owner).mutation(api.functions.storage.disconnectStorage, { workspaceId });
    expect((await row(t, workspaceId))?.status).toBe("off");
  });

  test("a deleted workspace keeps nothing, even an owner's off", async () => {
    const t = deployment();
    const owner = await createUser(t, "teardown@example.invalid");
    const workspaceId = await createWorkspace(t, owner, "teardown", { kind: "shared" });
    await seedRow(t, workspaceId, { status: "releasing", enabled: false, optedOut: true });
    await asUser(t, owner).mutation(api.functions.account.deleteWorkspace, { workspaceId, confirmSlug: "teardown" });
    expect(await row(t, workspaceId)).toBeNull();
  });

  test("the address is what moved, never the credential", () => {
    const here = { provider: "s3", endpoint: "https://s3.example.invalid", bucket: "b" };
    expect(storageMoved(here, { ...here })).toBe(false);
    expect(storageMoved(here, { ...here, bucket: "c" })).toBe(true);
    expect(storageMoved(here, { ...here, rootPrefix: "sub/" })).toBe(true);
    // A first connect has nothing to have moved from.
    expect(storageMoved(null, here)).toBe(false);
    // A row that exists and names nowhere is a move: nobody can say the notes stayed put.
    expect(storageMoved({ provider: "s3" }, here)).toBe(true);
  });

  describe("connecting storage again", () => {
    const HERE = { provider: "s3" as const, endpoint: "https://s3.example.invalid", region: "auto", bucket: "their-bucket", forcePathStyle: true };
    async function bound(slug: string, fields: Partial<Doc<"meaningIndexes">> = {}) {
      const t = deployment();
      const { owner, workspaceId } = await workspace(t, slug, false);
      await t.run(async (ctx) => {
        await ctx.db.insert("storageBindings", {
          ...HERE,
          workspaceId,
          capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
          status: "connected",
          boundBy: owner,
          createdAt: 1,
          updatedAt: 1,
        });
      });
      await seedRow(t, workspaceId, fields);
      const bind = (change: { bucket?: string; rootPrefix?: string }) =>
        t.mutation(internal.functions.storage.applyBinding, {
          ...HERE,
          ...change,
          actorUserId: owner,
          workspaceId,
          accessKeyId: "AKIAEXAMPLEEXAMPLE01",
          encryptedSecretAccessKey: "not-a-real-envelope",
        });
      return { bind, kept: () => row(t, workspaceId) };
    }

    test("other storage forgets the switch when it was on", async () => {
      const bucket = await bound("rebind-away");
      await bucket.bind({ bucket: "another-bucket" });
      expect(await bucket.kept()).toBeNull();
      const prefix = await bound("rebind-prefix");
      await prefix.bind({ rootPrefix: "somewhere-else/" });
      expect(await prefix.kept()).toBeNull();
    });

    test("other storage keeps an owner's off", async () => {
      const { bind, kept } = await bound("rebind-off", { enabled: false, optedOut: true, status: "off" });
      await bind({ bucket: "another-bucket" });
      expect(await kept()).toMatchObject({ enabled: false, optedOut: true, status: "off" });
    });

    test("a repaired key on the same bucket leaves it alone", async () => {
      const { bind, kept } = await bound("rebind-repair");
      await bind({});
      expect(await kept()).toMatchObject({ enabled: true, status: "ready" });
    });
  });

  test("disconnecting a context with no switch is an ordinary disconnect", async () => {
    const t = setupTest();
    const { owner, workspaceId } = await workspace(t, "disc-none", false);
    await t.run(async (ctx) => {
      await ctx.db.insert("storageBindings", {
        workspaceId,
        provider: "s3",
        endpoint: "https://s3.example.invalid",
        region: "auto",
        bucket: "plain",
        forcePathStyle: true,
        capabilities: {
          conditionalWrite: true,
          conditionalCreate: true,
          conditionalDelete: true,
        },
        status: "connected",
        boundBy: owner,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });
    expect(
      await asUser(t, owner).mutation(api.functions.storage.disconnectStorage, {
        workspaceId,
      }),
    ).toEqual({ disconnected: true });
    expect(await row(t, workspaceId)).toBeNull();
  });
});
