/**
 * The keys Context wrote itself, and the repair for new accounts whose first layout was refused over them.
 *
 * `productNoteKeys` answers `activity.md` and `tex/` notes' keys and nothing else, so the layout's guard still
 * counts every note of the person's. `relayMissingLayouts` (after verification and daily) asks the first check again only for a personal
 * workspace meant to start with the standard folders, never laid out, whose only rows are Context's own.
 *
 * Sabotage (checked): make `onlyProductRows` always true and the first healing case fails.
 */

import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { createUser, createWorkspace, seedStorageBinding, setupTest, type TestConvex } from "./fixtures.helpers";
import type { ActionCtx } from "../_generated/server";
import { productNoteKeys } from "../functions/lib/scaffold/ownNotes";
import { bridge } from "./nodes/moveFixture.helpers";
import { rowsLayoutHooks } from "./standIn/consoleLayer.helpers";
import { putOnObject } from "./treeCopyStop.helpers";

async function seedRow(t: TestConvex, workspaceId: Id<"workspaces">, path: string, storageKey?: string) {
  await t.run((ctx) =>
    ctx.db.insert("nodes", {
      workspaceId,
      path,
      name: path.slice(path.lastIndexOf("/") + 1),
      kind: path.endsWith(".md") ? "file" : "folder",
      observedAt: 1,
      ...(storageKey === undefined ? {} : { storageKey, noteId: storageKey.slice("notes/".length, -".md".length), etag: "e" }),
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
    const ctx = bridge(t as never) as ActionCtx;
    const keys = await productNoteKeys(ctx, workspaceId, rowsLayoutHooks(ctx, workspaceId).lookupRead);
    expect([...keys].sort()).toEqual(["activity.md", "notes/a.md", "notes/b.md"]);
  });
});

describe("healing a workspace that never got its folders", () => {
  test("queues one whose only rows are Context's own, and only that one", async () => {
    const t = setupTest();
    const stuck = await newAccount(t, "stuck-one");
    await seedRow(t, stuck, "activity.md", "notes/a.md");
    await seedRow(t, stuck, "tex");
    await seedRow(t, stuck, "tex/about.md", "notes/b.md");
    const laidOut = await newAccount(t, "laid-out");
    await seedRow(t, laidOut, "inbox");
    const theirs = await newAccount(t, "has-notes");
    await seedRow(t, theirs, "texts.md", "notes/c.md");
    await newAccount(t, "custom-one", "custom");

    const dry = await t.mutation(internal.functions.layoutHeal.relayMissingLayouts, { since: 0, dryRun: true });
    expect(dry.queued).toBe(1);
    expect(await queuedFor(t)).toEqual([]);

    const ran = await t.mutation(internal.functions.layoutHeal.relayMissingLayouts, {});
    expect(ran).toEqual({ looked: 4, queued: 1 });
    expect(await queuedFor(t)).toEqual([stuck]);
    const scheduled = await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect());
    const check = scheduled.find(job => job.name.includes("verifyStorageBinding"))!;
    const args = check.args as [{ retryUntil: number }];
    expect(args[0].retryUntil - check.scheduledTime).toBeGreaterThanOrEqual(59_000);
  });

  test("a second run within the hour queues nothing more", async () => {
    const t = setupTest();
    await newAccount(t, "twice");
    expect((await t.mutation(internal.functions.layoutHeal.relayMissingLayouts, {})).queued).toBe(1);
    expect((await t.mutation(internal.functions.layoutHeal.relayMissingLayouts, {})).queued).toBe(0);
    expect(await queuedFor(t)).toHaveLength(1);
  });

  test("stays paused for the hour after its verify answers a refusal", async () => {
    const t = setupTest();
    const workspaceId = await newAccount(t, "refused");
    expect((await t.mutation(internal.functions.layoutHeal.relayMissingLayouts, {})).queued).toBe(1);
    // The verify runs and answers: the layout was refused over an existing note, so the binding is
    // `existing-context` again. This clears `scaffoldQueuedAt` (the console's marker), not the heal's pause.
    await t.mutation(internal.functions.storage.recordVerification, {
      workspaceId,
      ok: true,
      capabilities: { conditionalWrite: true, conditionalCreate: false, conditionalDelete: false, serverSideCopy: false },
      scaffolded: false,
      scaffoldReason: "existing-context",
    });
    const again = await t.mutation(internal.functions.layoutHeal.relayMissingLayouts, {});
    expect(again).toEqual({ looked: 1, queued: 0 });
    expect(await queuedFor(t)).toHaveLength(1);
  });

  test("schedules the verify with a retry window, so one transient failure does not mark the binding error", async () => {
    const t = setupTest();
    await newAccount(t, "retried");
    const before = Date.now();
    await t.mutation(internal.functions.layoutHeal.relayMissingLayouts, {});
    const scheduled = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    const job = scheduled.find((j) => j.name.includes("verifyStorageBinding"));
    const args = job?.args as Array<{ retryUntil?: number }> | undefined;
    expect(args?.[0].retryUntil).toBeGreaterThanOrEqual(before + 60_000);
  });

  // Off Convex (SUPA-93): `onlyProductRows` reads Convex's copy, which says nothing once it has stopped for a workspace
  // on its object. Sabotage (checked): drop the `copyStale` skip and the last line fails.
  test("asks no layout for a workspace on its object ", async () => {
    const t = setupTest();
    const workspaceId = await newAccount(t, "on-object");
    expect((await t.mutation(internal.functions.layoutHeal.relayMissingLayouts, { dryRun: true })).queued).toBe(1);
    await putOnObject(t, workspaceId);
    expect((await t.mutation(internal.functions.layoutHeal.relayMissingLayouts, { dryRun: true })).queued).toBe(0);
  });

  test("leaves bindings made before `since` alone", async () => {
    const t = setupTest();
    await newAccount(t, "too-old");
    const ran = await t.mutation(internal.functions.layoutHeal.relayMissingLayouts, { since: Date.now() + 60_000 });
    expect(ran).toEqual({ looked: 0, queued: 0 });
  });
});

