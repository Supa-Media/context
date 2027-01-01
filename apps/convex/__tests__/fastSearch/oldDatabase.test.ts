import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../../_generated/api";
import type { Doc } from "../../_generated/dataModel";
import { storageMoved } from "../../functions/storage";
import { asUser, seedAppSecret, setupTest, type TestConvex } from "../fixtures.helpers";
import { fastSearchActive, fastSearchOptedIn, searchProjectionState } from "../../functions/lib/fastSearch";
import { bindingDoc, bindingRow, context, seedRow, workspaceDoc } from "./fixtures.helpers";

/**
 * The old search databases: nothing makes or fills one any more, and one that exists still holds a copy of a
 * workspace's notes. So the gateway is told of it only while the row says it is this workspace's, and a released one is
 * deleted before its row is forgotten.
 */
describe("whether the gateway is told about a database", () => {
  test("a target needs all four conditions, and any one missing is the same no", () => {
    const workspace = workspaceDoc();
    const provisioned = { status: "ready" as const, databaseId: "db-1" };
    expect(searchProjectionState(workspace, bindingDoc(provisioned))).toBe("ready");
    expect(searchProjectionState(workspace, bindingDoc({ status: "backfilling", databaseId: "db-1" }))).toBe("backfilling");
    expect(searchProjectionState(workspace, null)).toBeNull();
    expect(searchProjectionState(workspace, bindingDoc({ ...provisioned, optedIn: false }))).toBeNull();
    // A kind nobody has named yet fails closed.
    const unknown = { kind: "some-future-kind" } as unknown as Doc<"workspaces">;
    expect(searchProjectionState(unknown, bindingDoc(provisioned))).toBeNull();
    // A row from before databases were ours names another account's.
    expect(searchProjectionState(workspace, bindingDoc({ ...provisioned, generation: undefined }))).toBeNull();
    for (const databaseId of [undefined, ""]) {
      expect(searchProjectionState(workspace, bindingDoc({ status: "ready", databaseId }))).toBeNull();
    }
    for (const status of ["provisioning", "failed", "releasing", "off"] as const) {
      expect(searchProjectionState(workspace, bindingDoc({ status, databaseId: "db-1" }))).toBeNull();
    }
  });
});

describe("the answer old app builds ask for", () => {
  test("is on for a member, with nothing to change, and nothing for a stranger", async () => {
    const t = setupTest();
    const { owner, workspaceId } = await context(t, "old-build");
    const { owner: stranger } = await context(t, "old-build-stranger");
    expect(await asUser(t, owner).query(api.functions.fastSearch.status, { workspaceId })).toEqual({ state: "on", canChange: false });
    await expect(asUser(t, stranger).query(api.functions.fastSearch.status, { workspaceId })).rejects.toThrow();
    await expect(t.query(api.functions.fastSearch.status, { workspaceId })).rejects.toThrow();
  });
});

describe("deleting a released database", () => {
  afterEach(() => vi.unstubAllGlobals());

  async function configured(t: TestConvex) {
    await seedAppSecret(t, "SEARCH_D1_API_TOKEN", "d1_operator_obviously_fake");
    await seedAppSecret(t, "SEARCH_D1_ACCOUNT_ID", "0123456789abcdef0123456789abcdef");
  }

  /** Cloudflare, answering every call with one status and recording what was asked. */
  function cloudflare(status: number) {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: { method?: string }) => {
      asked.push(`${init?.method} ${new URL(url).pathname}`);
      return { ok: status < 400, status, json: async () => ({ success: status < 400, result: null, errors: [] }) };
    });
    return asked;
  }

  const release = (t: TestConvex, workspaceId: Parameters<typeof bindingRow>[1]) =>
    t.action(internal.functions.fastSearchProvision.releaseIndex, { workspaceId });

  test("the database goes first, and then the row", async () => {
    const t = setupTest();
    await configured(t);
    const { workspaceId } = await context(t, "release-ok");
    await seedRow(t, workspaceId, { optedIn: false, status: "releasing" });
    const asked = cloudflare(200);
    expect(await release(t, workspaceId)).toEqual({ released: true });
    expect(asked).toEqual(["DELETE /client/v4/accounts/0123456789abcdef0123456789abcdef/d1/database/db-storage"]);
    expect(await bindingRow(t, workspaceId)).toBeNull();
  });

  test("a database that is already gone is a finished delete", async () => {
    const t = setupTest();
    await configured(t);
    const { workspaceId } = await context(t, "release-gone");
    await seedRow(t, workspaceId, { optedIn: false, status: "releasing" });
    cloudflare(404);
    expect(await release(t, workspaceId)).toEqual({ released: true });
    expect(await bindingRow(t, workspaceId)).toBeNull();
  });

  test("a delete that failed, or cannot be asked for, keeps the row that names the database", async () => {
    const t = setupTest();
    const { workspaceId } = await context(t, "release-fails");
    await seedRow(t, workspaceId, { optedIn: false, status: "releasing" });
    const unasked = cloudflare(200);
    expect(await release(t, workspaceId)).toEqual({ released: false });
    expect(unasked).toEqual([]);
    await configured(t);
    cloudflare(500);
    expect(await release(t, workspaceId)).toEqual({ released: false });
    expect(await bindingRow(t, workspaceId)).toMatchObject({ status: "releasing", databaseId: "db-storage" });
  });

  test("a row nobody released is left alone", async () => {
    const t = setupTest();
    await configured(t);
    const { workspaceId } = await context(t, "release-not-asked");
    await seedRow(t, workspaceId);
    const asked = cloudflare(200);
    expect(await release(t, workspaceId)).toEqual({ released: false });
    expect(await t.mutation(internal.functions.fastSearch.forgetIndex, { workspaceId })).toEqual({ forgotten: false });
    expect(asked).toEqual([]);
    expect(await bindingRow(t, workspaceId)).toMatchObject({ status: "ready", databaseId: "db-storage" });
  });

  test("an owner's off outlives the database", async () => {
    const t = setupTest();
    await configured(t);
    const { workspaceId } = await context(t, "release-off");
    await seedRow(t, workspaceId, { optedIn: false, optedOut: true, status: "releasing" });
    cloudflare(200);
    expect(await release(t, workspaceId)).toEqual({ released: true });
    const row = await bindingRow(t, workspaceId);
    expect(row).toMatchObject({ status: "off", optedOut: true });
    expect(row?.databaseId).toBeUndefined();
  });
});

