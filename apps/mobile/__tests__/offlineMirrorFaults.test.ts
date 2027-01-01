import { beforeEach, expect, jest, test } from "@jest/globals";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSqlNotes } from "@context/offline-store";
import { currentEpoch } from "../features/offline/epoch";
import { mirroredAncestor, parseIndex, readIndex, updateIndex, type MirrorEntry } from "../features/offline/mirror";
import { filedAncestor, keepAncestor } from "../features/offline/mirrorFiled";
import { guardMirror, memoryMirrorStore, type RawMirrorStore } from "../features/offline/mirrorStoreCore";
import { layeredStore } from "../features/offline/mirrorStoreLayered";
import { testDb } from "./phone/sqliteDb";

const root = ["private", "ws"] as const;
const row = (path: string): MirrorEntry => ({
  path, etag: "v", body: true, syncedAt: 1, inherited: "team", visibility: "team", readOnly: false, exception: false,
});
const meta = { v: 1, folders: [], complete: true, listedComplete: true };
const list = (...paths: string[]) => JSON.stringify({ ...meta, entries: paths.map(row) });
const body = (path: string) => JSON.stringify({ path, etag: "v", text: path });
const database = () => openSqlNotes(testDb().db);

function files(): RawMirrorStore {
  const store = memoryMirrorStore();
  return {
    kind: "files",
    readIndex: store.readIndex,
    readBody: store.readBody,
    writeIndex: async (...args) => { await store.writeIndex(currentEpoch(), ...args); },
    writeBody: async (...args) => { await store.writeBody(currentEpoch(), ...args); },
    removeBody: store.removeBody,
    roots: store.roots,
    forgetWorkspace: store.forgetWorkspace,
    clearAll: store.clearAll,
  };
}

test("both ordinary and account-filed ancestors survive replacement of the database", async () => {
  const old = files();
  const db = await database();
  const store = guardMirror(layeredStore(db, old));
  const need = { account: "one", workspaceId: "ws", path: "a.md", etag: "v" };
  await keepAncestor(store, currentEpoch(), need, "filed");
  await store.writeBody(currentEpoch(), ...root, "base", need.path, body(need.path));
  const again = guardMirror(layeredStore(await database(), old));
  expect(await filedAncestor(again, "one", "ws", "a.md", "v")).toEqual({ text: "filed", etag: "v" });
  expect(await mirroredAncestor(again, ...root, "a.md", "v")).toBeNull();
  expect(await old.readBody(...root, "base", "a.md")).toBe(body("a.md"));
  await again.writeIndex(currentEpoch(), ...root, list("a.md"));
  expect(await mirroredAncestor(again, ...root, "a.md", "v")).toEqual({ text: "a.md", etag: "v" });
  expect(await db.roots()).toEqual([]);
});

let mockNative = true;
let mockWorking: ReturnType<typeof testDb> | undefined;
let mockBusy = false;
const mockCalls: string[] = [];
const mockFiles = new Map<string, string>();
jest.mock("expo-modules-core", () => ({ requireOptionalNativeModule: () => mockNative ? {} : null }));
jest.mock("expo-sqlite", () => ({
  openDatabaseAsync: async () => {
    mockCalls.push("open");
    return {
      getAllAsync: async (sql: string, params: never[]) => {
        if (!mockWorking) throw new Error("Error code 13: database or disk is full");
        if (sql === "PRAGMA wal_checkpoint(TRUNCATE)") {
          mockCalls.push("checkpoint");
          if (mockBusy) return [{ busy: 1 }];
        }
        return (await mockWorking.db.run([[sql, params]]))[0];
      },
      withTransactionAsync: async (work: () => Promise<void>) => work(),
      closeAsync: async () => { mockCalls.push("close"); },
    };
  },
  deleteDatabaseAsync: async () => { mockCalls.push("delete"); },
}));
jest.mock("expo-file-system", () => {
  class Entry {
    uri: string;
    constructor(...parts: (Entry | string)[]) {
      this.uri = parts.map((part) => typeof part === "string" ? part : part.uri).join("/");
    }
  }
  class Directory extends Entry {
    get exists() { return [...mockFiles.keys()].some((key) => key.startsWith(this.uri + "/")); }
    create() {}
    list() { return []; }
    delete() { for (const key of mockFiles.keys()) if (key.startsWith(this.uri + "/")) mockFiles.delete(key); }
  }
  class File extends Entry {
    get exists() { return mockFiles.has(this.uri); }
    async text() { return mockFiles.get(this.uri); }
    delete() { mockFiles.delete(this.uri); }
    write(text: string) {
      if (this.uri.endsWith("/offline-notes-reset")) {
        mockCalls.push("marker");
        throw new Error("marker unavailable");
      }
      mockFiles.set(this.uri, text);
    }
  }
  return { File, Directory, Paths: { document: new Directory("doc") } };
});

