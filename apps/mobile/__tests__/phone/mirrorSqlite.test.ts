/** The phone's copy in SQLite (`@context/offline-store`): the port every other store keeps, over a real database. */
import { beforeEach, describe, expect, test } from "@jest/globals";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { currentEpoch } from "../../features/offline/epoch";
import { mirroredNote, putMirroredNotes, readIndex, updateIndex, NOTHING_NEEDED, type MirrorEntry } from "../../features/offline/mirror";
import { guardMirror, type MirrorStore } from "../../features/offline/mirrorStoreCore";
import { openSqlNotes, STATEMENTS } from "@context/offline-store";
import { testDb } from "./sqliteDb";

const row = (path: string, etag = "e1"): MirrorEntry => ({ path, etag, rawEtag: etag, visibility: "team", inherited: "team", exception: false, readOnly: false, body: true, syncedAt: 1 });
const note = (path: string, text: string, etag = "e1") => ({ kind: "file" as const, path, text, etag, visibility: "team" as const, inherited: "team" as const, exception: false, readOnly: false, encrypted: false });
const put = (store: MirrorStore, scope: "private" | "team", notes: ReturnType<typeof note>[]) =>
  putMirroredNotes(store, currentEpoch(), scope, "ws", notes as never, NOTHING_NEEDED, 5);

let kept: ReturnType<typeof testDb>;
let store: MirrorStore;
beforeEach(async () => {
  kept = testDb();
  store = guardMirror(await openSqlNotes(kept.db));
});
/** The app closed and opened again over the same file. */
const reopen = async () => guardMirror(await openSqlNotes(kept.db));

describe("the SQLite copy", () => {
  test("notes and the list survive the app being closed", async () => {
    await put(store, "private", [note("a.md", "A"), note("b/c.md", "C")]);
    await updateIndex(store, currentEpoch(), "private", "ws", (index) => { index.folders.set("b", "private"); index.complete = true; index.lastSyncedAt = 9; return true; });
    const again = await reopen();
    const index = (await readIndex(again, "private", "ws"))!;
    expect([...index.entries.keys()].sort()).toEqual(["a.md", "b/c.md"]);
    expect([[...index.folders], index.complete, index.lastSyncedAt]).toEqual([[["b", "private"]], true, 9]);
    expect((await mirroredNote(again, "private", "ws", "b/c.md"))?.value.text).toBe("C");
  });

  // Every value is a parameter. Sabotage: put a path into the statement's text and the third one empties the table.
  test("no path or words can change a statement", async () => {
    const hostile = ["../../../x.md", "a'b\".md", "x'); DELETE FROM body; --.md", "__proto__.md", "1-projects/ünï 😀.md", "nul\u0001.md"];
    await put(store, "private", hostile.map((path) => note(path, `of ${path}`)));
    for (const path of hostile) expect((await mirroredNote(store, "private", "ws", path))?.value.text).toBe(`of ${path}`);
    expect((await readIndex(await reopen(), "private", "ws"))!.entries.size).toBe(hostile.length);
  });

  test("a change writes only the rows that changed, in few statements", async () => {
    await updateIndex(store, currentEpoch(), "private", "ws", (index) => {
      for (let n = 0; n < 2_000; n += 1) index.entries.set(`n${n}.md`, row(`n${n}.md`));
      return true;
    });
    kept.calls.statements = 0;
    await updateIndex(store, currentEpoch(), "private", "ws", (index) => { index.entries.set("n3.md", row("n3.md", "e2")); index.entries.delete("n4.md"); return true; });
    expect(kept.calls.statements).toBeLessThan(12);
    const index = (await readIndex(await reopen(), "private", "ws"))!;
    expect([index.entries.size, index.entries.get("n3.md")?.etag]).toEqual([1_999, "e2"]);
  });

  test("rows for a list that was never started are refused", async () => {
    expect(await store.applyIndex!(currentEpoch(), "private", "ws", [row("a.md")], [], null)).toBe(false);
    expect(await store.readIndex("private", "ws")).toBeNull();
  });

  test("a list whose writing failed half way is the list it was", async () => {
    const json = (paths: string[]) => JSON.stringify({ v: 1, folders: [], entries: paths.map((path) => row(path)) });
    await store.writeIndex(currentEpoch(), "private", "ws", json(["a.md", "b.md"]));
    for (let fail = 1; fail <= 6; fail += 1) {
      kept.calls.statements = 0;
      kept.calls.failAt = fail;
      await store.writeIndex(currentEpoch(), "private", "ws", json(["z.md"])).catch(() => false);
      kept.calls.failAt = 0;
      const paths = [...(await readIndex(await reopen(), "private", "ws"))!.entries.keys()].sort();
      expect([["a.md", "b.md"], ["z.md"]]).toContainEqual(paths);
      await store.writeIndex(currentEpoch(), "private", "ws", json(["a.md", "b.md"]));
    }
  });
});

