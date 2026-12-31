/**
 * Emptying the trash where a workspace's notes live in its object (`functions/lib/trash/objectErase.ts`, and the
 * branch `eraseWorkspaceTrash` takes when `workspaceObjectHomes` says `object`; decided by the owner, 2026-11-02;
 * `docs/decisions/storage-and-credentials/background-tree-writers.md`).
 *
 * The object holds the rows: it says what is due (`ws.trash.due`) and erases that stamp folder a page at a time
 * (`ws.write.erase`). Both are fakes here, standing on this test's rows as the object's own. Each page's keys are
 * recorded for the bucket half, and the folder's last page writes its audit line. No mark is opened.
 *
 * Sabotage (temporary local edit, reverted): make `eraseWorkspaceTrash` ignore the home, so it always takes the old
 * claim path → "the object is asked to erase exactly the due folder" fails, and so does every other case that
 * expects the object to be called.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../../_generated/api";
import { executeOperation } from "../../functions/lib/filesFns/executeOperation";
import { attachQueueMove } from "../../functions/lib/nodes/moveBarrier";
import { nodePaths } from "../../functions/lib/nodes/paths";
import { stampFolderOf, stampTimeOf } from "../../functions/lib/trash/bin";
import { eraseWorkspaceTrash } from "../../functions/lib/trash/erase";
import { keysOf, eraseInObject, type ObjectEraser } from "../../functions/lib/trash/objectErase";
import { OWNER, type Fixture } from "../nodes/moveFixture.helpers";
import { bigFolder, keyedFixture, rowOf } from "../nodes/keyedFixture.helpers";
import { putOnObject } from "../treeCopyStop.helpers";

const DAY = 24 * 60 * 60 * 1000;
type Moved = { kind: "moved"; from: string; to: string };
type FileOut = { noteId: string | null; storageKey: string | null };

afterEach(() => {
  vi.restoreAllMocks();
});

/** Trash `path` as the console does, at `now`, with the trail the console writes (copied from `emptying.test.ts`). */
async function trash(f: Fixture, path: string, now = Date.now()): Promise<string> {
  const args = { workspaceId: f.ws, scope: OWNER.scope, operation: { kind: "trash" } };
  attachQueueMove(f.ctx, args, f.store, f.store);
  const moved = (await executeOperation(f.store, OWNER, { kind: "trash", path }, now)) as Moved;
  await f.t.run(async (ctx) => {
    await ctx.db.insert("auditEvents", {
      workspaceId: f.ws,
      actorUserId: f.ownerId,
      action: "file.archive",
      paths: [path, moved.to],
      at: now + 50,
      details: { files: 1, recoverable: true, trash: true },
    });
  });
  return moved.to;
}

async function setHome(f: Fixture, home: "object" | "bucket" = "object") {
  await f.t.run(async (ctx) => {
    await ctx.db.insert("workspaceObjectHomes", { workspaceId: f.ws, home, since: Date.now() });
  });
}

/** The file rows beneath a trashed folder or note's stamp folder: what the object would list as erased. */
async function filesUnder(f: Fixture, folder: string): Promise<FileOut[]> {
  return await f.t.run(async (ctx) => {
    const paths = await nodePaths(ctx.db, f.ws);
    const rows = await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", f.ws)).collect();
    const out: FileOut[] = [];
    for (const row of rows) {
      if (row.kind !== "file" || row.goneAt !== undefined) continue;
      const path = await paths.pathOf(row);
      if (path !== null && path.startsWith(`${folder}/`)) out.push({ noteId: row.noteId ?? null, storageKey: row.storageKey ?? null });
    }
    return out;
  });
}

/** The object removes these rows, the folder with its files. */
async function removeRows(f: Fixture, folder: string) {
  await f.t.run(async (ctx) => {
    const paths = await nodePaths(ctx.db, f.ws);
    const rows = await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", f.ws)).collect();
    for (const row of rows) {
      const path = await paths.pathOf(row);
      if (path === folder || (path !== null && path.startsWith(`${folder}/`))) await ctx.db.delete(row._id);
    }
  });
}

/** The page's answer as the object would give it: `ok` with the page, or `MIRROR_PENDING` beside it. */
const page = (files: FileOut[], more: boolean) => ({ ok: true, count: files.length, more, files });