/**
 * The old database holds a copy of a workspace's notes, so it goes when the storage it was copied from does: a
 * disconnect, or a rebind onto different storage. A rebind onto the same storage is somebody rotating a key, and keeps
 * it.
 */
describe("storage going away takes the projection with it", () => {
  async function bound(t: TestConvex, slug: string, bucket: string) {
    const { owner, workspaceId } = await context(t, slug);
    await seedRow(t, workspaceId);
    await t.run(async (ctx) => {
      await ctx.db.insert("storageBindings", {
        workspaceId,
        provider: "s3",
        endpoint: "https://s3.example.invalid",
        region: "auto",
        bucket,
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
    return { owner, workspaceId };
  }

  test("disconnecting storage releases the database, and keeps the row until it is gone", async () => {
    const t = setupTest();
    const { owner, workspaceId } = await bound(t, "disc-ctx", "their-bucket");

    expect(
      await asUser(t, owner).mutation(api.functions.storage.disconnectStorage, {
        workspaceId,
      }),
    ).toEqual({ disconnected: true });

    const row = await bindingRow(t, workspaceId);
    // Marked, not deleted — a row removed here is a database nothing can find to delete.
    expect(row).not.toBeNull();
    expect(row?.optedIn).toBe(false);
    expect(row?.status).toBe("releasing");
    expect(row?.databaseId).toBe("db-storage");
  });

  test("...and it serves nothing from the moment the credential is gone", async () => {
    const t = setupTest();
    const { owner, workspaceId } = await bound(t, "disc-serve", "their-bucket");
    await asUser(t, owner).mutation(api.functions.storage.disconnectStorage, {
      workspaceId,
    });
    const row = await bindingRow(t, workspaceId);
    expect(fastSearchOptedIn(row)).toBe(false);
    expect(fastSearchActive(workspaceDoc(), row)).toBe(false);
  });

  test("rebinding onto a different bucket releases it too", async () => {
    const t = setupTest();
    const { owner, workspaceId } = await bound(t, "rebind-away", "old-bucket");

    await t.mutation(internal.functions.storage.applyBinding, {
      actorUserId: owner,
      workspaceId,
      provider: "s3",
      endpoint: "https://s3.example.invalid",
      region: "auto",
      bucket: "a-different-bucket",
      accessKeyId: "AKIAEXAMPLEEXAMPLE01",
      encryptedSecretAccessKey: "not-a-real-envelope",
      forcePathStyle: true,
    });

    const row = await bindingRow(t, workspaceId);
    expect(row?.optedIn).toBe(false);
    expect(row?.status).toBe("releasing");
  });

  test("...but repairing the credential on the same bucket keeps it", async () => {
    // Its older replay lines may not have been copied into the workspace's own object yet.
    const t = setupTest();
    const { owner, workspaceId } = await bound(t, "rebind-repair", "same-bucket");

    await t.mutation(internal.functions.storage.applyBinding, {
      actorUserId: owner,
      workspaceId,
      provider: "s3",
      endpoint: "https://s3.example.invalid",
      region: "auto",
      bucket: "same-bucket",
      accessKeyId: "AKIAEXAMPLEEXAMPLE99",
      encryptedSecretAccessKey: "a-rotated-envelope",
      forcePathStyle: true,
    });

    const row = await bindingRow(t, workspaceId);
    expect(row?.optedIn).toBe(true);
    expect(row?.status).toBe("ready");
    expect(row?.databaseId).toBe("db-storage");
  });

  test("...and the same bucket under a different prefix is a different place", async () => {
    // A rootPrefix is part of every key, so the same bucket under another one
    // holds a different context's worth of notes.
    const t = setupTest();
    const { owner, workspaceId } = await bound(t, "rebind-prefix", "same-bucket");

    await t.mutation(internal.functions.storage.applyBinding, {
      actorUserId: owner,
      workspaceId,
      provider: "s3",
      endpoint: "https://s3.example.invalid",
      region: "auto",
      bucket: "same-bucket",
      rootPrefix: "somewhere-else/",
      accessKeyId: "AKIAEXAMPLEEXAMPLE01",
      encryptedSecretAccessKey: "not-a-real-envelope",
      forcePathStyle: true,
    });

    expect((await bindingRow(t, workspaceId))?.status).toBe("releasing");
  });

  test("the address is what moved, never the credential", () => {
    const here = { provider: "s3", endpoint: "https://s3.example.invalid", bucket: "b" };
    expect(storageMoved(here, { ...here })).toBe(false);
    expect(storageMoved(here, { ...here, bucket: "c" })).toBe(true);
    expect(storageMoved(here, { ...here, rootPrefix: "sub/" })).toBe(true);
    // A first connect has nothing to have moved from.
    expect(storageMoved(null, here)).toBe(false);
    // A row that exists and names nowhere is a move: nobody can say the notes stayed put, and keeping the database
    // would keep one bucket's text beside another's.
    expect(storageMoved({ provider: "s3" }, here)).toBe(true);
  });

  test("disconnecting a context with no index is an ordinary disconnect", async () => {
    const t = setupTest();
    const { owner, workspaceId } = await context(t, "disc-none");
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
    expect(await bindingRow(t, workspaceId)).toBeNull();
  });
});

describe("carrying out the old replay lines", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const waits = (t: TestConvex) => t.query(internal.functions.workspaceObjectsMoveRows.toMove, { now: Date.now(), history: true });
  const jobs = (t: TestConvex) =>
    t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.name.endsWith("releaseIndex")).map((job) => job.args[0]));

  /** The gateway's door, answering each call with the next reply; an unlisted one is down. */
  function gateway(replies: boolean[]) {
    const asked: { path: string; databaseId: unknown; ticket: boolean }[] = [];
    vi.stubEnv("STORAGE_MOVER_ORIGIN", "https://gateway.test");
    vi.stubEnv("GATEWAY_SECRET", "a-gateway-secret-for-tests");
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { searchIndex?: { databaseId?: string } };
      asked.push({ path: new URL(url).pathname, databaseId: body.searchIndex?.databaseId, ticket: new Headers(init.headers).has("x-search-ticket") });
      const done = replies[asked.length - 1];
      return done === undefined ? Response.json({ ok: false }, { status: 502 }) : Response.json({ ok: true, done });
    });
    return asked;
  }

  test("the hourly sweep asks for each workspace until the gateway says none are left, and deletes nothing", async () => {
    const t = setupTest();
    await seedAppSecret(t, "SEARCH_D1_API_TOKEN", "d1_operator_obviously_fake");
    await seedAppSecret(t, "SEARCH_D1_ACCOUNT_ID", "0123456789abcdef0123456789abcdef");
    const { workspaceId } = await context(t, "old-lines");
    await seedRow(t, workspaceId);
    const { workspaceId: released } = await context(t, "old-lines-released");
    await seedRow(t, released, { optedIn: false, status: "releasing" });
    const { workspaceId: failed } = await context(t, "old-lines-failed");
    await seedRow(t, failed, { status: "failed" });
    const asked = gateway([false, true]);
    await t.action(internal.functions.workspaceObjectsMove.sweep, {});
    expect(await jobs(t)).toEqual([{ workspaceId, history: true }, { workspaceId: failed, history: true }]);

    expect(await t.action(internal.functions.fastSearchProvision.releaseIndex, { workspaceId, history: true })).toEqual({ released: false });
    const call = { path: "/internal/search-store/history-copy", databaseId: "db-storage", ticket: true };
    expect(asked).toEqual([call, call]);
    expect(await bindingRow(t, workspaceId)).toMatchObject({ status: "ready", databaseId: "db-storage", historyCopiedAt: expect.any(Number) });
    expect(await waits(t)).toEqual([failed]);
  });

  test("a gateway that does not do it leaves the workspace to the next sweep", async () => {
    const t = setupTest();
    await seedAppSecret(t, "SEARCH_D1_API_TOKEN", "d1_operator_obviously_fake");
    await seedAppSecret(t, "SEARCH_D1_ACCOUNT_ID", "0123456789abcdef0123456789abcdef");
    const { workspaceId } = await context(t, "old-lines-down");
    await seedRow(t, workspaceId);
    gateway([]);
    await t.action(internal.functions.fastSearchProvision.releaseIndex, { workspaceId, history: true });
    expect(await waits(t)).toEqual([workspaceId]);
  });
});