describe("one note, without the whole list", () => {
  test("is found, at the version the list names and no other", async () => {
    await put(store, "private", [note("a.md", "A", "e7")]);
    expect(await store.readNote!("private", "ws", "a.md")).toMatchObject({ entry: { path: "a.md", etag: "e7" }, text: "A" });
    await store.writeBody(currentEpoch(), "private", "ws", "current", "a.md", JSON.stringify({ path: "a.md", etag: "older", text: "old" }));
    expect(await store.readNote!("private", "ws", "a.md")).toBeNull();
    expect(await store.readNote!("private", "ws", "none.md")).toBeNull();
  });

  // Sabotage: read both clearances for a team reader and this hands them a private note.
  test("a team reader is never handed what was filed for the owner", async () => {
    await put(store, "private", [note("a.md", "private words")]);
    expect(await store.readNote!("team", "ws", "a.md")).toBeNull();
    await put(store, "team", [note("t.md", "team words")]);
    expect((await store.readNote!("private", "ws", "t.md"))?.text).toBe("team words");
  });

  test("another workspace's note of the same name is not it", async () => {
    await put(store, "private", [note("a.md", "A")]);
    expect(await store.readNote!("private", "other", "a.md")).toBeNull();
  });
});

describe("clearing", () => {
  test("a forgotten workspace and a sign-out leave nothing, a body no list names included", async () => {
    await put(store, "private", [note("a.md", "A")]);
    await store.writeBody(currentEpoch(), "private", "loose", "base", "x.md", "ancestor");
    expect((await store.roots()).map((root) => root.workspaceId).sort()).toEqual(["loose", "ws"]);
    await store.forgetWorkspace("ws");
    expect((await store.roots()).map((root) => root.workspaceId)).toEqual(["loose"]);
    await store.clearAll();
    expect(await (await reopen()).roots()).toEqual([]);
  });

  // SQLite leaves deleted words in the file until they are written over, and in its log until that is emptied.
  test("a signed-out phone's database file holds none of the words", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mirror-"));
    try {
      const path = join(dir, "notes.db");
      const onDisk = () => readdirSync(dir).map((name) => readFileSync(join(dir, name), "latin1")).join("");
      const real = guardMirror(await openSqlNotes(testDb(path).db));
      await put(real, "private", Array.from({ length: 40 }, (_, n) => note(`n${n}.md`, `a-very-secret-word-${n} `.repeat(200))));
      expect(onDisk()).toContain("a-very-secret-word");
      await real.clearAll();
      expect(onDisk()).not.toContain("a-very-secret-word");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a clear that fails says so", async () => {
    await put(store, "private", [note("a.md", "A")]);
    kept.calls.statements = 0;
    kept.calls.failAt = 1;
    await expect(store.clearAll()).rejects.toThrow();
  });
});

// So that an app whose database is on the other side of a boundary can hold the same list and refuse the rest.
test("every statement is on the fixed list, one statement each, and none reaches outside this database", () => {
  // A trigger is one statement that holds another, and ends it.
  for (const sql of Object.values(STATEMENTS)) expect(sql.replace(/^(CREATE TRIGGER [^;]*); END$/, "$1")).not.toMatch(/;|attach|load_extension|writable_schema/i);
  expect(Object.isFrozen(STATEMENTS)).toBe(true);
});