const dueIn = (f: Fixture) => ({
  /** `ws.trash.due`: the oldest stamp folder past its 30 days that is still there. */
  due: async () => ({
    served: true,
    folder: await f.t.run(async (ctx) => {
      const paths = await nodePaths(ctx.db, f.ws);
      const due = new Set<string>();
      for (const row of await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", f.ws)).collect()) {
        const folder = stampFolderOf((await paths.pathOf(row)) ?? "");
        const at = folder === null ? null : stampTimeOf(folder.slice(folder.lastIndexOf("/") + 1));
        if (folder !== null && at !== null && at < Date.now() - 30 * DAY) due.add(folder);
      }
      return [...due].sort()[0] ?? null;
    }),
  }),
});

/**
 * A fake `ws.write.erase`. Each call takes the next reply: an Error is thrown, anything else is the answer. A reply
 * that ends the folder (`more: false`, or `MIRROR_PENDING` with one) also removes the folder's rows.
 */
function objectOf(f: Fixture, replies: Array<unknown | Error>) {
  const calls: Array<{ path: string }> = [];
  const client: ObjectEraser = {
    trash: dueIn(f),
    write: {
      erase: async (body) => {
        calls.push(body);
        const answer = replies[calls.length - 1];
        if (answer instanceof Error) throw answer;
        const held = answer as { ok?: unknown; more?: unknown; answer?: { more?: unknown } } | null;
        const finalPage = held?.ok === true ? held.more === false : held?.answer?.more === false;
        if (finalPage) await removeRows(f, body.path);
        return answer;
      },
    },
  };
  return { client, calls };
}

/** The keyed trash's bucket half, where the keys' bytes are seeded so a deletion is visible. */
function seedBytes(f: Fixture, files: FileOut[]) {
  for (const file of files) if (file.storageKey) f.store.seed(file.storageKey, `bytes of ${file.storageKey}\n`);
}

const failingOpen = async () => {
  throw Object.assign(new Error("down"), { code: "STORAGE_UNAVAILABLE" });
};

const audits = (f: Fixture, action: string) =>
  f.t.run(async (ctx) => (await ctx.db.query("auditEvents").collect()).filter((event) => event.action === action));

const erasures = (f: Fixture) => f.t.run(async (ctx) => await ctx.db.query("trashErasures").collect());

const marks = (f: Fixture) => f.t.run(async (ctx) => await ctx.db.query("workspaceObjectMarks").collect());
const unmarked = (f: Fixture) => f.t.run(async (ctx) => await ctx.db.query("workspaceObjectUnmarked").collect());

