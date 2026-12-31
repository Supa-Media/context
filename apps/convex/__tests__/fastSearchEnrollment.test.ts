/**
 * How an old keyword search index gets created and switched off.
 *
 * The 15-minute sweep used to enroll every storage-bound workspace into the
 * D1 projection automatically ("fast search for all", 2026-10-08). That
 * auto-enrollment is retired (SUPA-93, 2026-12-31): new workspaces are not
 * enrolled by a background job, and an owner's `off` stays off. Existing rows
 * still recover through the same sweep, which is covered in
 * `searchBackfillTrigger.test.ts` and `fastSearchRestart.test.ts`.
 *
 * Sabotage record (temporary local edits, reverted):
 *   restore the rollout call in `sweepStalledBackfills`
 *     → "a storage-bound workspace is not enrolled automatically" fails
 *   `releaseForStorage` ignoring `optedOut`
 *     → "a storage disconnect keeps an owner's off" fails
 */

import { afterEach, describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { FAST_SEARCH_GENERATION } from "../functions/lib/fastSearch";
import {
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
        .query("searchIndexes")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .unique(),
  );

async function seedRow(
  t: TestConvex,
  workspaceId: Id<"workspaces">,
  fields: Partial<Doc<"searchIndexes">> = {},
) {
  await t.run(async (ctx) => {
    await ctx.db.insert("searchIndexes", {
      workspaceId,
      generation: FAST_SEARCH_GENERATION,
      optedIn: true,
      optedInAt: 1,
      status: "ready",
      databaseId: `db-${workspaceId}`,
      createdAt: 1,
      updatedAt: Date.now(),
      ...fields,
    });
  });
}

const sweep = (t: TestConvex) => t.mutation(internal.functions.fastSearch.sweepStalledBackfills, {});
const forget = (t: TestConvex, workspaceId: Id<"workspaces">) =>
  t.mutation(internal.functions.fastSearch.forgetIndex, { workspaceId });

test("a current search index skips background account lookups", async () => {
  const t = deployment();
  const { workspaceId } = await workspace(t, "already-indexed");
  await seedRow(t, workspaceId, { prunedAt: Date.now() });
  expect(await sweep(t)).toEqual({ started: 0 });
});

describe("no automatic enrollment", () => {
  test("a storage-bound workspace is not enrolled automatically", async () => {
    const t = deployment();
    const { workspaceId } = await workspace(t, "not-enrolled");

    expect(await sweep(t)).toEqual({ started: 0 });
    expect(await row(t, workspaceId)).toBeNull();
  });

  test("an owner's off is left alone", async () => {
    const t = deployment();
    const { workspaceId } = await workspace(t, "stayed-off");
    await seedRow(t, workspaceId, {
      optedIn: false,
      optedOut: true,
      optedInAt: 1,
      status: "off",
      databaseId: undefined,
    });

    for (let lap = 0; lap < 3; lap += 1) await sweep(t);
    const kept = await row(t, workspaceId);
    expect(kept?.status).toBe("off");
    expect(kept?.optedIn).toBe(false);
    expect(kept?.optedOut).toBe(true);
  });
});

describe("the owner's switch", () => {
  test("off deletes the database and keeps the row; the sweep does not turn it back on", async () => {
    const t = deployment();
    const { owner, workspaceId } = await workspace(t, "switch");
    await seedRow(t, workspaceId, { status: "ready", notesIndexed: 12, notesPending: 0 });

    await asUser(t, owner).mutation(api.functions.fastSearch.disable, { workspaceId });
    expect((await row(t, workspaceId))?.status).toBe("releasing");

    // Cloudflare confirmed the delete.
    await forget(t, workspaceId);
    const kept = await row(t, workspaceId);
    expect(kept?.status).toBe("off");
    expect(kept?.databaseId).toBeUndefined();
    expect(kept?.notesIndexed).toBeUndefined();

    await sweep(t);
    const after = await row(t, workspaceId);
    expect(after?.status).toBe("off");
    expect(after?.optedIn).toBe(false);
  });

  test("a storage disconnect keeps an owner's off, and drops a row Context made", async () => {
    const t = deployment();
    const declined = await workspace(t, "declined-storage");
    await asUser(t, declined.owner).mutation(api.functions.fastSearch.disable, {
      workspaceId: declined.workspaceId,
    });
    await t.mutation(internal.functions.fastSearch.releaseForStorage, { workspaceId: declined.workspaceId });
    expect((await row(t, declined.workspaceId))?.status).toBe("off");

    const auto = await workspace(t, "auto-storage");
    await seedRow(t, auto.workspaceId, { status: "provisioning", databaseId: undefined });
    await t.mutation(internal.functions.fastSearch.releaseForStorage, { workspaceId: auto.workspaceId });
    // Nothing was created yet, so the row goes; no sweep brings it back.
    expect(await row(t, auto.workspaceId)).toBeNull();
    await sweep(t);
    expect(await row(t, auto.workspaceId)).toBeNull();
  });

  test("a storage release of a built index ends with no row", async () => {
    const t = deployment();
    const { workspaceId } = await workspace(t, "built-storage");
    await seedRow(t, workspaceId, { status: "ready" });
    await t.mutation(internal.functions.fastSearch.releaseForStorage, { workspaceId });
    expect((await row(t, workspaceId))?.status).toBe("releasing");
    await forget(t, workspaceId);
    expect(await row(t, workspaceId)).toBeNull();
    await sweep(t);
    expect(await row(t, workspaceId)).toBeNull();
  });
});
