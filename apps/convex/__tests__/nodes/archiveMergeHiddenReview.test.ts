/**
 * Regressions for the 333dd6e0 Sensitive reviews: visible move beside a hidden case twin, a hidden destination
 * folder with a nested visible file, narrowing undo on refused moves and batch rollback, and the durable batch
 * record's watchdog rollback.
 */
import { describe, expect, test } from "vitest";
import { internal } from "../../_generated/api";
import { archivePath } from "../../functions/lib/fileOps/archiving";
import { attachQueueMove } from "../../functions/lib/nodes/moveBarrier";
import { startRowMoveBatch } from "../../functions/lib/nodes/rowMoveBatch";
import { startRowMove } from "../../functions/lib/nodes/rowMoveStart";
import { attachTreeListing } from "../../functions/lib/nodes/treeNames";
import { accessRowsOf } from "../../functions/lib/nodes/accessRows";
import { renderAccess } from "../../functions/lib/nodes/rowAccess";
import { canSee } from "../../functions/lib/privacy";
import { bigFolder, keyedFixture, liveAt, NOTE_ID, treeOf } from "./keyedFixture.helpers";
import { OWNER, TEAM, type Fixture } from "./moveFixture.helpers";
import { setFolderVisibility, setVisibility } from "../seededRules.helpers";

async function withArchiveFolder(f: Fixture) {
  await f.t.run(async (ctx) => {
    await ctx.db.insert("nodes", {
      workspaceId: f.ws,
      noteId: NOTE_ID(9000),
      path: "9-archive",
      name: "9-archive",
      kind: "folder",
      role: "archive",
      observedAt: 1,
    });
  });
  await setFolderVisibility(f.store, { path: "9-archive", visibility: "team" });
}