describe("emptying the trash where the notes live in the object", () => {
  test("a due stamp folder is erased by the object, and the bucket half finishes its keys", async () => {
    const f = await keyedFixture();
    const key = await trash(f, "1-projects/keep.md", Date.now() - 31 * DAY);
    const folder = stampFolderOf(key)!;
    const [file] = await filesUnder(f, folder);
    expect(file.storageKey).toBeTruthy();
    seedBytes(f, [file]);
    await setHome(f);
    const { client, calls } = objectOf(f, [page([file], false)]);

    // The bucket is down the first time: the object has removed the rows, so the erasure must be recorded and kept.
    const failed = await eraseWorkspaceTrash(f.ctx, f.ws, failingOpen, async () => client);
    expect(failed).toEqual({ claimed: 1, finished: 0, failed: 1 });
    expect(calls).toEqual([{ path: folder }]);
    expect(await erasures(f)).toMatchObject([{ folder, path: folder, keys: [file.storageKey], histories: [], attempts: 1 }]);
    expect(f.store.snapshot()[file.storageKey!]).toBeDefined();

    // The next pass finishes it, and the object is not asked again: the folder is gone.
    expect(await eraseWorkspaceTrash(f.ctx, f.ws, async () => f.store, async () => client)).toEqual({ claimed: 0, finished: 1, failed: 0 });
    expect(calls).toEqual([{ path: folder }]);
    expect(f.store.snapshot()[file.storageKey!]).toBeUndefined();
    expect(await erasures(f)).toEqual([]);
    expect(await f.t.run(async (ctx) => (await ctx.db.query("nodes").collect()).some((row) => row.goneAt === undefined && row.kind === "folder" && row.name === folder.slice(folder.lastIndexOf("/") + 1)))).toBe(false);

    // No mark is opened and nothing is recorded as unmarked: the object was told by being the one that writes.
    expect(await marks(f)).toEqual([]);
    expect(await unmarked(f)).toEqual([]);

    const deletes = await audits(f, "file.delete");
    expect(deletes).toHaveLength(1);
    expect(deletes[0]).toMatchObject({ workspaceId: f.ws, paths: [folder], details: { files: 1, erasedFromTrash: true } });
  });

  test("a folder the object pages is erased page by page: the same folder is asked again, and both pages' keys go", async () => {
    const f = await keyedFixture();
    const key = await trash(f, "1-projects/launch", Date.now() - 31 * DAY);
    const folder = stampFolderOf(key)!;
    const files = await filesUnder(f, folder);
    expect(files.length).toBeGreaterThanOrEqual(2);
    seedBytes(f, files);
    await setHome(f);
    const first = files.slice(0, 1);
    const second = files.slice(1);
    const { client, calls } = objectOf(f, [page(first, true), page(second, false)]);

    // Two object pages, one record for the folder (`trashObject.begin`), finished once.
    expect(await eraseWorkspaceTrash(f.ctx, f.ws, async () => f.store, async () => client)).toEqual({ claimed: 2, finished: 1, failed: 0 });

    expect(calls).toEqual([{ path: folder }, { path: folder }]);
    for (const file of files) expect(f.store.snapshot()[file.storageKey!]).toBeUndefined();
    expect(await erasures(f)).toEqual([]);
    // One audit line for the folder, on its last page, counting every file of both pages.
    const deletes = await audits(f, "file.delete");
    expect(deletes).toHaveLength(1);
    expect(deletes[0]).toMatchObject({ paths: [folder], details: { files: files.length, erasedFromTrash: true } });
  });

  test("a page the mirror is behind on (MIRROR_PENDING, with the answer beside it) still records and deletes its keys", async () => {
    const f = await keyedFixture();
    const key = await trash(f, "1-projects/keep.md", Date.now() - 31 * DAY);
    const folder = stampFolderOf(key)!;
    const [file] = await filesUnder(f, folder);
    seedBytes(f, [file]);
    await setHome(f);
    const pending = { ok: false, code: "MIRROR_PENDING", answer: page([file], false) };
    const { client, calls } = objectOf(f, [pending]);

    const failed = await eraseWorkspaceTrash(f.ctx, f.ws, failingOpen, async () => client);
    expect(failed).toEqual({ claimed: 1, finished: 0, failed: 1 });
    expect(await erasures(f)).toMatchObject([{ folder, keys: [file.storageKey] }]);

    expect(await eraseWorkspaceTrash(f.ctx, f.ws, async () => f.store, async () => client)).toEqual({ claimed: 0, finished: 1, failed: 0 });
    expect(calls).toEqual([{ path: folder }]);
    expect(f.store.snapshot()[file.storageKey!]).toBeUndefined();
    expect(await erasures(f)).toEqual([]);
    expect(await audits(f, "file.delete")).toHaveLength(1);
  });

  test("a refusal deletes nothing and audits nothing, its record held back from the bucket half; a thrown error does the same", async () => {
    const f = await keyedFixture();
    const key = await trash(f, "1-projects/keep.md", Date.now() - 31 * DAY);
    const folder = stampFolderOf(key)!;
    const [file] = await filesUnder(f, folder);
    seedBytes(f, [file]);
    await setHome(f);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const refused = objectOf(f, [{ ok: false, code: "NOT_FOUND" }]);
    expect(await eraseWorkspaceTrash(f.ctx, f.ws, async () => f.store, async () => refused.client)).toEqual({ claimed: 0, finished: 0, failed: 0 });
    expect(refused.calls).toEqual([{ path: folder }]);

    const thrown = objectOf(f, [Object.assign(new Error("down"), { name: "TypeError" })]);
    expect(await eraseWorkspaceTrash(f.ctx, f.ws, async () => f.store, async () => thrown.client)).toEqual({ claimed: 0, finished: 0, failed: 0 });
    expect(thrown.calls).toEqual([{ path: folder }]);
    expect(log).toHaveBeenCalledWith("trash.object_erase_failed", expect.anything());

    // The record made before the object was asked stays held back: the object never said it erased
    // anything, and the bytes stay for a restore.
    expect(await erasures(f)).toMatchObject([{ folder, objectPending: true }]);
    expect(f.store.snapshot()[file.storageKey!]).toBeDefined();
    expect(await audits(f, "file.delete")).toEqual([]);
    // The trash is still there and still due: the next pass asks the object again.
    expect(await rowOf(f, key)).toMatchObject({ kind: "file" });
    expect(await marks(f)).toEqual([]);
  });

  test("a run that dies after the object erased, before it recorded, leaves the bytes: a leak, never a wrong delete", async () => {
    const f = await keyedFixture();
    const key = await trash(f, "1-projects/keep.md", Date.now() - 31 * DAY);
    const folder = stampFolderOf(key)!;
    const [file] = await filesUnder(f, folder);
    seedBytes(f, [file]);
    await setHome(f);
    vi.spyOn(console, "error").mockImplementation(() => {});
    // The object took the erase, but its answer never reached the run.
    const dying: ObjectEraser = {
      trash: dueIn(f),
      write: {
        erase: async ({ path }) => {
          await removeRows(f, path);
          throw Object.assign(new Error("the run stopped"), { name: "AbortError" });
        },
      },
    };
    await eraseWorkspaceTrash(f.ctx, f.ws, async () => f.store, async () => dying);

    // Nothing is due any more, and nothing here knows which keys went: the record stays held back.
    const idle = objectOf(f, []);
    expect(await eraseWorkspaceTrash(f.ctx, f.ws, async () => f.store, async () => idle.client)).toEqual({ claimed: 0, finished: 0, failed: 0 });
    expect(idle.calls).toEqual([]);
    expect(f.store.snapshot()[file.storageKey!]).toBeDefined();
    expect(await erasures(f)).toMatchObject([{ folder, keys: [], objectPending: true }]);
  });

  test("50 records still waiting on the object do not hide a confirmed bucket erasure", async () => {
    const f = await keyedFixture();
    const id = await f.t.run(async (ctx) => {
      const base = { workspaceId: f.ws, keys: [], histories: [], claimedAt: 0, attempts: 0 };
      for (let i = 0; i < 50; i++) {
        const folder = `.context/trash/${i}`;
        await ctx.db.insert("trashErasures", { ...base, folder, path: folder, objectPending: true, mirrorKeys: [`notes/${i}.md`] });
      }
      return await ctx.db.insert("trashErasures", { ...base, folder: "ready", path: "ready", keys: ["notes/ready.md"] });
    });
    expect(await f.t.query(internal.functions.trash.pendingErasures, { workspaceId: f.ws })).toEqual([{ id, keys: ["notes/ready.md"], histories: [] }]);
  });

  test("a file with no storage key is erased at its note's key, and a bad note id is dropped", async () => {
    const f = await keyedFixture();
    const key = await trash(f, "1-projects/keep.md", Date.now() - 31 * DAY);
    const folder = stampFolderOf(key)!;
    const noteId = (await rowOf(f, key)).noteId!;
    const { client } = objectOf(f, [page([{ noteId, storageKey: null }], false)]);
    await setHome(f);

    expect(await eraseWorkspaceTrash(f.ctx, f.ws, async () => f.store, async () => client)).toEqual({ claimed: 1, finished: 1, failed: 0 });
    expect(await audits(f, "file.delete")).toMatchObject([{ paths: [folder] }]);
  });

  test("a workspace whose notes are in the bucket never calls the object: the old claim path empties it", async () => {
    const f = await keyedFixture();
    const key = await trash(f, "1-projects/keep.md", Date.now() - 31 * DAY);
    const storageKey = (await rowOf(f, key)).storageKey!;
    const { client, calls } = objectOf(f, []);

    expect(await eraseWorkspaceTrash(f.ctx, f.ws, async () => f.store, async () => client)).toEqual({ claimed: 1, finished: 1, failed: 0 });

    expect(calls).toEqual([]);
    expect(f.store.snapshot()[storageKey]).toBeUndefined();
    expect(await erasures(f)).toEqual([]);
  });

  test("nothing due: the object is never asked, and nothing is erased", async () => {
    const f = await keyedFixture();
    const key = await trash(f, "1-projects/keep.md", Date.now() - 2 * DAY);
    await setHome(f);
    const { client, calls } = objectOf(f, []);

    expect(await eraseWorkspaceTrash(f.ctx, f.ws, async () => f.store, async () => client)).toEqual({ claimed: 0, finished: 0, failed: 0 });

    expect(calls).toEqual([]);
    expect(await rowOf(f, key)).toMatchObject({ kind: "file" });
    expect(await erasures(f)).toEqual([]);
    expect(await audits(f, "file.delete")).toEqual([]);
  });
});

