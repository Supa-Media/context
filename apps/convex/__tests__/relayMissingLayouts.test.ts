/**
 * The keys Context wrote itself, and the repair for new accounts whose first layout was refused over them.
 *
 * `productNoteKeys` answers `activity.md` and `tex/` notes' keys and nothing else, so the layout's guard still
 * counts every note of the person's. `relayMissingLayouts` asks the first check again only for a personal workspace
 * meant to start with the standard folders, refused as `existing-context`, with none of them.
 *
 * Sabotage (checked): drop the folder check and the first relay case fails.
 */

import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { createUser, createWorkspace, seedStorageBinding, setupTest, type TestConvex } from "./fixtures.helpers";

async function seedRow(t: TestConvex, workspaceId: Id<"workspaces">, path: string, storageKey?: string) {
  await t.run((ctx) =>
    ctx.db.insert("nodes", {
      workspaceId,
      path,
      name: path.slice(path.lastIndexOf("/") + 1),
      kind: path.endsWith(".md") ? "file" : "folder",
      observedAt: 1,
      ...(storageKey === undefined ? {} : { storageKey }),
    }),
  );
}

async function newAccount(t: TestConvex, slug: string, template: "para" | "custom" = "para") {
  const owner = await createUser(t, `${slug}@example.invalid`);
  const workspaceId = await createWorkspace(t, owner, slug);
  await t.run((ctx) => ctx.db.patch(workspaceId, { structureTemplate: template }));
  await seedStorageBinding(t, { workspaceId, boundBy: owner, status: "connected" });
  await t.run(async (ctx) => {
    const binding = await ctx.db
      .query("storageBindings")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .unique();
    await ctx.db.patch(binding!._id, { scaffoldReason: "existing-context" });
  });
  return workspaceId;
}

async function queuedFor(t: TestConvex): Promise<string[]> {
  const scheduled = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
  return scheduled
    .filter((job) => job.name.includes("verifyStorageBinding"))
    .map((job) => (job.args as Array<{ workspaceId: string }>)[0].workspaceId);
}

describe("the notes Context writes itself", () => {
  test("are the activity log and Tex's notes, by key", async () => {
    const t = setupTest();
    const workspaceId = await newAccount(t, "own-keys");
    await seedRow(t, workspaceId, "activity.md", "notes/a.md");
    await seedRow(t, workspaceId, "tex", undefined);
    await seedRow(t, workspaceId, "tex/about.md", "notes/b.md");
    await seedRow(t, workspaceId, "texts.md", "notes/c.md");
    await seedRow(t, workspaceId, "inbox/mine.md", "notes/d.md");
    const keys = await t.query(internal.functions.noteIdsKeyed.productNoteKeys, { workspaceId });
    expect(keys.sort()).toEqual(["notes/a.md", "notes/b.md"]);
  });
});

describe("relaying a refused first layout", () => {
  test("queues a new personal workspace with no folders, and only that one", async () => {
    const t = setupTest();
    const stuck = await newAccount(t, "stuck-one");
    const laidOut = await newAccount(t, "laid-out");
    await seedRow(t, laidOut, "inbox");
    const custom = await newAccount(t, "custom-one", "custom");

    const dry = await t.mutation(internal.functions.provisioning.relayMissingLayouts, { since: 0, dryRun: true });
    expect(dry.queued).toBe(1);
    expect(await queuedFor(t)).toEqual([]);

    const ran = await t.mutation(internal.functions.provisioning.relayMissingLayouts, { since: 0 });
    expect(ran).toEqual({ looked: 3, queued: 1 });
    expect(await queuedFor(t)).toEqual([stuck]);
    expect(await queuedFor(t)).not.toContain(custom);
  });

  test("leaves bindings made before `since` alone", async () => {
    const t = setupTest();
    await newAccount(t, "too-old");
    const ran = await t.mutation(internal.functions.provisioning.relayMissingLayouts, { since: Date.now() + 60_000 });
    expect(ran).toEqual({ looked: 0, queued: 0 });
  });
});
