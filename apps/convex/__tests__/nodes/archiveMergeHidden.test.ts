/**
 * Archive merges carrying hidden rows (`files.whole-folder-moves`): the caller-visible limit decisions and reply
 * count only what the caller can see, and hidden rows travel with their access rows (no FOLDER_TOO_LARGE leak).
 */
import { describe, expect, test } from "vitest";
import { internal } from "../../_generated/api";
import { archivePath } from "../../functions/lib/fileOps/archiving";
import { attachQueueMove } from "../../functions/lib/nodes/moveBarrier";
import { attachTreeListing } from "../../functions/lib/nodes/treeNames";
import { startRowMove } from "../../functions/lib/nodes/rowMoveStart";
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

/** A folder row under `folder` with `count` files, wired by parent id so the tree lists it beneath the folder. */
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

/** `count` files directly in `folder`, named `<prefix><n>.md`. */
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

function archiveIn(f: Fixture) {
  const args = { workspaceId: f.ws, scope: TEAM.scope, operation: { kind: "archive" as const } };
  attachQueueMove(f.ctx, args, f.store, f.store);
  attachTreeListing(f.ctx, f.ws, f.store);
  return (path: string) => archivePath(f.store, { path, clearance: TEAM, now: Date.now(), wholeFolder: true });
}

