/**
 * Regressions for the a602db5a Sensitive correctness review numbering findings: a hidden case-folded twin of a
 * visible archive base name, a top-level hidden archive destination holding visible content, and a hidden
 * case-folded folder holding visible content at a numbered slot.
 */
import { expect, test } from "vitest";
import { internal } from "../../_generated/api";
import { archivePath } from "../../functions/lib/fileOps/archiving";
import { attachQueueMove } from "../../functions/lib/nodes/moveBarrier";
import { attachTreeListing } from "../../functions/lib/nodes/treeNames";
import { accessRowsOf } from "../../functions/lib/nodes/accessRows";
import { renderAccess } from "../../functions/lib/nodes/rowAccess";
import { canSee } from "../../functions/lib/privacy";
import { bigFolder, keyedFixture, liveAt, NOTE_ID } from "./keyedFixture.helpers";
import { TEAM, type Fixture } from "./moveFixture.helpers";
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

test("a hidden case-folded twin of the visible archive base name moves clear of the numbered visible arrival", async () => {
  const f = await keyedFixture();
  await withArchiveFolder(f);
  await namedFile(f, "1-projects", "a.md", 1100);
  await bigFolder(f, "9-archive/1-projects", 0, 3000);
  await namedFile(f, "9-archive/1-projects", "a.md", 3100);
  // A hidden case-folded folder, not a note: a non-team note override folds onto the visible note's path.
  await childFolder(f, "9-archive/1-projects/A.md", 0, 3200);
  await childFiles(f, "9-archive/1-projects/A.md", 1, "h", 3300);
  await setFolderVisibility(f.store, { path: "9-archive/1-projects/A.md", visibility: "private" });
  const access = (path: string, kind: "folder" | "note", tier: "private" | "team") =>
    f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path, kind, tier });
  await access("9-archive", "folder", "team");
  await access("9-archive/1-projects/a.md", "note", "team");
  await access("9-archive/1-projects/A.md", "folder", "private");
  await access("9-archive/1-projects/A.md/h0.md", "note", "private");

  const archive = archiveIn(f);
  const made = await archive("1-projects/a.md");

  expect(made.to).toBe("9-archive/1-projects/a (2).md");
  expect(await liveAt(f, "9-archive/1-projects/a (2).md")).toBe(true);
  expect(await liveAt(f, "9-archive/1-projects/A (2).md")).toBe(false);
  expect(await liveAt(f, "9-archive/1-projects/A (2) (2).md")).toBe(true);
  const { judged } = await rowsJudged(f);
  expect(canSee("9-archive/1-projects/a (2).md", "team", judged.rules, judged.overrides, new Set())).toBe(true);
  expect(canSee("9-archive/1-projects/A (2) (2).md", "team", judged.rules, judged.overrides, new Set())).toBe(false);
});

test("a top-level hidden archive destination folder holding visible content is split so the visible source folder merges", async () => {
  const f = await keyedFixture();
  await withArchiveFolder(f);
  await bigFolder(f, "1-projects/pack", 1, 1000);
  await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
  await childFiles(f, "9-archive/1-projects/pack", 1, "v", 3100);
  await setFolderVisibility(f.store, { path: "9-archive/1-projects/pack", visibility: "private" });
  await setVisibility(f.store, { path: "9-archive/1-projects/pack/v0.md", visibility: "team" });
  const access = (path: string, kind: "folder" | "note", tier: "private" | "team") =>
    f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path, kind, tier });
  await access("9-archive", "folder", "team");
  await access("9-archive/1-projects/pack", "folder", "private");
  await access("9-archive/1-projects/pack/v0.md", "note", "team");
  const archive = archiveIn(f);

  const made = await archive("1-projects/pack");

  expect(made.paths).toContain("9-archive/1-projects/pack/n0.md");
  expect(await liveAt(f, "9-archive/1-projects/pack/n0.md")).toBe(true);
  expect(await liveAt(f, "9-archive/1-projects/pack/v0.md")).toBe(true);
});

test("a visible arrival numbers past a hidden case-folded folder holding visible content instead of refusing", async () => {
  const f = await keyedFixture();
  await withArchiveFolder(f);
  await bigFolder(f, "1-projects/pack", 0, 1000);
  await childFolder(f, "1-projects/pack/sub", 0, 1100);
  await childFiles(f, "1-projects/pack/sub", 1, "h", 1200);
  await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
  await childFolder(f, "9-archive/1-projects/pack/sub", 0, 3100);
  await childFolder(f, "9-archive/1-projects/pack/Sub (2)", 0, 3200);
  await childFiles(f, "9-archive/1-projects/pack/Sub (2)", 1, "v", 3300);
  await setVisibility(f.store, { path: "1-projects/pack/sub/h0.md", visibility: "private" });
  await setFolderVisibility(f.store, { path: "9-archive/1-projects/pack/Sub (2)", visibility: "private" });
  await setVisibility(f.store, { path: "9-archive/1-projects/pack/Sub (2)/v0.md", visibility: "team" });
  const access = (path: string, kind: "folder" | "note", tier: "private" | "team") =>
    f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path, kind, tier });
  await access("9-archive", "folder", "team");
  await access("1-projects/pack/sub/h0.md", "note", "private");
  await access("9-archive/1-projects/pack/Sub (2)", "folder", "private");
  await access("9-archive/1-projects/pack/Sub (2)/v0.md", "note", "team");
  const archive = archiveIn(f);

  const made = await archive("1-projects/pack");

  expect(made.paths).toContain("9-archive/1-projects/pack/sub (3)");
  expect(await liveAt(f, "9-archive/1-projects/pack/sub (3)/h0.md")).toBe(true);
  expect(await liveAt(f, "9-archive/1-projects/pack/Sub (2)/v0.md")).toBe(true);
});