beforeEach(() => {
  mockNative = true;
  mockWorking = undefined;
  mockBusy = false;
  mockCalls.length = 0;
  mockFiles.clear();
  jest.resetModules();
});

test("disk full closes the database without deleting or reopening it", async () => {
  const { openPhoneDatabase } = require("../features/offline/phoneDatabase") as typeof import("../features/offline/phoneDatabase");
  expect(await openPhoneDatabase(openSqlNotes)).toBeNull();
  expect(mockCalls).toEqual(["open", "close"]);
});

test.each([true, false])("an unwritable reset marker keeps files usable (native module: %s)", async (native) => {
  mockNative = native;
  const { openMirrorStore } = require("../features/offline/mirrorStore.ts") as typeof import("../features/offline/mirrorStore");
  const { currentEpoch } = require("../features/offline/epoch") as typeof import("../features/offline/epoch");
  const store = (await openMirrorStore())!;
  expect(store).not.toBeNull();
  for (const action of ["forget", "clear"]) {
    await store.writeBody(currentEpoch(), ...root, "current", "a.md", "words");
    expect(await store.readBody(...root, "current", "a.md")).toBe("words");
    const clear = action === "forget" ? store.forgetWorkspace("ws") : store.clearAll();
    if (native) await expect(clear).rejects.toThrow();
    else await clear;
    expect(await store.readBody(...root, "current", "a.md")).toBeNull();
  }
  expect(mockCalls.filter((op) => op === "marker")).toHaveLength(native ? 3 : 1);
});

test("copy every current body before starting file removal, then leave an interrupted list", async () => {
  const old = files();
  const db = await database();
  const paths = ["a.md", "b.md"];
  await old.writeIndex(...root, list(...paths));
  for (const path of paths) await old.writeBody(...root, "current", path, body(path));
  const store = guardMirror(layeredStore(db, old));
  await readIndex(store, ...root);
  const revision = store.revision!(...root);
  for (const left of [3, 2, 1, 0]) {
    expect(await store.carry!(currentEpoch(), 1)).toBe(left);
    const count = async (copy: RawMirrorStore) =>
      (await Promise.all(paths.map((path) => copy.readBody(...root, "current", path)))).filter(Boolean).length;
    expect(await count(old)).toBe(Math.min(2, left));
    expect(await count(db)).toBe(Math.min(2, 4 - left));
    expect(store.revision!(...root)).toBe(revision);
  }
  const retired = parseIndex(await old.readIndex(...root));
  expect(retired?.entries.size).toBe(0);
  expect(retired).toMatchObject({ complete: false, listedComplete: false, incomplete: "interrupted" });
});

test("carry repairs a missing body in SQLite and the held list", async () => {
  const old = files();
  const db = await database();
  await old.writeIndex(...root, list("missing.md"));
  const store = guardMirror(layeredStore(db, old));
  expect((await readIndex(store, ...root))?.entries.get("missing.md")?.body).toBe(true);
  const revision = store.revision!(...root);
  expect(await store.carry!(currentEpoch(), 8)).toBe(0);
  expect(store.revision!(...root)).toBeGreaterThan(revision);
  expect((await readIndex(store, ...root))?.entries.get("missing.md")?.body).toBe(false);
  expect(parseIndex(await db.readIndex(...root))?.entries.get("missing.md")?.body).toBe(false);
});

test("a partial update with metadata cannot create a missing list", async () => {
  const db = await database();
  expect(await db.applyIndex(...root, [row("new.md")], [], JSON.stringify(meta))).toBe(false);
  expect(await db.roots()).toEqual([]);
});

test("a failed file list copy must succeed before applying a change", async () => {
  const old = files();
  await old.writeIndex(...root, list("a.md", "b.md"));
  const db = await database();
  let full = true;
  const store = guardMirror(layeredStore({
    ...db,
    writeIndex: async (...args) => {
      if (full) throw new Error("disk full");
      await db.writeIndex(...args);
    },
  }, old));
  expect((await readIndex(store, ...root))?.entries.size).toBe(2);
  const save = () => store.applyIndex!(currentEpoch(), ...root, [row("c.md")], [], JSON.stringify(meta));
  await expect(save()).rejects.toThrow();
  expect(await db.readIndex(...root)).toBeNull();
  full = false;
  expect(await save()).toBe(true);
  expect(parseIndex(await db.readIndex(...root))?.entries.size).toBe(3);
});

test("a full sync after a failed read prunes a row that is no longer visible", async () => {
  const db = await database();
  await db.writeIndex(...root, list("lost.md"));
  await db.writeBody(...root, "current", "lost.md", body("lost.md"));
  const store = guardMirror({ ...db, readIndex: async () => { throw new Error("read failed"); } });
  expect(await updateIndex(store, currentEpoch(), ...root, (index) => {
    index.entries.set("new.md", row("new.md"));
    return true;
  })).toBe(true);
  expect(await db.readNote(...root, "lost.md")).toBeNull();
  expect([...parseIndex(await db.readIndex(...root))!.entries.keys()]).toEqual(["new.md"]);
});

