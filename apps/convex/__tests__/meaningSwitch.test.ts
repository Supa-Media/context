/**
 * The owner's switch for search by meaning, and what a storage disconnect or a
 * deleted workspace leaves behind. The gateway's own index answers searches;
 * these rows hold the owner's choice and the name of an old Vectorize index
 * until it is deleted.
 *
 * Sabotage:
 *   `forgetMeaningIndexHandler` deleting an opted-out row: "off deletes the index and keeps the row" fails
 *   the storage release forgetting `optedOut`: "a storage disconnect keeps an owner's off" fails
 *   `set` checking `editor` instead of `owner`: "only the owner can switch it" fails
 */

import { afterEach, describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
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

const forget = (t: TestConvex, workspaceId: Id<"workspaces">) =>
  t.mutation(internal.functions.meaningSearch.forgetIndex, { workspaceId });

describe("the owner's switch", () => {
  test("off deletes the index and keeps the row, so it stays off; on is remembered", async () => {
    const t = deployment();
    const { owner, workspaceId } = await workspace(t, "switch");
    await seedRow(t, workspaceId, { status: "ready", notesIndexed: 12 });

    const off = await asUser(t, owner).mutation(api.functions.meaningSearch.set, { workspaceId, on: false });
    expect(off.state).toBe("off");
    expect((await row(t, workspaceId))?.status).toBe("releasing");

    // Cloudflare confirmed the delete.
    await forget(t, workspaceId);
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
  test("deleting a workspace releases its index", async () => {
    const t = deployment();
    const owner = await createUser(t, "teardown@example.invalid");
    const workspaceId = await createWorkspace(t, owner, "teardown", { kind: "shared" });
    await seedRow(t, workspaceId, { status: "ready" });
    await asUser(t, owner).mutation(api.functions.account.deleteWorkspace, { workspaceId, confirmSlug: "teardown" });
    expect(await row(t, workspaceId)).toMatchObject({ status: "releasing", enabled: false });
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.some((job) => job.name.includes("releaseMeaningIndex"))).toBe(true);
  });

  test("a storage disconnect releases the index", async () => {
    const t = deployment();
    const { workspaceId } = await workspace(t, "unplugged");
    await seedRow(t, workspaceId, { status: "ready" });
    await t.mutation(internal.functions.fastSearch.releaseForStorage, { workspaceId });
    expect((await row(t, workspaceId))?.status).toBe("releasing");
    await forget(t, workspaceId);
    expect(await row(t, workspaceId)).toBeNull();
  });

  test("a storage disconnect keeps an owner's off", async () => {
    const t = deployment();
    const { workspaceId } = await workspace(t, "disconnect-off");
    await seedRow(t, workspaceId, { status: "releasing", enabled: false, optedOut: true });
    await t.mutation(internal.functions.fastSearch.releaseForStorage, { workspaceId });
    await forget(t, workspaceId);
    expect((await row(t, workspaceId))?.status).toBe("off");
  });

  test("a deleted workspace keeps nothing, even an owner's off", async () => {
    const t = deployment();
    const { workspaceId } = await workspace(t, "deleted");
    await seedRow(t, workspaceId, { status: "releasing", enabled: false, optedOut: true });
    await t.mutation(internal.functions.meaningSearch.disable, { workspaceId });
    await forget(t, workspaceId);
    expect(await row(t, workspaceId)).toBeNull();
  });
});