describe("the keys the bucket half deletes for an object's files", () => {
  test("a file's own key, its note's key when it has none, each once, and nothing a note id could not name", () => {
    expect(keysOf([{ noteId: "0190a000-0000-7000-8000-000000000001", storageKey: null }])).toEqual(["notes/0190a000-0000-7000-8000-000000000001.md"]);
    expect(keysOf([{ noteId: "n1", storageKey: "files/n1.png" }])).toEqual(["files/n1.png"]);
    expect(keysOf([{ noteId: "n1", storageKey: "notes/n1.md" }, { noteId: "n1", storageKey: null }])).toEqual(["notes/n1.md"]);
    expect(keysOf([{ noteId: "../x", storageKey: null }, { noteId: "a/b", storageKey: "" }, { noteId: null, storageKey: null }])).toEqual([]);
  });

  test("a page whose files name a bad note id records only the good keys", async () => {
    const f = await keyedFixture();
    const key = await trash(f, "1-projects/keep.md", Date.now() - 31 * DAY);
    const folder = stampFolderOf(key)!;
    await setHome(f);
    const { client } = objectOf(f, [page([{ noteId: "../x", storageKey: null }, { noteId: "good-id", storageKey: null }], false)]);

    // Through the real loop: the bad id is dropped from the recorded keys, the good one is kept.
    const taken = await eraseInObject(f.ctx, f.ws, client, 25);
    expect(taken).toBe(1);
    const [recorded] = await erasures(f);
    expect(recorded).toMatchObject({ folder });
    expect(recorded!.keys).toEqual(["notes/good-id.md"]);
  });
});