async function childFolder(f: Fixture, folder: string, count: number, base: number) {
  const name = folder.slice(folder.lastIndexOf("/") + 1);
  await f.t.run(async (ctx) => {
    const parentPath = folder.slice(0, folder.lastIndexOf("/"));
    const parent = (await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", f.ws).eq("path", parentPath)).collect())
      .find((row) => row.goneAt === undefined && row.kind === "folder");
    const id = await ctx.db.insert("nodes", {
      workspaceId: f.ws,
      noteId: NOTE_ID(base - 1),
      path: folder,
      parentId: parent?._id,
      name,
      kind: "folder",
      observedAt: 1,
    });
    for (let index = 0; index < count; index += 1) {
      await ctx.db.insert("nodes", {
        workspaceId: f.ws,
        noteId: NOTE_ID(base + index),
        path: `${folder}/n${index}.md`,
        parentId: id,
        name: `n${index}.md`,
        kind: "file",
        etag: "e",
        observedAt: 1,
        storageKey: `notes/${NOTE_ID(base + index)}.md`,
      });
    }
  });
}

async function childFiles(f: Fixture, folder: string, count: number, prefix: string, base: number) {
  await f.t.run(async (ctx) => {
    const parent = (await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", f.ws).eq("path", folder)).collect())
      .find((row) => row.goneAt === undefined && row.kind === "folder");
    if (parent === undefined) throw new Error(`no folder ${folder}`);
    for (let index = 0; index < count; index += 1) {
      const name = `${prefix}${index}.md`;
      await ctx.db.insert("nodes", {
        workspaceId: f.ws,
        noteId: NOTE_ID(base + index),
        path: `${folder}/${name}`,
        parentId: parent._id,
        name,
        kind: "file",
        etag: "e",
        observedAt: 1,
        storageKey: `notes/${NOTE_ID(base + index)}.md`,
      });
    }
  });
}

async function namedFile(f: Fixture, folder: string, name: string, base: number) {
  await f.t.run(async (ctx) => {
    const parent = (await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", f.ws).eq("path", folder)).collect())
      .find((row) => row.goneAt === undefined && row.kind === "folder");
    if (parent === undefined) throw new Error(`no folder ${folder}`);
    await ctx.db.insert("nodes", {
      workspaceId: f.ws,
      noteId: NOTE_ID(base),
      path: `${folder}/${name}`,
      parentId: parent._id,
      name,
      kind: "file",
      etag: "e",
      observedAt: 1,
      storageKey: `notes/${NOTE_ID(base)}.md`,
    });
  });
}

function archiveIn(f: Fixture) {
  const args = { workspaceId: f.ws, scope: TEAM.scope, operation: { kind: "archive" as const } };
  attachQueueMove(f.ctx, args, f.store, f.store);
  attachTreeListing(f.ctx, f.ws, f.store);
  return (path: string) => archivePath(f.store, { path, clearance: TEAM, now: Date.now(), wholeFolder: true });
}

async function rowsJudged(f: Fixture) {
  const rows = await f.t.run(async (ctx) => await accessRowsOf(ctx, f.ws));
  return { rows, judged: renderAccess(rows, "member") };
}

describe("Sensitive 333dd6e0 review fixes", () => {
  test("a visible note landing on a hidden case twin moves the hidden twin aside and keeps the visible note team-visible", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFiles(f, "1-projects/pack", 1, "Secret", 1100);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await childFiles(f, "9-archive/1-projects/pack", 1, "secret", 3100);
    await setVisibility(f.store, { path: "9-archive/1-projects/pack/secret0.md", visibility: "private" });
    const access = (path: string, kind: "folder" | "note", tier: "private" | "team") =>
      f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path, kind, tier });
    await access("9-archive", "folder", "team");
    await access("9-archive/1-projects/pack/secret0.md", "note", "private");
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.paths).toContain("9-archive/1-projects/pack/Secret0.md");
    expect(await liveAt(f, "9-archive/1-projects/pack/Secret0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/secret0.md")).toBe(false);
    expect(await liveAt(f, "9-archive/1-projects/pack/secret0 (2).md")).toBe(true);
    const { judged } = await rowsJudged(f);
    expect(canSee("9-archive/1-projects/pack/Secret0.md", "team", judged.rules, judged.overrides, new Set())).toBe(true);
    expect(canSee("9-archive/1-projects/pack/secret0 (2).md", "team", judged.rules, judged.overrides, new Set())).toBe(false);
    expect(canSee("9-archive/1-projects/pack/secret0 (2).md", "private", judged.rules, judged.overrides, new Set())).toBe(true);
  });

  test("a hidden destination folder with a nested hidden folder holding a visible file numbers the colliding visible folder instead of refusing", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFolder(f, "1-projects/pack/h", 0, 1100);
    await childFolder(f, "1-projects/pack/h/v.md", 1, 1200);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await childFolder(f, "9-archive/1-projects/pack/h", 0, 3100);
    await f.t.run(async (ctx) => {
      const parent = (await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", f.ws).eq("path", "9-archive/1-projects/pack/h")).collect())
        .find((row) => row.goneAt === undefined && row.kind === "folder");
      await ctx.db.insert("nodes", {
        workspaceId: f.ws,
        noteId: NOTE_ID(3150),
        path: "9-archive/1-projects/pack/h/v.md",
        parentId: parent?._id,
        name: "v.md",
        kind: "file",
        etag: "e",
        observedAt: 1,
        storageKey: `notes/${NOTE_ID(3150)}.md`,
      });
    });
    await setFolderVisibility(f.store, { path: "9-archive/1-projects/pack/h", visibility: "private" });
    await setVisibility(f.store, { path: "9-archive/1-projects/pack/h/v.md", visibility: "team" });
    const access = (path: string, kind: "folder" | "note", tier: "private" | "team") =>
      f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path, kind, tier });
    await access("9-archive", "folder", "team");
    await access("9-archive/1-projects/pack/h", "folder", "private");
    await access("9-archive/1-projects/pack/h/v.md", "note", "team");
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.paths).toContain("9-archive/1-projects/pack/h/v (2).md");
    expect(await liveAt(f, "9-archive/1-projects/pack/h/v.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/h/v (2).md/n0.md")).toBe(true);
  });

  test("a refused single move takes back the narrowing it wrote before the row move refused", async () => {
    const f = await keyedFixture();
    await bigFolder(f, "1-projects/pack", 0, 900);
    await childFiles(f, "1-projects/pack", 1, "n", 1000);
    await f.t.mutation(internal.functions.nodesAccess.setAccess, {
      workspaceId: f.ws,
      path: "1-projects/pack",
      base: "private",
      grantees: [{ kind: "user", userId: f.ownerId, role: "view" }],
      actor: { userId: f.ownerId, role: "owner" },
    });

    await expect(startRowMove(f.ctx, {
      workspaceId: f.ws,
      store: f.store,
      from: "1-projects/pack/n0.md",
      to: "3-resources/n0.md",
      clearance: OWNER,
      now: Date.now(),
      expectedEtag: "not-the-etag",
    })).rejects.toMatchObject({ code: "CONFLICT" });

    expect(await liveAt(f, "1-projects/pack/n0.md")).toBe(true);
    const { rows, judged } = await rowsJudged(f);
    expect(rows.some((row) => row.path === "1-projects/pack/n0.md")).toBe(false);
    const token = `@#${NOTE_ID(899)}`;
    expect(canSee("1-projects/pack/n0.md", "team", judged.rules, judged.overrides, new Set([token]))).toBe(true);
    expect(canSee("1-projects/pack/n0.md", "team", judged.rules, judged.overrides, new Set())).toBe(false);
  });

  test("a later refused move rolls back a committed over-cap move and its narrowing, leaving list access intact", async () => {
    const f = await keyedFixture();
    await bigFolder(f, "1-projects/pack", 0, 900);
    await childFolder(f, "1-projects/pack/a", 501, 1000);
    await f.t.mutation(internal.functions.nodesAccess.setAccess, {
      workspaceId: f.ws,
      path: "1-projects/pack",
      base: "private",
      grantees: [{ kind: "user", userId: f.ownerId, role: "view" }],
      actor: { userId: f.ownerId, role: "owner" },
    });

    await expect(startRowMoveBatch(f.ctx, {
      workspaceId: f.ws,
      store: f.store,
      moves: [
        { from: "1-projects/pack/a", to: "3-resources/a" },
        { from: "1-projects/keep.md", to: "3-resources/keep.md", expectedEtag: "not-the-etag" },
      ],
      clearance: OWNER,
      now: Date.now(),
      wholeFolder: true,
    })).rejects.toMatchObject({ code: "CONFLICT" });

    expect(await liveAt(f, "1-projects/pack/a")).toBe(true);
    expect(await liveAt(f, "1-projects/pack/a/n0.md")).toBe(true);
    expect(await liveAt(f, "3-resources/a")).toBe(false);
    const { rows, judged } = await rowsJudged(f);
    expect(rows.some((row) => row.path === "1-projects/pack/a")).toBe(false);
    const token = `@#${NOTE_ID(899)}`;
    expect(canSee("1-projects/pack/a/n0.md", "team", judged.rules, judged.overrides, new Set([token]))).toBe(true);
    expect(canSee("1-projects/pack/a/n0.md", "team", judged.rules, judged.overrides, new Set())).toBe(false);
  });

  test("the durable batch record's watchdog rolls back a committed small move left by a stopped request", async () => {
    const f = await keyedFixture();
    const now = Date.now();
    const plan = [
      { from: "1-projects/keep.md", to: "3-resources/keep.md", kind: "file" as const, internal: false, rootSeen: true, rows: 1, tooLarge: false },
      { from: "3-resources/r.md", to: "3-resources/r2.md", kind: "file" as const, internal: false, rootSeen: true, rows: 1, tooLarge: false },
    ];
    const opened = await f.t.mutation(internal.functions.nodesAccess.narrowMoves, {
      workspaceId: f.ws,
      moves: plan.map((move) => ({ from: move.from, to: move.to })),
      owner: true,
      names: [],
      check: true,
      openBatch: { from: plan[0]!.from, to: plan[0]!.to, scope: "private", grantedNames: [], now, moves: plan },
    });
    expect(opened.refusal).toBeNull();
    if (opened.batchId === null) throw new Error("expected a durable batch record");
    const etag = await f.t.query(internal.functions.nodesAccess.privacyEtagNow, { workspaceId: f.ws });
    await f.t.mutation(internal.functions.nodeRowMoves.rowMoveBatch, {
      workspaceId: f.ws,
      moves: [{ from: plan[0]!.from, to: plan[0]!.to }],
      privacyEtag: etag,
      now,
      batch: { id: opened.batchId, index: 0, count: 1 },
    });
    expect(await liveAt(f, "3-resources/keep.md")).toBe(true);

    for (let step = 0; step < 10; step += 1) {
      const page = await f.t.mutation(internal.functions.nodeRowMoves.rowMovePage, { id: opened.batchId });
      if (page.state === "done" || page.state === "gone") break;
    }

    expect(await liveAt(f, "1-projects/keep.md")).toBe(true);
    expect(await liveAt(f, "3-resources/keep.md")).toBe(false);
    expect(await liveAt(f, "3-resources/r.md")).toBe(true);
    expect(await liveAt(f, "3-resources/r2.md")).toBe(false);
    expect(await f.t.run(async (ctx) => await ctx.db.get(opened.batchId!))).toBeNull();
  });

  test("the durable batch record's watchdog rolls back an over-cap move whose request stopped before recording progress", async () => {
    const f = await keyedFixture();
    const now = Date.now();
    await childFolder(f, "1-projects/big", 501, 1000);
    const plan = [{ from: "1-projects/big", to: "3-resources/big", kind: "folder" as const, internal: false, rootSeen: true, rows: 502, tooLarge: true }];
    const opened = await f.t.mutation(internal.functions.nodesAccess.narrowMoves, {
      workspaceId: f.ws,
      moves: [],
      owner: true,
      names: [],
      check: true,
      openBatch: { from: plan[0]!.from, to: plan[0]!.to, scope: "team", grantedNames: [], now, moves: plan },
    });
    if (opened.batchId === null) throw new Error("expected a durable batch record");
    const etag = await f.t.query(internal.functions.nodesAccess.privacyEtagNow, { workspaceId: f.ws });
    const started = await f.t.mutation(internal.functions.nodeRowMoves.rowMove, {
      workspaceId: f.ws,
      from: plan[0]!.from,
      to: plan[0]!.to,
      privacyEtag: etag,
      chunk: { scope: "team", grantedNames: [] },
      wholeFolder: true,
      now,
    });
    expect(started).toMatchObject({ ok: true });
    if (!started.ok || started.chunked === undefined) throw new Error("expected a chunked move");
    for (let step = 0; step < 20; step += 1) {
      const page = await f.t.mutation(internal.functions.nodeRowMoves.rowMovePage, { id: started.chunked });
      if (page.state === "done" || page.state === "gone") break;
    }
    expect(await liveAt(f, "3-resources/big/n0.md")).toBe(true);

    for (let step = 0; step < 60; step += 1) {
      const page = await f.t.mutation(internal.functions.nodeRowMoves.rowMovePage, { id: opened.batchId });
      if (page.state === "done" || page.state === "gone") break;
    }

    expect(await liveAt(f, "1-projects/big")).toBe(true);
    expect(await liveAt(f, "1-projects/big/n0.md")).toBe(true);
    expect(await liveAt(f, "3-resources/big")).toBe(false);
    expect(await f.t.run(async (ctx) => await ctx.db.get(opened.batchId!))).toBeNull();
  });

  test("numbering a visible arrival skips a hidden case-folded twin by displacing it aside, keeping the visible note team-visible", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await namedFile(f, "1-projects/pack", "a0.md", 1100);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await namedFile(f, "9-archive/1-projects/pack", "a0.md", 3100);
    await namedFile(f, "9-archive/1-projects/pack", "A0 (2).md", 3200);
    await setVisibility(f.store, { path: "9-archive/1-projects/pack/A0 (2).md", visibility: "private" });
    const access = (path: string, kind: "folder" | "note", tier: "private" | "team") =>
      f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path, kind, tier });
    await access("9-archive", "folder", "team");
    await access("9-archive/1-projects/pack/a0.md", "note", "team");
    await access("9-archive/1-projects/pack/A0 (2).md", "note", "private");
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.paths).toContain("9-archive/1-projects/pack/a0 (2).md");
    expect(await liveAt(f, "9-archive/1-projects/pack/a0 (2).md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/A0 (2).md")).toBe(false);
    expect(await liveAt(f, "9-archive/1-projects/pack/A0 (2) (2).md")).toBe(true);
    const { judged } = await rowsJudged(f);
    expect(canSee("9-archive/1-projects/pack/a0 (2).md", "team", judged.rules, judged.overrides, new Set())).toBe(true);
    expect(canSee("9-archive/1-projects/pack/A0 (2) (2).md", "team", judged.rules, judged.overrides, new Set())).toBe(false);
  });

  test("a displaced hidden destination takes an aside that does not fold onto a visible arrival planned in the same merge", async () => {
    for (const names of [["Secret0 (2).md", "Secret0.md"], ["Secret0.md", "secret0 (2).md"]]) {
      const f = await keyedFixture();
      await withArchiveFolder(f);
      await bigFolder(f, "1-projects/pack", 0, 1000);
      for (const [index, name] of names.entries()) await namedFile(f, "1-projects/pack", name, 1100 + index);
      await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
      await namedFile(f, "9-archive/1-projects/pack", "secret0.md", 3100);
      await setVisibility(f.store, { path: "9-archive/1-projects/pack/secret0.md", visibility: "private" });
      const access = (path: string, kind: "folder" | "note", tier: "private" | "team") =>
        f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path, kind, tier });
      await access("9-archive", "folder", "team");
      await access("9-archive/1-projects/pack/secret0.md", "note", "private");
      const archive = archiveIn(f);

      const made = await archive("1-projects/pack");

      expect(made.paths).toContain(`9-archive/1-projects/pack/${names[0]}`);
      expect(made.paths).toContain(`9-archive/1-projects/pack/${names[1]}`);
      expect(await liveAt(f, `9-archive/1-projects/pack/${names[0]}`)).toBe(true);
      expect(await liveAt(f, `9-archive/1-projects/pack/${names[1]}`)).toBe(true);
      expect(await liveAt(f, "9-archive/1-projects/pack/secret0.md")).toBe(false);
      expect(await liveAt(f, "9-archive/1-projects/pack/secret0 (3).md")).toBe(true);
      const { judged } = await rowsJudged(f);
      for (const name of names) {
        expect(canSee(`9-archive/1-projects/pack/${name}`, "team", judged.rules, judged.overrides, new Set())).toBe(true);
      }
      expect(canSee("9-archive/1-projects/pack/secret0 (3).md", "team", judged.rules, judged.overrides, new Set())).toBe(false);
    }
  });

  test("a hidden source folder holding visible content beside a hidden case twin displaces the twin and lands at its plain name", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFolder(f, "1-projects/pack/secret", 0, 1100);
    await childFiles(f, "1-projects/pack/secret", 1, "n", 1200);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await childFolder(f, "9-archive/1-projects/pack/Secret", 1, 3100);
    await setFolderVisibility(f.store, { path: "1-projects/pack/secret", visibility: "private" });
    await setVisibility(f.store, { path: "1-projects/pack/secret/n0.md", visibility: "team" });
    await setFolderVisibility(f.store, { path: "9-archive/1-projects/pack/Secret", visibility: "private" });
    const access = (path: string, kind: "folder" | "note", tier: "private" | "team") =>
      f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path, kind, tier });
    await access("9-archive", "folder", "team");
    await access("1-projects/pack/secret", "folder", "private");
    await access("1-projects/pack/secret/n0.md", "note", "team");
    await access("9-archive/1-projects/pack/Secret", "folder", "private");
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.paths).toContain("9-archive/1-projects/pack/secret");
    expect(made.paths).not.toContain("9-archive/1-projects/pack/secret (2)");
    expect(await liveAt(f, "9-archive/1-projects/pack/secret/n0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/secret (2)/n0.md")).toBe(false);
  });

  test("the watchdog rollback refreshes the access snapshot so a private folder back at its old path stays private", async () => {
    const f = await keyedFixture();
    await bigFolder(f, "1-projects/vault", 1, 1000);
    await f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path: "1-projects/vault", kind: "folder", tier: "private" });
    const now = Date.now();
    const plan = [{ from: "1-projects/vault", to: "3-resources/vault", kind: "folder" as const, internal: false, rootSeen: true, rows: 2, tooLarge: false }];
    const opened = await f.t.mutation(internal.functions.nodesAccess.narrowMoves, {
      workspaceId: f.ws,
      moves: [],
      owner: true,
      names: [],
      check: true,
      openBatch: { from: plan[0]!.from, to: plan[0]!.to, scope: "private", grantedNames: [], now, moves: plan },
    });
    if (opened.batchId === null) throw new Error("expected a durable batch record");
    const etag = await f.t.query(internal.functions.nodesAccess.privacyEtagNow, { workspaceId: f.ws });
    await f.t.mutation(internal.functions.nodeRowMoves.rowMoveBatch, {
      workspaceId: f.ws,
      moves: [{ from: plan[0]!.from, to: plan[0]!.to }],
      privacyEtag: etag,
      now,
      batch: { id: opened.batchId, index: 0, count: 1 },
    });
    expect(await liveAt(f, "3-resources/vault/n0.md")).toBe(true);
    for (let step = 0; step < 10; step += 1) {
      const page = await f.t.mutation(internal.functions.nodeRowMoves.rowMovePage, { id: opened.batchId });
      if (page.state === "done" || page.state === "gone") break;
    }

    expect(await liveAt(f, "1-projects/vault/n0.md")).toBe(true);
    const { rows, judged } = await rowsJudged(f);
    expect(rows.some((row) => row.path === "1-projects/vault" && row.base === "private")).toBe(true);
    expect(rows.some((row) => row.path === "3-resources/vault")).toBe(false);
    expect(canSee("1-projects/vault", "team", judged.rules, judged.overrides, new Set())).toBe(false);
    expect(canSee("1-projects/vault/n0.md", "team", judged.rules, judged.overrides, new Set())).toBe(false);
  });

  test("a seen-empty visible source folder on a split hidden destination lands at the clean numbered name", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFolder(f, "1-projects/pack/sub", 0, 1100);
    await childFiles(f, "1-projects/pack/sub", 1, "h", 1200);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await childFolder(f, "9-archive/1-projects/pack/sub", 0, 3100);
    await childFiles(f, "9-archive/1-projects/pack/sub", 1, "v", 3200);
    await setFolderVisibility(f.store, { path: "9-archive/1-projects/pack/sub", visibility: "private" });
    await setVisibility(f.store, { path: "9-archive/1-projects/pack/sub/v0.md", visibility: "team" });
    await setVisibility(f.store, { path: "1-projects/pack/sub/h0.md", visibility: "private" });
    const access = (path: string, kind: "folder" | "note", tier: "private" | "team") =>
      f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path, kind, tier });
    await access("9-archive", "folder", "team");
    await access("9-archive/1-projects/pack/sub", "folder", "private");
    await access("9-archive/1-projects/pack/sub/v0.md", "note", "team");
    await access("1-projects/pack/sub/h0.md", "note", "private");
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.paths).toContain("9-archive/1-projects/pack/sub (2)");
    expect(made.paths).not.toContain("9-archive/1-projects/pack/sub (3)");
    expect(await liveAt(f, "9-archive/1-projects/pack/sub/v0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/sub (2)/h0.md")).toBe(true);
  });

  test("hidden and visible file siblings carried from a hidden source folder keep case-folded names apart in an empty destination", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFolder(f, "1-projects/pack/secret", 0, 1100);
    await namedFile(f, "1-projects/pack/secret", "a.md", 1200);
    await namedFile(f, "1-projects/pack/secret", "A.md", 1210);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await childFolder(f, "9-archive/1-projects/pack/secret", 0, 3100);
    await setFolderVisibility(f.store, { path: "1-projects/pack/secret", visibility: "private" });
    await setVisibility(f.store, { path: "1-projects/pack/secret/a.md", visibility: "team" });
    const access = (path: string, kind: "folder" | "note", tier: "private" | "team") =>
      f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path, kind, tier });
    await access("9-archive", "folder", "team");
    await access("1-projects/pack/secret", "folder", "private");
    await access("1-projects/pack/secret/a.md", "note", "team");
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.paths).toContain("9-archive/1-projects/pack/secret/a.md");
    expect(await liveAt(f, "9-archive/1-projects/pack/secret/a.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/secret/A.md")).toBe(false);
    expect(await liveAt(f, "9-archive/1-projects/pack/secret/A (2).md")).toBe(true);
    const { judged } = await rowsJudged(f);
    expect(canSee("9-archive/1-projects/pack/secret/a.md", "team", judged.rules, judged.overrides, new Set())).toBe(true);
    expect(canSee("9-archive/1-projects/pack/secret/A (2).md", "team", judged.rules, judged.overrides, new Set())).toBe(false);
    expect(canSee("9-archive/1-projects/pack/secret/A (2).md", "private", judged.rules, judged.overrides, new Set())).toBe(true);
  });

  test("hidden and visible file siblings carried from a hidden source folder stay off the visible numbered path when the destination holds the visible name", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFolder(f, "1-projects/pack/secret", 0, 1100);
    await namedFile(f, "1-projects/pack/secret", "a.md", 1200);
    await namedFile(f, "1-projects/pack/secret", "A.md", 1210);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await childFolder(f, "9-archive/1-projects/pack/secret", 0, 3100);
    await namedFile(f, "9-archive/1-projects/pack/secret", "a.md", 3200);
    await setFolderVisibility(f.store, { path: "1-projects/pack/secret", visibility: "private" });
    await setVisibility(f.store, { path: "1-projects/pack/secret/a.md", visibility: "team" });
    await setVisibility(f.store, { path: "9-archive/1-projects/pack/secret/a.md", visibility: "team" });
    const access = (path: string, kind: "folder" | "note", tier: "private" | "team") =>
      f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path, kind, tier });
    await access("9-archive", "folder", "team");
    await access("1-projects/pack/secret", "folder", "private");
    await access("1-projects/pack/secret/a.md", "note", "team");
    await access("9-archive/1-projects/pack/secret/a.md", "note", "team");
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.paths).toContain("9-archive/1-projects/pack/secret/a (2).md");
    expect(await liveAt(f, "9-archive/1-projects/pack/secret/a (2).md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/secret/A (2).md")).toBe(false);
    expect(await liveAt(f, "9-archive/1-projects/pack/secret/A (2) (2).md")).toBe(true);
    const { judged } = await rowsJudged(f);
    expect(canSee("9-archive/1-projects/pack/secret/a (2).md", "team", judged.rules, judged.overrides, new Set())).toBe(true);
    expect(canSee("9-archive/1-projects/pack/secret/A (2) (2).md", "team", judged.rules, judged.overrides, new Set())).toBe(false);
  });

  test("a hidden source note at the clean numbered name is moved aside rather than bumping the visible arrival", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await namedFile(f, "1-projects/pack", "a.md", 1100);
    await namedFile(f, "1-projects/pack", "a (2).md", 1110);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await namedFile(f, "9-archive/1-projects/pack", "a.md", 3100);
    await setVisibility(f.store, { path: "1-projects/pack/a (2).md", visibility: "private" });
    const access = (path: string, kind: "folder" | "note", tier: "private" | "team") =>
      f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path, kind, tier });
    await access("9-archive", "folder", "team");
    await access("9-archive/1-projects/pack/a.md", "note", "team");
    await access("1-projects/pack/a (2).md", "note", "private");
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.paths).toContain("9-archive/1-projects/pack/a (2).md");
    expect(made.paths).not.toContain("9-archive/1-projects/pack/a (3).md");
    expect(await liveAt(f, "9-archive/1-projects/pack/a (2).md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/a (2) (2).md")).toBe(true);
    const { judged } = await rowsJudged(f);
    expect(canSee("9-archive/1-projects/pack/a (2).md", "team", judged.rules, judged.overrides, new Set())).toBe(true);
    expect(canSee("9-archive/1-projects/pack/a (2) (2).md", "team", judged.rules, judged.overrides, new Set())).toBe(false);
  });

  test("a hidden child of a split destination is not relocated twice when it case-folds a visible source child", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFolder(f, "1-projects/pack/sub", 0, 1100);
    await namedFile(f, "1-projects/pack/sub", "h.md", 1200);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await childFolder(f, "9-archive/1-projects/pack/sub", 0, 3100);
    await childFiles(f, "9-archive/1-projects/pack/sub", 1, "v", 3200);
    await namedFile(f, "9-archive/1-projects/pack/sub", "H.md", 3300);
    await setFolderVisibility(f.store, { path: "9-archive/1-projects/pack/sub", visibility: "private" });
    await setVisibility(f.store, { path: "9-archive/1-projects/pack/sub/v0.md", visibility: "team" });
    await setVisibility(f.store, { path: "9-archive/1-projects/pack/sub/H.md", visibility: "private" });
    const access = (path: string, kind: "folder" | "note", tier: "private" | "team") =>
      f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path, kind, tier });
    await access("9-archive", "folder", "team");
    await access("9-archive/1-projects/pack/sub", "folder", "private");
    await access("9-archive/1-projects/pack/sub/v0.md", "note", "team");
    await access("9-archive/1-projects/pack/sub/H.md", "note", "private");
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.paths).toContain("9-archive/1-projects/pack/sub/h.md");
    expect(await liveAt(f, "9-archive/1-projects/pack/sub/h.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/sub/v0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/sub/H.md")).toBe(false);
    expect(await liveAt(f, "9-archive/1-projects/pack/sub (2)/H.md")).toBe(true);
    const { judged } = await rowsJudged(f);
    expect(canSee("9-archive/1-projects/pack/sub/h.md", "team", judged.rules, judged.overrides, new Set())).toBe(true);
  });

  test("a hidden child inside a visible restored folder of a split destination relocates after its restore move", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFolder(f, "1-projects/pack/sub", 0, 1100);
    await childFolder(f, "1-projects/pack/sub/child", 0, 1200);
    await namedFile(f, "1-projects/pack/sub/child", "h.md", 1300);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await childFolder(f, "9-archive/1-projects/pack/sub", 0, 3100);
    await childFolder(f, "9-archive/1-projects/pack/sub/child", 0, 3200);
    await childFiles(f, "9-archive/1-projects/pack/sub/child", 1, "v", 3300);
    await namedFile(f, "9-archive/1-projects/pack/sub/child", "H.md", 3400);
    await setFolderVisibility(f.store, { path: "9-archive/1-projects/pack/sub", visibility: "private" });
    await setFolderVisibility(f.store, { path: "9-archive/1-projects/pack/sub/child", visibility: "team" });
    await setVisibility(f.store, { path: "9-archive/1-projects/pack/sub/child/v0.md", visibility: "team" });
    await setVisibility(f.store, { path: "9-archive/1-projects/pack/sub/child/H.md", visibility: "private" });
    const access = (path: string, kind: "folder" | "note", tier: "private" | "team") =>
      f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path, kind, tier });
    await access("9-archive", "folder", "team");
    await access("9-archive/1-projects/pack/sub", "folder", "private");
    await access("9-archive/1-projects/pack/sub/child", "folder", "team");
    await access("9-archive/1-projects/pack/sub/child/v0.md", "note", "team");
    await access("9-archive/1-projects/pack/sub/child/H.md", "note", "private");
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.paths).toContain("9-archive/1-projects/pack/sub/child/h.md");
    expect(await liveAt(f, "9-archive/1-projects/pack/sub/child/h.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/sub/child/v0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/sub/child/H.md")).toBe(false);
    expect(await liveAt(f, "9-archive/1-projects/pack/sub/child/H (2).md")).toBe(true);
    const { judged } = await rowsJudged(f);
    expect(canSee("9-archive/1-projects/pack/sub/child/h.md", "team", judged.rules, judged.overrides, new Set())).toBe(true);
  });
});