describe("an archive merge carrying hidden rows", () => {
  test("499 visible notes plus 2 hidden notes archive in one step, as the same folder with nothing hidden does", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 499, 1000);
    await childFiles(f, "1-projects/pack", 2, "h", 2000);
    await setVisibility(f.store, { path: "1-projects/pack/h0.md", visibility: "private" });
    await setVisibility(f.store, { path: "1-projects/pack/h1.md", visibility: "private" });
    await bigFolder(f, "9-archive/1-projects/pack", 1, 3000);
    const archive = archiveIn(f);

    const hidden = await archive("1-projects/pack");

    // Before the fix this threw FOLDER_TOO_LARGE: 499 visible plus 2 hidden moves summed past 500.
    expect(hidden.from).toBe("1-projects/pack");
    expect(hidden.to).toBe("9-archive/1-projects/pack");
    expect(hidden.paths.length).toBe(499);
    expect(hidden.queued).toBe(499);
    expect(hidden.paths.some((path) => path.includes("/h"))).toBe(false);
    expect(await liveAt(f, "9-archive/1-projects/pack/n0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/h0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/h1.md")).toBe(true);
    expect(await liveAt(f, "1-projects/pack")).toBe(false);
  });

  test("a folder the caller sees as empty archives to a numbered name, as an empty one does, hidden rows or not", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/empty", 0, 1000);
    await bigFolder(f, "9-archive/1-projects/empty", 1, 2000);
    await bigFolder(f, "1-projects/hidden-only", 0, 3000);
    await childFiles(f, "1-projects/hidden-only", 1, "h", 4000);
    await setVisibility(f.store, { path: "1-projects/hidden-only/h0.md", visibility: "private" });
    await bigFolder(f, "9-archive/1-projects/hidden-only", 1, 5000);
    const archive = archiveIn(f);

    const empty = await archive("1-projects/empty");
    const hidden = await archive("1-projects/hidden-only");

    expect(empty.to).toBe("9-archive/1-projects/empty (2)");
    expect(hidden.to).toBe("9-archive/1-projects/hidden-only (2)");
    expect(hidden.queued).toBe(empty.queued);
    expect(hidden.paths).toEqual(["9-archive/1-projects/hidden-only (2)"]);
    expect(await liveAt(f, "9-archive/1-projects/hidden-only (2)/h0.md")).toBe(true);
    expect(await liveAt(f, "1-projects/hidden-only")).toBe(false);
  });

  test("a hidden destination folder over 500 rows in total is displaced aside without refusing the visible archive", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFolder(f, "1-projects/pack/secret", 400, 1100);
    await bigFolder(f, "9-archive/1-projects/pack", 1, 3000);
    await childFolder(f, "9-archive/1-projects/pack/secret", 150, 3100);
    // The destination folder is hidden from the team caller; its 150 notes travel aside to `secret (2)`.
    await setFolderVisibility(f.store, { path: "9-archive/1-projects/pack/secret", visibility: "private" });
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.paths).toEqual(["9-archive/1-projects/pack/secret"]);
    expect(made.queued).toBe(400);
    expect(await liveAt(f, "9-archive/1-projects/pack/secret/n0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/secret (2)/n0.md")).toBe(true);
  });

  test("a hidden folder over 500 rows travels without changing the visible answer", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 1, 1000);
    await childFolder(f, "1-projects/pack/vault", 501, 3000);
    await setFolderVisibility(f.store, { path: "1-projects/pack/vault", visibility: "private" });
    await bigFolder(f, "9-archive/1-projects/pack", 1, 5000);
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.paths).toEqual(["9-archive/1-projects/pack/n0 (2).md"]);
    expect(made.queued).toBe(1);
    expect(await liveAt(f, "9-archive/1-projects/pack/vault/n0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/vault/n500.md")).toBe(true);
  });

  test("a clean folder over 500 rows still merges into Archive, as the old one-by-one merge did", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 501, 1000);
    await bigFolder(f, "9-archive/1-projects/pack", 1, 3000);
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.paths.length).toBe(501);
    expect(made.queued).toBe(501);
    expect(await liveAt(f, "9-archive/1-projects/pack/n0 (2).md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/n500.md")).toBe(true);
    expect(await liveAt(f, "1-projects/pack")).toBe(false);
  });

  test("a paged whole-folder move counts visible notes inside a subfolder it cannot list", async () => {
    const f = await keyedFixture();
    await bigFolder(f, "1-projects/pack", 500, 1000);
    await childFolder(f, "1-projects/pack/secret", 100, 3000);
    await setFolderVisibility(f.store, { path: "1-projects/pack/secret", visibility: "private" });
    await f.t.mutation(internal.functions.nodesAccess.consoleAccess, {
      workspaceId: f.ws,
      actorUserId: f.ownerId,
      path: "1-projects/pack/secret",
      kind: "folder",
      tier: "private",
    });
    // The 100 notes inside stay visible to the team by their own setting.
    for (let index = 0; index < 100; index += 1) {
      await setVisibility(f.store, { path: `1-projects/pack/secret/n${index}.md`, visibility: "team" });
    }

    const made = await startRowMove(f.ctx, {
      workspaceId: f.ws,
      store: f.store,
      from: "1-projects/pack",
      to: "3-resources/moved",
      clearance: TEAM,
      now: Date.now(),
      wholeFolder: true,
    });

    expect(made?.queued).toBe(600);
    expect(made?.moved?.length).toBe(600);
    expect(made?.moved?.some((pair) => pair.from === "1-projects/pack/secret/n0.md")).toBe(true);
    expect(await liveAt(f, "3-resources/moved/secret/n99.md")).toBe(true);
    expect(await liveAt(f, "1-projects/pack")).toBe(false);
  });

  test("a whole-folder move over 500 rows carries its hidden rows too, in the paged move", async () => {
    const f = await keyedFixture();
    await bigFolder(f, "1-projects/pack", 500, 1000);
    await childFolder(f, "1-projects/pack/vault", 2, 3000);
    await setFolderVisibility(f.store, { path: "1-projects/pack/vault", visibility: "private" });
    await f.t.mutation(internal.functions.nodesAccess.consoleAccess, {
      workspaceId: f.ws,
      actorUserId: f.ownerId,
      path: "1-projects/pack/vault",
      kind: "folder",
      tier: "private",
    });

    const made = await startRowMove(f.ctx, {
      workspaceId: f.ws,
      store: f.store,
      from: "1-projects/pack",
      to: "3-resources/moved",
      clearance: TEAM,
      now: Date.now(),
      wholeFolder: true,
    });

    expect(made?.queued).toBe(500);
    expect(made?.moved?.length).toBe(500);
    expect(await liveAt(f, "3-resources/moved/vault/n0.md")).toBe(true);
    expect(await liveAt(f, "3-resources/moved/vault/n1.md")).toBe(true);
    expect(await liveAt(f, "1-projects/pack/vault/n0.md")).toBe(false);
    expect(await liveAt(f, "1-projects/pack")).toBe(false);
  });
});