test("forgetting a workspace during an index change prevents its return", async () => {
  const db = await database();
  await db.writeIndex(...root, list("a.md"));
  const store = guardMirror(layeredStore(db, files()));
  const saved = await updateIndex(store, currentEpoch(), ...root, async (index) => {
    index.entries.set("late.md", row("late.md"));
    await store.forgetWorkspace("ws");
    return true;
  });
  expect(saved).toBe(false);
  expect(await db.roots()).toEqual([]);
});

test.each(["remove", "replace"])("tidy erases the old words on disk after %s", async (action) => {
  const dir = mkdtempSync(join(tmpdir(), "notes-"));
  try {
    const path = join(dir, "notes.db");
    const contains = () => readdirSync(dir).some((file) => readFileSync(join(dir, file)).includes("retired-words"));
    const db = await openSqlNotes(testDb(path).db);
    await db.writeBody(...root, "current", "a.md", "retired-words ".repeat(500));
    expect(contains()).toBe(true);
    if (action === "remove") await db.removeBody(...root, "current", "a.md");
    else await db.writeBody(...root, "current", "a.md", "new");
    await db.tidy();
    expect(contains()).toBe(false);
    expect(await db.readBody(...root, "current", "a.md")).toBe(action === "remove" ? null : "new");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an exact carry budget also retires lists with no bodies left to copy", async () => {
  const old = files();
  await old.writeIndex("private", "empty", list());
  await old.writeIndex(...root, list("a.md"));
  await old.writeBody(...root, "current", "a.md", body("a.md"));
  const store = guardMirror(layeredStore(await database(), old));
  expect(await store.carry!(currentEpoch(), 2)).toBe(0);
  expect(parseIndex(await old.readIndex("private", "empty"))?.listedComplete).toBe(false);
  expect(await store.readNote!(...root, "absent.md")).toBeNull();
});

test("a first sync cannot write back after its workspace is forgotten", async () => {
  const db = await database();
  const store = guardMirror(layeredStore(db, files()));
  const saved = await updateIndex(store, currentEpoch(), ...root, async (index) => {
    index.entries.set("late.md", row("late.md"));
    await store.forgetWorkspace("ws");
    return true;
  });
  expect(saved).toBe(false);
  expect(await db.roots()).toEqual([]);
});

test("a draft opened before a missing body repair cannot cache the old claim", async () => {
  const old = files();
  await old.writeIndex(...root, list("gone.md"));
  const store = guardMirror(layeredStore(await database(), old));
  await updateIndex(store, currentEpoch(), ...root, async (index) => {
    index.entries.set("other.md", row("other.md"));
    await store.carry!(currentEpoch(), 8);
    return true;
  });
  const latest = await readIndex(store, ...root);
  expect(latest?.entries.get("gone.md")?.body).toBe(false);
  expect(latest?.complete).toBe(false);
});

test("a busy checkpoint stays pending, but a clean log needs no further work", async () => {
  const { db } = testDb();
  let checkpoints = 0;
  const store = await openSqlNotes({
    run: async (steps) => {
      if (steps[0]?.[0] === "PRAGMA wal_checkpoint(TRUNCATE)" && ++checkpoints === 2) return [[{ busy: 1 }]];
      return db.run(steps);
    },
  });
  await store.writeBody(...root, "current", "a.md", "first");
  await store.tidy();
  expect(checkpoints).toBe(1);
  await store.writeBody(...root, "current", "a.md", "next");
  await expect(store.tidy()).rejects.toThrow();
  await store.tidy();
  await store.tidy();
  expect(checkpoints).toBe(3);
});

test("the phone tidies once after a burst, then retries a busy log on the next change", async () => {
  jest.useFakeTimers();
  try {
    mockWorking = testDb();
    const { openMirrorStore } = require("../features/offline/mirrorStore.ts") as typeof import("../features/offline/mirrorStore");
    const { currentEpoch } = require("../features/offline/epoch") as typeof import("../features/offline/epoch");
    const store = (await openMirrorStore())!;
    const checkpoints = () => mockCalls.filter((op) => op === "checkpoint").length;
    const save = async (text: string) => {
      const result = store.writeBody(currentEpoch(), ...root, "current", "a.md", text);
      await jest.advanceTimersByTimeAsync(1);
      expect(await result).toBe(true);
    };
    expect(checkpoints()).toBe(1);
    await save("initial");
    await save("one");
    await jest.advanceTimersByTimeAsync(600);
    await save("two");
    await jest.advanceTimersByTimeAsync(600);
    expect(checkpoints()).toBe(1);
    mockBusy = true;
    await jest.advanceTimersByTimeAsync(500);
    expect(checkpoints()).toBe(2);
    mockBusy = false;
    await save("three");
    await jest.advanceTimersByTimeAsync(1100);
    expect(checkpoints()).toBe(3);
  } finally {
    jest.useRealTimers();
  }
});