/**
 * Rows Convex still holds from before a workspace moved say nothing about its trash (SUPA-93). The object says what is
 * due, and the record takes no keys from those rows. Sabotage: seed the record's keys from Convex's rows in
 * `trashObject.begin` → "a note restored in the object keeps its bytes" fails.
 */
describe("Convex's old rows decide nothing about an object's trash", () => {
  /** An object that differs from Convex's rows: erase answers by `pages`, and `due` answers by `dues`, in turn. */
  function movedOnObject(dues: unknown[], pages: Record<string, unknown[]>) {
    const erased: string[] = [];
    let asked = 0;
    const client: ObjectEraser = {
      write: {
        erase: async ({ path }) => {
          erased.push(path);
          return (pages[path] ?? []).shift() ?? { ok: false, code: "NOT_FOUND" };
        },
      },
      trash: {
        due: async () => {
          asked += 1;
          const answer = dues.shift();
          if (answer instanceof Error) throw answer;
          return answer ?? { served: true, folder: null };
        },
      },
    };
    return { client, erased, asked: () => asked };
  }

  async function stopped(f: Fixture) {
    await putOnObject(f.t, f.ws);
  }

  test("the object names what is due: a folder Convex still holds as due is never asked for", async () => {
    const f = await keyedFixture();
    const restoredKey = await trash(f, "1-projects/keep.md", Date.now() - 40 * DAY);
    const dueKey = await trash(f, "1-projects/launch", Date.now() - 31 * DAY);
    const restoredFolder = stampFolderOf(restoredKey)!;
    const dueFolder = stampFolderOf(dueKey)!;
    const [restoredFile] = await filesUnder(f, restoredFolder);
    const dueFiles = await filesUnder(f, dueFolder);
    seedBytes(f, [restoredFile, ...dueFiles]);
    await stopped(f);
    // In the object, the older trash was restored after the move: only the newer one is due.
    const object = movedOnObject([{ served: true, folder: dueFolder }, { served: true, folder: null }], { [dueFolder]: [page(dueFiles, false)] });

    expect(await eraseWorkspaceTrash(f.ctx, f.ws, async () => f.store, async () => object.client)).toEqual({ claimed: 1, finished: 1, failed: 0 });

    expect(object.erased).toEqual([dueFolder]);
    for (const file of dueFiles) expect(f.store.snapshot()[file.storageKey!]).toBeUndefined();
    expect(f.store.snapshot()[restoredFile.storageKey!]).toBeDefined();
    expect(await audits(f, "file.delete")).toMatchObject([{ paths: [dueFolder] }]);
  });

  test("a note restored in the object keeps its bytes: the record takes no keys from Convex", async () => {
    const f = await keyedFixture();
    const key = await trash(f, "1-projects/launch", Date.now() - 31 * DAY);
    const folder = stampFolderOf(key)!;
    const files = await filesUnder(f, folder);
    expect(files.length).toBeGreaterThanOrEqual(2);
    seedBytes(f, files);
    await stopped(f);
    // One note was restored out of the trashed folder in the object; Convex still holds it under the folder.
    const [restored, ...still] = files;
    const object = movedOnObject([{ served: true, folder }], { [folder]: [page(still, false)] });

    // The bucket is down first, so the record is read as the run left it.
    await eraseWorkspaceTrash(f.ctx, f.ws, failingOpen, async () => object.client);
    const [record] = await erasures(f);
    expect([...record!.keys].sort()).toEqual(still.map((file) => file.storageKey!).sort());

    await eraseWorkspaceTrash(f.ctx, f.ws, async () => f.store, async () => object.client);
    for (const file of still) expect(f.store.snapshot()[file.storageKey!]).toBeUndefined();
    expect(f.store.snapshot()[restored.storageKey!]).toBeDefined();
  });

  test("a pending record from before, its keys guessed from Convex's rows, keeps only the keys the object names", async () => {
    const f = await keyedFixture();
    const key = await trash(f, "1-projects/launch", Date.now() - 31 * DAY);
    const folder = stampFolderOf(key)!;
    const files = await filesUnder(f, folder);
    seedBytes(f, files);
    await stopped(f);
    await f.t.run(async (ctx) => ctx.db.insert("trashErasures", {
      workspaceId: f.ws, folder, path: folder, keys: files.map((file) => file.storageKey!),
      histories: [], claimedAt: Date.now(), attempts: 0, objectPending: true,
    }));
    const [restored, ...still] = files;
    expect(still.length).toBeGreaterThan(0);
    const object = movedOnObject([{ served: true, folder }], { [folder]: [page(still, false)] });
    await eraseWorkspaceTrash(f.ctx, f.ws, async () => f.store, async () => object.client);
    for (const file of still) expect(f.store.snapshot()[file.storageKey!]).toBeUndefined();
    expect(f.store.snapshot()[restored.storageKey!]).toBeDefined();
  });

  test("an object behind on a change, one that does not serve the ask, a bad folder or a failed call erases nothing", async () => {
    const f = await keyedFixture();
    const key = await trash(f, "1-projects/keep.md", Date.now() - 31 * DAY);
    const folder = stampFolderOf(key)!;
    await stopped(f);
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const answer of [
      { served: true, folder, behind: true },
      { served: false },
      { served: true, folder: "1-projects" },
      { served: true, folder: `${folder}/1-projects/keep.md` },
      { served: true, folder: ".context/trash/.." },
      { served: true, folder: ".context/trash/not-a-stamp" },
      new Error("down"),
    ]) {
      const object = movedOnObject([answer], {});
      expect(await eraseWorkspaceTrash(f.ctx, f.ws, async () => f.store, async () => object.client)).toEqual({ claimed: 0, finished: 0, failed: 0 });
      expect(object.erased).toEqual([]);
    }
    expect(await erasures(f)).toEqual([]);
    expect(await rowOf(f, key)).toMatchObject({ kind: "file" });
  });
});