describe("saying which accounts are short", () => {
  test("a layout that landed in part is listed with the standard files it lacks, and never the owner's own names", async () => {
    const t = setupTest();
    const workspaceId = await newAccount(t, "in-part");
    await seedRow(t, workspaceId, "inbox");
    await t.run(async (ctx) => {
      const binding = await ctx.db
        .query("storageBindings")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .unique();
      await ctx.db.patch(binding!._id, { scaffoldReason: "partial", scaffoldMissing: ["archive/about.md", "acme-secret/about.md"] });
    });
    const short = await t.query(internal.functions.layoutHeal.explainMissing, {});
    expect(short.map(({ reason, missing }) => ({ reason, missing }))).toEqual([{ reason: "partial", missing: ["archive/about.md"] }]);
  });
});

describe("targeted layout recovery and its daily backstop", () => {
  test("verification of a custom layout queues no standard layout repair", async () => {
    const t = setupTest();
    const workspaceId = await newAccount(t, "custom", "custom");
    await t.mutation(internal.functions.storage.recordVerification, {
      workspaceId, ok: true, scaffoldReason: "empty",
      capabilities: { conditionalWrite: true, conditionalCreate: false, conditionalDelete: false, serverSideCopy: false },
    });
    const scheduled = await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect());
    expect(scheduled.filter(job => job.name.includes("relayMissingLayouts"))).toEqual([]);
  });

  test("a verification wakes only its workspace and rechecks it before laying out folders", async () => {
    const t = setupTest();
    const workspaceId = await newAccount(t, "target");
    await newAccount(t, "unrelated");
    await t.mutation(internal.functions.storage.recordVerification, {
      workspaceId, ok: true, scaffoldReason: "empty",
      capabilities: { conditionalWrite: true, conditionalCreate: false, conditionalDelete: false, serverSideCopy: false },
    });
    // An unchanged verification after the repair delay must not arm a loop.
    await t.run(async ctx => {
      const binding = await ctx.db.query("storageBindings")
        .withIndex("by_workspace", q => q.eq("workspaceId", workspaceId)).unique();
      await ctx.db.patch(binding!._id, { lastVerifiedAt: Date.now() - 7_200_000 });
    });
    await t.mutation(internal.functions.storage.recordVerification, {
      workspaceId, ok: true, scaffoldReason: "empty",
      capabilities: { conditionalWrite: true, conditionalCreate: false, conditionalDelete: false, serverSideCopy: false },
    });
    const scheduled = await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect());
    const jobs = scheduled.filter(job => job.name.includes("relayMissingLayouts"));
    expect(jobs.map(job => job.args)).toEqual([[{ workspaceId }]]);
    expect(await t.mutation(internal.functions.layoutHeal.relayMissingLayouts, { workspaceId, dryRun: true }))
      .toEqual({ looked: 1, queued: 1 });
    await seedRow(t, workspaceId, "inbox");
    expect(await t.mutation(internal.functions.layoutHeal.relayMissingLayouts, { workspaceId }))
      .toEqual({ looked: 1, queued: 0 });
    expect(await queuedFor(t)).toEqual([]);
  });

  test("a full page continues to older bindings even when every newer one is already complete", async () => {
    const t = setupTest();
    const oldest = await newAccount(t, "older");
    const newest = await newAccount(t, "newer");
    await t.run(async ctx => {
      const row = await ctx.db.query("storageBindings").withIndex("by_workspace", q => q.eq("workspaceId", newest)).unique();
      const { _id, _creationTime, ...fields } = row!;
      await ctx.db.patch(_id, { scaffoldReason: "finished" });
      for (let i = 0; i < 49; i++) await ctx.db.insert("storageBindings", { ...fields, scaffoldReason: "finished" });
    });
    const first = await t.mutation(internal.functions.layoutHeal.relayMissingLayouts, { page: null });
    expect(first).toEqual({ looked: 50, queued: 0 });
    const scheduled = await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect());
    const next = scheduled.find(job => job.name.includes("relayMissingLayouts"));
    const page = (next!.args as [{page: string}])[0].page;
    await t.mutation(internal.functions.layoutHeal.relayMissingLayouts, { page });
    expect(await queuedFor(t)).toEqual([oldest]);
  });

  test("a full page of trashed rows cannot hide a live note", async () => {
    const t = setupTest();
    const workspaceId = await newAccount(t, "full-trash");
    await t.run(async ctx => {
      for (let i = 0; i < 20; i++) await ctx.db.insert("nodes", {
        workspaceId, path: "inbox/" + i, name: String(i), kind: "folder", observedAt: 1, goneAt: 2,
      });
    });
    await seedRow(t, workspaceId, "inbox/z.md");
    expect((await t.mutation(internal.functions.layoutHeal.relayMissingLayouts, {})).queued).toBe(0);
  });
});
