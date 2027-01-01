/**
 * SCAFFOLDING INTO A SEALED BUCKET — the layout a person picks is written
 * through the same encryption every reader uses.
 *
 * A managed workspace is enrolled when its bucket is bound, and an empty
 * bucket reaches `encrypted` in one walk. The layout is chosen later, so the
 * scaffolder is a writer that arrives *after* the mode is set — and it builds
 * its own store rather than the gateway's. Written plain, its `index.md` and
 * `privacy.md` are refused on every read that follows, and the walk does not
 * come back for them.
 *
 * The probe keeps the bare store deliberately: it writes and deletes its own
 * object under `.context/probes/` with that same store, and nothing reads a
 * probe object through the gateway.
 *
 * ## Sabotage record
 *
 * Applied as local edits, suite re-run, failing tests counted.
 *
 *   scaffold store built without `managedEncryption`                 1
 *   `probeCapabilities` returning before the encryption wrapper      1
 *   the option passed for a workspace with no encryption row         1
 *   no `afterPlainWrites` once a plain layout has landed             1
 */

import type { Id } from "../_generated/dataModel";
import { describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { PRIVACY_KEY } from "../functions/lib/privacy";
import { asUser, drainScheduled, type TestConvex } from "./fixtures.helpers";
import { ADMIN, bindManaged, isSealed, resetAfterEach, row } from "./managedEncryption.helpers";
import { setupWorld } from "./keyedFixture.onboard.helpers";
import { ADMIN_EMAILS_ENV_VAR } from "../functions/lib/admin";
import { managedBucketName } from "../functions/lib/managedStorage";
import { readNoteAs } from "./readNoteAs.helpers";
import { memoryS3 } from "./storeStub.helpers";

resetAfterEach();

const PARA = { template: "para" as const, folders: [], kind: "personal" as const };

/** A managed workspace with an empty bucket and its object open: where a new one is before its layout is written. */
async function emptyManaged() {
  process.env[ADMIN_EMAILS_ENV_VAR] = ADMIN;
  const w = await setupWorld((workspaceId) => memoryS3(managedBucketName(workspaceId)), { email: ADMIN });
  await bindManaged(w.t, w.workspaceId, w.owner);
  await w.t.run(async (ctx) => {
    const record = await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", w.workspaceId)).unique();
    const opened = { home: "object" as const, since: Date.now(), backfilledAt: Date.now() };
    await (record === null ? ctx.db.insert("workspaceObjectHomes", { workspaceId: w.workspaceId, ...opened }) : ctx.db.patch(record._id, opened));
  });
  await w.t.action(internal.functions.workspaceObjectsMove.advance, { workspaceId: w.workspaceId });
  return { ...w, staff: w.owner, ours: w.workspaceId };
}

/** Run what is queued with no gateway to hand the encryption walk to, so Convex walks the bucket itself. */
async function walked(t: TestConvex, again?: { workspaceId: Id<"workspaces">; runId: number }) {
  const origin = process.env.STORAGE_MOVER_ORIGIN!;
  vi.stubEnv("STORAGE_MOVER_ORIGIN", "");
  // A page already handed to the gateway, which answers none here, would be tried again minutes later.
  if (again !== undefined) await t.action(internal.functions.managedEncryption.runWalk, again);
  await drainScheduled(t, { except: "workspaceObjectBinding" });
  vi.stubEnv("STORAGE_MOVER_ORIGIN", origin);
}

/** Everything the scaffolder wrote, which is every key that is not a probe. */
function scaffolded(backend: { objects: Map<string, unknown> }): string[] {
  return [...backend.objects.keys()].filter((key) => !key.startsWith(".context/probes/"));
}

describe("a layout applied to a sealed bucket", () => {
  test("is written sealed, and reads back through the product", async () => {
    const { t, staff, ours, backend, keyAt } = await emptyManaged();
    await asUser(t, staff).mutation(api.functions.managedEncryption.startRollout, { scope: "ours" });
    await walked(t);
    expect(await row(t, ours)).toMatchObject({ state: "encrypted" });

    // The bucket a newly provisioned workspace starts with: empty, and already
    // through the walk, because a walk over nothing finishes in one pass.

    await t.action(internal.functions.provisioning.verifyStorageBinding, {
      workspaceId: ours,
      actorUserId: staff,
      structure: PARA,
    });

    const written = scaffolded(backend);
    // No access file: the layout's access is on the rows. What lands is the index note and the folder notes.
    expect(written).not.toContain(PRIVACY_KEY);
    expect(written.length).toBeGreaterThan(1);
    // The layout's index note lands at its id key, named by its row.
    expect(written).toContain(keyAt("index.md"));
    for (const key of written) {
      expect(isSealed(backend.bytesOf(key)), `${key} was written in the clear`).toBe(true);
    }

    const note = await readNoteAs(asUser(t, staff), {
      workspaceId: ours,
      path: "index.md",
    });
    expect(note.text.length).toBeGreaterThan(0);
  });

  test("a walk that finishes while the layout is laid plain walks again, and seals it", async () => {
    // @segunawe, 2026-10-14: the layout began while the row was `waiting`, so
    // its store wrote plain; the walk ran over the new bucket at the same
    // moment and was `encrypted` before the last files landed.
    const { t, staff, ours, backend } = await emptyManaged();
    await t.run(async (ctx) => {
      await ctx.db.insert("managedEncryptionRollout", { state: "running", scope: "ours", acceptsNew: false, updatedAt: Date.now() });
      await ctx.db.insert("managedEncryptionWorkspaces", { workspaceId: ours, state: "waiting", filesDone: 0, runId: 0, updatedAt: Date.now() });
    });
    let raced = false;
    const reach = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: URL | RequestInfo, init?: RequestInit) => {
      const response = await reach(input, init);
      const url = String(input instanceof Request ? input.url : input);
      // The first layout write that lands. A probe object under `.context/probes/` does not count.
      if (!raced && init?.method === "PUT" && url.includes("/notes/")) {
        raced = true;
        // The walk, elsewhere, reaching `encrypted` between two layout writes.
        await t.run(async (ctx) => {
          const walked = await ctx.db
            .query("managedEncryptionWorkspaces")
            .withIndex("by_workspace", (q) => q.eq("workspaceId", ours))
            .unique();
          await ctx.db.patch(walked!._id, { state: "encrypted", completedAt: Date.now() });
        });
      }
      return response;
    });

    await t.action(internal.functions.provisioning.verifyStorageBinding, {
      workspaceId: ours,
      actorUserId: staff,
      structure: PARA,
    });
    expect(raced).toBe(true);
    // Walked again under a new run (it may already be under way).
    expect((await row(t, ours))!.runId).toBe(1);
    vi.stubGlobal("fetch", reach);
    await walked(t, { workspaceId: ours, runId: 1 });

    expect(await row(t, ours)).toMatchObject({ state: "encrypted" });
    const written = scaffolded(backend);
    expect(written.length).toBeGreaterThan(2);
    for (const key of written) expect(isSealed(backend.bytesOf(key)), `${key} was left in the clear`).toBe(true);
  });

  test("a bucket nobody enrolled is still written plain", async () => {
    // Same workspace, same bucket — but no rollout, so no encryption row. The
    // fix must not start sealing buckets that were never enrolled.
    const { t, staff, ours, backend } = await emptyManaged();
    expect(await row(t, ours)).toBeNull();

    await t.action(internal.functions.provisioning.verifyStorageBinding, {
      workspaceId: ours,
      actorUserId: staff,
      structure: PARA,
    });

    const written = scaffolded(backend);
    expect(written.length).toBeGreaterThan(0);
    for (const key of written) {
      expect(isSealed(backend.bytesOf(key)), `${key} was sealed without a rollout`).toBe(false);
    }
  });
});
