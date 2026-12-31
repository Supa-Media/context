/**
 * Archive merges carrying hidden rows (`files.whole-folder-moves`): the caller-visible limit decisions and reply
 * count only what the caller can see, and hidden rows travel with their access rows (no FOLDER_TOO_LARGE leak).
 */
import { describe, expect, test } from "vitest";
import { internal } from "../../_generated/api";
import { archivePath } from "../../functions/lib/fileOps/archiving";
import { accessRowsOf } from "../../functions/lib/nodes/accessRows";
import { renderAccess } from "../../functions/lib/nodes/rowAccess";
import { canSee } from "../../functions/lib/privacy";
import { attachQueueMove } from "../../functions/lib/nodes/moveBarrier";
import { attachTreeListing } from "../../functions/lib/nodes/treeNames";
import { startRowMove } from "../../functions/lib/nodes/rowMoveStart";
import { bigFolder, keyedFixture, liveAt, NOTE_ID, treeOf } from "./keyedFixture.helpers";
import { forwardPath, readForwarding } from "../../../mcp/src/forwarding.js";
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

  test("a clean folder over 500 rows archives to a free Archive name through the paged move", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 501, 1000);
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.to).toBe("9-archive/1-projects/pack");
    expect(made.queued).toBe(501);
    expect(await liveAt(f, "9-archive/1-projects/pack/n0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/n500.md")).toBe(true);
    expect(await liveAt(f, "1-projects/pack")).toBe(false);
  });

  test("a clean merge over the batch cap refuses explicitly and changes nothing", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 501, 1000);
    await bigFolder(f, "9-archive/1-projects/pack", 1, 3000);
    const archive = archiveIn(f);
    const before = await treeOf(f);

    // One mutation cannot land 501 separate moves within Convex's transaction budget: the whole merge refuses,
    // as the same folder with hidden items does.
    await expect(archive("1-projects/pack")).rejects.toMatchObject({ code: "FOLDER_TOO_LARGE" });
    expect(await treeOf(f)).toEqual(before);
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

  test("an archive clash forwards the visible note to its visible destination, not the hidden item moved aside", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFiles(f, "1-projects/pack", 1, "a", 1100);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await childFiles(f, "9-archive/1-projects/pack", 1, "a", 3100);
    await setVisibility(f.store, { path: "9-archive/1-projects/pack/a0.md", visibility: "private" });
    const archive = archiveIn(f);

    await archive("1-projects/pack");

    expect(await liveAt(f, "9-archive/1-projects/pack/a0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/a0 (2).md")).toBe(true);
    const ledger = await readForwarding(f.store);
    expect(forwardPath(ledger, "1-projects/pack/a0.md")).toBe("9-archive/1-projects/pack/a0.md");
    expect(forwardPath(ledger, "9-archive/1-projects/pack/a0.md")).toBe("9-archive/1-projects/pack/a0 (2).md");
  });

  test("an archive clash with a hidden destination folder forwards the visible folder's notes to its visible name", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFolder(f, "1-projects/pack/inner", 1, 1100);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await childFolder(f, "9-archive/1-projects/pack/inner", 1, 3100);
    await setFolderVisibility(f.store, { path: "9-archive/1-projects/pack/inner", visibility: "private" });
    const archive = archiveIn(f);

    await archive("1-projects/pack");

    expect(await liveAt(f, "9-archive/1-projects/pack/inner/n0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/inner (2)/n0.md")).toBe(true);
    const ledger = await readForwarding(f.store);
    expect(forwardPath(ledger, "1-projects/pack/inner/n0.md")).toBe("9-archive/1-projects/pack/inner/n0.md");
    expect(forwardPath(ledger, "9-archive/1-projects/pack/inner/n0.md")).toBe("9-archive/1-projects/pack/inner (2)/n0.md");
  });

  test("an archive merge over the batch cap refuses upfront and changes nothing", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 500, 1000);
    await childFiles(f, "1-projects/pack", 1, "z", 2000);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await setVisibility(f.store, { path: "9-archive/1-projects/pack/z0.md", visibility: "private" });
    const archive = archiveIn(f);
    const before = await treeOf(f);

    // The 501 visible planned moves exceed the batch cap: refused before any write. A post-commit rollback is
    // covered by archiveMergeHiddenSplit.test.ts.
    await expect(archive("1-projects/pack")).rejects.toMatchObject({ code: "FOLDER_TOO_LARGE" });
    expect(await treeOf(f)).toEqual(before);
  });

  test("a visible note inside a hidden folder merges into the archive folder and is counted", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 1, 1000);
    await childFolder(f, "1-projects/pack/secret", 2, 2000);
    await setFolderVisibility(f.store, { path: "1-projects/pack/secret", visibility: "private" });
    await f.t.mutation(internal.functions.nodesAccess.consoleAccess, {
      workspaceId: f.ws,
      actorUserId: f.ownerId,
      path: "1-projects/pack/secret",
      kind: "folder",
      tier: "private",
    });
    // n0.md stays visible to the team by its own setting; n1.md stays hidden.
    await setVisibility(f.store, { path: "1-projects/pack/secret/n0.md", visibility: "team" });
    await setVisibility(f.store, { path: "1-projects/pack/secret/n1.md", visibility: "private" });
    await bigFolder(f, "9-archive/1-projects/pack", 1, 3000);
    await childFolder(f, "9-archive/1-projects/pack/secret", 0, 4000);
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.queued).toBe(2);
    expect(made.paths).toContain("9-archive/1-projects/pack/secret/n0.md");
    expect(made.paths.some((path) => path.includes("secret (2)"))).toBe(false);
    expect(made.paths.some((path) => path.includes("n1.md"))).toBe(false);
    expect(await liveAt(f, "9-archive/1-projects/pack/secret/n0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/secret/n1.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/secret (2)/n0.md")).toBe(false);
  });

  test("a hidden-only folder with a visible note merges and counts instead of the folder being numbered whole", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFolder(f, "1-projects/pack/secret", 1, 2000);
    await setFolderVisibility(f.store, { path: "1-projects/pack/secret", visibility: "private" });
    await f.t.mutation(internal.functions.nodesAccess.consoleAccess, {
      workspaceId: f.ws,
      actorUserId: f.ownerId,
      path: "1-projects/pack/secret",
      kind: "folder",
      tier: "private",
    });
    await setVisibility(f.store, { path: "1-projects/pack/secret/n0.md", visibility: "team" });
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.queued).toBe(1);
    expect(made.paths).toEqual(["9-archive/1-projects/pack/secret"]);
    expect(await liveAt(f, "9-archive/1-projects/pack/secret/n0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack (2)")).toBe(false);
  });

  test("resuming a chunked whole-folder move with the switch off refuses while hidden rows remain", async () => {
    const f = await keyedFixture();
    await bigFolder(f, "1-projects/pack", 500, 1000);
    await childFiles(f, "1-projects/pack", 1, "h", 2000);
    await setVisibility(f.store, { path: "1-projects/pack/h0.md", visibility: "private" });
    await f.t.mutation(internal.functions.nodesAccess.consoleAccess, {
      workspaceId: f.ws,
      actorUserId: f.ownerId,
      path: "1-projects/pack/h0.md",
      kind: "note",
      tier: "private",
    });
    const started = await f.t.mutation(internal.functions.nodeRowMoves.rowMove, {
      workspaceId: f.ws,
      from: "1-projects/pack",
      to: "3-resources/moved",
      privacyEtag: await f.t.query(internal.functions.nodesAccess.privacyEtagNow, { workspaceId: f.ws }),
      chunk: { scope: "team", grantedNames: [] },
      wholeFolder: true,
      now: Date.now(),
    });
    expect(started).toMatchObject({ ok: true, kind: "folder" });
    expect(await liveAt(f, "1-projects/pack")).toBe(false);

    await expect(startRowMove(f.ctx, {
      workspaceId: f.ws,
      store: f.store,
      from: "1-projects/pack",
      to: "3-resources/moved",
      clearance: TEAM,
      now: Date.now(),
    })).rejects.toMatchObject({ code: "CONFLICT", message: "That folder cannot move in one step." });
    expect(await liveAt(f, "3-resources/moved/h0.md")).toBe(false);
    expect(await liveAt(f, "1-projects/pack/h0.md")).toBe(true);
  });

  test("a hidden note inheriting private from a hidden folder keeps its access when merged into a visible archive folder", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFolder(f, "1-projects/pack/secret", 0, 2000);
    await childFiles(f, "1-projects/pack/secret", 1, "vis", 2100);
    await childFiles(f, "1-projects/pack/secret", 1, "hidden", 2200);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await childFolder(f, "9-archive/1-projects/pack/secret", 0, 3100);
    await setFolderVisibility(f.store, { path: "1-projects/pack/secret", visibility: "private" });
    await setVisibility(f.store, { path: "1-projects/pack/secret/vis0.md", visibility: "team" });
    await setFolderVisibility(f.store, { path: "9-archive", visibility: "team" });
    const access = (path: string, kind: "folder" | "note", tier: "private" | "team") =>
      f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path, kind, tier });
    await access("1-projects/pack/secret", "folder", "private");
    await access("1-projects/pack/secret/vis0.md", "note", "team");
    await access("9-archive", "folder", "team");
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.to).toBe("9-archive/1-projects/pack/secret/vis0.md");
    expect(made.queued).toBe(1);
    expect(await liveAt(f, "9-archive/1-projects/pack/secret/hidden0.md")).toBe(true);
    const rows = await f.t.run(async (ctx) => await accessRowsOf(ctx, f.ws));
    const judged = renderAccess(rows, "member");
    expect(canSee("9-archive/1-projects/pack/secret/hidden0.md", "team", judged.rules, judged.overrides, new Set())).toBe(false);
    expect(canSee("9-archive/1-projects/pack/secret/hidden0.md", "private", judged.rules, judged.overrides, new Set())).toBe(true);
    expect(canSee("9-archive/1-projects/pack/secret/vis0.md", "team", judged.rules, judged.overrides, new Set())).toBe(true);
  });

  test("a whole-folder archive refuses a destination case twin before anything moves", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 1, 1000);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await childFiles(f, "9-archive/1-projects/pack", 1, "N", 3100);
    const archive = archiveIn(f);
    const before = await treeOf(f);

    await expect(archive("1-projects/pack")).rejects.toMatchObject({ code: "DESTINATION_EXISTS" });
    expect(await treeOf(f)).toEqual(before);
  });

  test("a whole-folder archive refuses one of the Inbox's own folders before anything moves", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await f.t.run(async (ctx) => {
      await ctx.db.insert("nodes", { workspaceId: f.ws, noteId: NOTE_ID(8800), path: "inbox", name: "inbox", kind: "folder", role: "inbox", observedAt: 1 });
      await ctx.db.insert("nodes", { workspaceId: f.ws, noteId: NOTE_ID(8801), path: "inbox/email", name: "email", kind: "folder", observedAt: 1 });
    });
    await setFolderVisibility(f.store, { path: "inbox/email", visibility: "team" });
    const archive = archiveIn(f);

    await expect(archive("inbox/email")).rejects.toMatchObject({ code: "PATH_INVALID" });
    expect(await liveAt(f, "inbox/email")).toBe(true);
    expect(await liveAt(f, "9-archive/inbox/email")).toBe(false);
  });

  test("a whole-folder archive refuses a plumbing path before anything moves", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 1, 1000);
    await childFiles(f, "1-projects/pack", 1, ".dot", 1100);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    const archive = archiveIn(f);
    const before = await treeOf(f);

    await expect(archive("1-projects/pack")).rejects.toMatchObject({ code: "PATH_INVALID" });
    expect(await treeOf(f)).toEqual(before);
  });

  test("an over-cap visible child archives onto a hidden destination name: displacement runs first and the large arrival lands plain", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFolder(f, "1-projects/pack/secret", 501, 1100);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await childFolder(f, "9-archive/1-projects/pack/secret", 1, 3100);
    await setFolderVisibility(f.store, { path: "9-archive/1-projects/pack/secret", visibility: "private" });
    await f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path: "9-archive", kind: "folder", tier: "team" });
    await f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path: "9-archive/1-projects/pack/secret", kind: "folder", tier: "private" });
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.to).toBe("9-archive/1-projects/pack/secret");
    expect(made.queued).toBe(501);
    expect(await liveAt(f, "9-archive/1-projects/pack/secret/n0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/secret/n500.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/secret (2)/n0.md")).toBe(true);
    expect(await liveAt(f, "1-projects/pack/secret")).toBe(false);
  });

  test("a mixed large batch refuses before moving anything when a later large move is not the mover's to make", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFolder(f, "1-projects/pack/big1", 501, 1100);
    await childFolder(f, "1-projects/pack/big2", 501, 2000);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path: "9-archive", kind: "folder", tier: "team" });
    const token = `@#${NOTE_ID(1000 - 1)}`;
    // pack is shared by a list; big1 is open to the team by its own setting, while big2 inherits pack's list and
    // has no record of its own. Moving big2 into the team-visible Archive by a non-owner would open it to new people.
    const set = await f.t.mutation(internal.functions.nodesAccess.setAccess, {
      workspaceId: f.ws,
      path: "1-projects/pack",
      base: "private",
      grantees: [{ kind: "user", userId: f.ownerId, role: "view" }],
      actor: { userId: f.ownerId, role: "owner" },
    });
    expect(set).toMatchObject({ ok: true });
    await f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path: "1-projects/pack/big1", kind: "folder", tier: "team" });
    const clearance = { scope: "team" as const, names: new Set([token]) };
    const args = { workspaceId: f.ws, scope: "team" as const, operation: { kind: "archive" as const } };
    attachQueueMove(f.ctx, args, f.store, f.store);
    attachTreeListing(f.ctx, f.ws, f.store);
    const before = await treeOf(f);

    await expect(archivePath(f.store, { path: "1-projects/pack", clearance, now: Date.now(), wholeFolder: true })).rejects.toMatchObject({ code: "MOVE_NOT_ALLOWED" });
    expect(await treeOf(f)).toEqual(before);
    expect(await liveAt(f, "9-archive/1-projects/pack/big1/n0.md")).toBe(false);
  });

  test("a team editor archiving a list-shared folder is refused MOVE_NOT_ALLOWED after the hidden destination is displaced first", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFolder(f, "1-projects/pack/secret", 1, 1100);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await childFolder(f, "9-archive/1-projects/pack/secret", 1, 3100);
    await setFolderVisibility(f.store, { path: "9-archive/1-projects/pack/secret", visibility: "private" });
    const access = (path: string, kind: "folder" | "note", tier: "private" | "team") =>
      f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path, kind, tier });
    await access("9-archive", "folder", "team");
    await access("9-archive/1-projects/pack/secret", "folder", "private");
    // pack is shared by a list in the rows, and secret inherits it (no record of its own).
    const shared = await f.t.mutation(internal.functions.nodesAccess.setAccess, {
      workspaceId: f.ws,
      path: "1-projects/pack",
      base: "private",
      grantees: [{ kind: "user", userId: f.ownerId, role: "view" }],
      actor: { userId: f.ownerId, role: "owner" },
    });
    expect(shared).toMatchObject({ ok: true });
    const args = { workspaceId: f.ws, scope: TEAM.scope, operation: { kind: "archive" as const } };
    attachQueueMove(f.ctx, args, f.store, f.store);
    attachTreeListing(f.ctx, f.ws, f.store);
    const before = await treeOf(f);

    await expect(archivePath(f.store, { path: "1-projects/pack", clearance: TEAM, now: Date.now(), wholeFolder: true })).rejects.toMatchObject({ code: "MOVE_NOT_ALLOWED" });
    expect(await treeOf(f)).toEqual(before);
  });

  test("a hidden source item whose name twins a visible destination sibling is numbered aside, keeping the visible twin team-visible", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFiles(f, "1-projects/pack", 1, "n", 1100);
    await childFiles(f, "1-projects/pack", 1, "secret", 1200);
    await setVisibility(f.store, { path: "1-projects/pack/secret0.md", visibility: "private" });
    const access = (path: string, kind: "folder" | "note", tier: "private" | "team") =>
      f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path, kind, tier });
    await access("1-projects/pack/secret0.md", "note", "private");
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await childFiles(f, "9-archive/1-projects/pack", 1, "Secret", 3100);
    await access("9-archive", "folder", "team");
    await access("9-archive/1-projects/pack/Secret0.md", "note", "team");
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.queued).toBe(1);
    expect(made.paths).toEqual(["9-archive/1-projects/pack/n0.md"]);
    expect(await liveAt(f, "9-archive/1-projects/pack/n0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/secret0.md")).toBe(false);
    expect(await liveAt(f, "9-archive/1-projects/pack/secret0 (2).md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/Secret0.md")).toBe(true);
    const rows = await f.t.run(async (ctx) => await accessRowsOf(ctx, f.ws));
    const judged = renderAccess(rows, "member");
    // The visible twin keeps team access; the hidden twin stays private at its numbered name.
    expect(canSee("9-archive/1-projects/pack/Secret0.md", "team", judged.rules, judged.overrides, new Set())).toBe(true);
    expect(canSee("9-archive/1-projects/pack/secret0 (2).md", "team", judged.rules, judged.overrides, new Set())).toBe(false);
    expect(canSee("9-archive/1-projects/pack/secret0 (2).md", "private", judged.rules, judged.overrides, new Set())).toBe(true);
  });

  test("hidden rows across small children do not count against the batch cap", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFiles(f, "1-projects/pack", 1, "n", 1100);
    await childFolder(f, "1-projects/pack/h1", 300, 2000);
    await childFolder(f, "1-projects/pack/h2", 300, 3000);
    await setFolderVisibility(f.store, { path: "1-projects/pack/h1", visibility: "private" });
    await setFolderVisibility(f.store, { path: "1-projects/pack/h2", visibility: "private" });
    await f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path: "1-projects/pack/h1", kind: "folder", tier: "private" });
    await f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path: "1-projects/pack/h2", kind: "folder", tier: "private" });
    await bigFolder(f, "9-archive/1-projects/pack", 1, 4000);
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.queued).toBe(1);
    expect(await liveAt(f, "9-archive/1-projects/pack/n0 (2).md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/h1/n0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/h2/n0.md")).toBe(true);
  });

  test("a hidden destination folder holding a visible note is split: hidden rows aside, the visible note stays put", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFolder(f, "1-projects/pack/sub", 1, 1100);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await childFolder(f, "9-archive/1-projects/pack/sub", 0, 3100);
    await childFiles(f, "9-archive/1-projects/pack/sub", 1, "h", 3200);
    await childFiles(f, "9-archive/1-projects/pack/sub", 1, "v", 3300);
    await setFolderVisibility(f.store, { path: "9-archive/1-projects/pack/sub", visibility: "private" });
    await f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path: "9-archive/1-projects/pack/sub", kind: "folder", tier: "private" });
    await setVisibility(f.store, { path: "9-archive/1-projects/pack/sub/v0.md", visibility: "team" });
    await f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path: "9-archive", kind: "folder", tier: "team" });
    await f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path: "9-archive/1-projects/pack/sub/v0.md", kind: "note", tier: "team" });
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.paths).toContain("9-archive/1-projects/pack/sub/n0.md");
    // The visible note stays where the caller saw it; the hidden content moved aside.
    expect(await liveAt(f, "9-archive/1-projects/pack/sub/v0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/sub/n0.md")).toBe(true);
    const rows = await f.t.run(async (ctx) => await accessRowsOf(ctx, f.ws));
    const judged = renderAccess(rows, "member");
    expect(canSee("9-archive/1-projects/pack/sub/v0.md", "team", judged.rules, judged.overrides, new Set())).toBe(true);
    // The hidden note is not visible, and it moved aside with the hidden folder.
    expect(await liveAt(f, "9-archive/1-projects/pack/sub/h0.md")).toBe(false);
    expect(canSee("9-archive/1-projects/pack/sub (2)/h0.md", "team", judged.rules, judged.overrides, new Set())).toBe(false);
    expect(await liveAt(f, "9-archive/1-projects/pack/sub (2)/h0.md")).toBe(true);
  });

});
