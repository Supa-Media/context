import { expect, jest, test } from "@jest/globals";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSqlNotes } from "@context/offline-store";
import { currentEpoch } from "../features/offline/epoch";
import { mirroredAncestor, mirroredNote, NOTHING_NEEDED, parseIndex, putMirroredNotes } from "../features/offline/mirror";
import { guardMirror, memoryMirrorStore, type MirrorStore, type RawMirrorStore } from "../features/offline/mirrorStoreCore";
import { layeredStore } from "../features/offline/mirrorStoreLayered";
import { commitListing, syncAll, syncContext, type MirrorSyncDeps } from "../features/offline/mirrorSync";
import { testDb } from "./phone/sqliteDb";

const root = ["private", "ws"] as const;
const note = (path: string) => ({
  path, text: "words", etag: "v", inherited: "team" as const, visibility: "team" as const, exception: false, readOnly: false,
});
const list = (...paths: string[]) => JSON.stringify({
  v: 1, folders: [], complete: true, listedComplete: true,
  entries: paths.map((path) => ({ ...note(path), syncedAt: 1, body: true })),
});
function deps(store: MirrorStore, paths: string[]): MirrorSyncDeps {
  return {
    store, epoch: currentEpoch(), mine: () => true, now: () => 5, needed: async () => NOTHING_NEEDED,
    manifest: async () => ({ entries: paths.map(note), cursor: null, truncated: false, manifestUsable: true }),
    readNotes: async (_, batch) => batch.map((path) => ({ path, outcome: "read", note: note(path) })),
  };
}

function files(): RawMirrorStore {
  const store = memoryMirrorStore();
  return {
    kind: "files", readIndex: store.readIndex, readBody: store.readBody, removeBody: store.removeBody,
    writeIndex: async (...args) => { await store.writeIndex(currentEpoch(), ...args); },
    writeBody: async (...args) => { await store.writeBody(currentEpoch(), ...args); },
    roots: store.roots, forgetWorkspace: store.forgetWorkspace, clearAll: store.clearAll,
  };
}

async function interruptFirstSave(reason: "forget" | "repair") {
  const old = files();
  if (reason === "repair") await old.writeIndex(...root, JSON.stringify({
    v: 1, folders: [], entries: [{ ...note("missing.md"), etag: "old", syncedAt: 1, body: true }],
  }));
  const store = guardMirror(layeredStore(await openSqlNotes(testDb().db), old));
  const write = store.writeBody;
  let calls = 0;
  store.writeBody = async (...args) => {
    const saved = await write(...args);
    if (++calls === 1) {
      if (reason === "forget") await store.forgetWorkspace("unrelated");
      else await store.carry!(currentEpoch(), 8);
    }
    return saved;
  };
  return store;
}

test.each(["forget", "repair"] as const)("all three syncs finish across a concurrent %s", async (reason) => {
  const store = await interruptFirstSave(reason);
  const targets = ["ws", "second", "third"].map((workspaceId) => ({ workspaceId, tier: "private" as const }));
  const runs = await syncAll(deps(store, ["a.md", "missing.md"]), targets);
  expect(runs.map((run) => run.complete)).toEqual([true, true, true]);
});

test.each(["forget", "repair"] as const)("a note is still saved across a concurrent %s", async (reason) => {
  const store = await interruptFirstSave(reason);
  const saved = await putMirroredNotes(store, currentEpoch(), ...root, [note("a.md")], NOTHING_NEEDED, 5);
  expect(saved).toBe(true);
  expect((await mirroredNote(store, ...root, "a.md"))?.value.text).toBe("words");
  if (reason === "repair") expect(parseIndex(await store.readIndex(...root))?.entries.get("missing.md")?.body).toBe(false);
});

test("a newly locked note discards an unnamed base", async () => {
  const store = memoryMirrorStore();
  await store.writeBody(currentEpoch(), ...root, "base", "a.md", JSON.stringify(note("a.md")));
  await putMirroredNotes(store, currentEpoch(), ...root, [{ ...note("a.md"), encrypted: true }], NOTHING_NEEDED, 5);
  expect(await store.readBody(...root, "base", "a.md")).toBeNull();
});

test.each(["absent", "locked", "unavailable"])("a base cannot be read for an %s note", async (state) => {
  const store = memoryMirrorStore();
  if (state !== "absent") {
    const entry = { ...note("a.md"), etag: "new", encrypted: state === "locked", body: state !== "unavailable", syncedAt: 1 };
    await store.writeIndex(currentEpoch(), ...root, JSON.stringify({ v: 1, entries: [entry] }));
  }
  await store.writeBody(currentEpoch(), ...root, "base", "a.md", JSON.stringify(note("a.md")));
  expect(await mirroredAncestor(store, ...root, "a.md", "v")).toBeNull();
});

test("a catch-up removes even unlisted bodies", async () => {
  const store = memoryMirrorStore();
  for (const slot of ["current", "base"] as const) await store.writeBody(currentEpoch(), ...root, slot, "gone.md", "old");
  await commitListing(deps(store, []), {
    scope: "private", workspaceId: "ws", listed: new Map(), folders: null, listedAt: 5,
    complete: true, manifestUsable: true, delta: { gone: new Set(["gone.md"]), goneFolders: new Set() },
  });
  for (const slot of ["current", "base"] as const) expect(await store.readBody(...root, slot, "gone.md")).toBeNull();
});

test.each(["busy", "error"])("a %s opening checkpoint is retried by tidy", async (failure) => {
  const { db } = testDb();
  let attempts = 0;
  const raw = await openSqlNotes({
    run: async (steps) => {
      if (steps[0]?.[0] === "PRAGMA wal_checkpoint(TRUNCATE)" && ++attempts === 1) {
        if (failure === "error") throw new Error("temporarily unavailable");
        return [[{ busy: 1 }]];
      }
      return db.run(steps);
    },
  });
  await raw.tidy();
  expect(attempts).toBe(2);
});

test("restarting on files during cleanup fetches missing notes even at unchanged versions", async () => {
  const old = files();
  const paths = ["a.md", "b.md"];
  await old.writeIndex(...root, list(...paths));
  for (const path of paths) await old.writeBody(...root, "current", path, JSON.stringify(note(path)));
  const moving = guardMirror(layeredStore(await openSqlNotes(testDb().db), old));
  expect(await moving.carry!(currentEpoch(), 3)).toBe(1);
  const fallback = guardMirror(old);
  const result = await syncContext(deps(fallback, paths), { tier: "private", workspaceId: "ws" });
  expect(result?.fetched).toBeGreaterThan(0);
  for (const path of paths) expect((await mirroredNote(fallback, ...root, path))?.value.text).toBe("words");
});

interface Connection {
  exec(sql: string): void;
  close(): void;
  prepare(sql: string): { all(...params: string[]): Record<string, number>[] };
}
let mockFailure: string | undefined;
let mockPath: string;
let mockConnection: Connection | undefined;
const mockFiles = new Map<string, string>();
jest.mock("expo-modules-core", () => ({ requireOptionalNativeModule: () => ({}) }));
jest.mock("expo-sqlite", () => ({
  openDatabaseAsync: async () => {
    const { DatabaseSync } = require("node:sqlite") as { DatabaseSync: new (path: string) => Connection };
    const db = new DatabaseSync(mockPath);
    mockConnection = db;
    return {
      getAllAsync: async (sql: string, params: string[]) => {
        if (mockFailure) throw new Error(mockFailure);
        try { return db.prepare(sql).all(...params); }
        catch (error) {
          const { errcode, message } = error as { errcode: number; message: string };
          throw new Error(`Error code ${errcode}: ${message}`);
        }
      },
      withTransactionAsync: async (work: () => Promise<void>) => {
        db.exec("BEGIN");
        try { await work(); db.exec("COMMIT"); }
        catch (error) { db.exec("ROLLBACK"); throw error; }
      },
      closeAsync: async () => { db.close(); mockConnection = undefined; },
    };
  },
  deleteDatabaseAsync: async () => { require("node:fs").rmSync(mockPath); },
}));
jest.mock("expo-file-system", () => {
  class File {
    name: string;
    constructor(_parent: unknown, name: string) { this.name = name; }
    get exists() { return mockFiles.has(this.name); }
    write(text: string) { mockFiles.set(this.name, text); }
    delete() { mockFiles.delete(this.name); }
  }
  return { File, Directory: class { exists = false; }, Paths: { document: "doc" } };
});

async function restart() {
  mockConnection?.close();
  mockConnection = undefined;
  jest.resetModules();
  const { openMirrorStore } = require("../features/offline/mirrorStore.ts") as typeof import("../features/offline/mirrorStore");
  const store = (await openMirrorStore())!;
  expect(store.carry).toBeDefined();
  return store;
}

test("damage first seen at sign-out is repaired on restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "damaged-"));
  mockPath = join(dir, "notes.db");
  jest.useFakeTimers();
  try {
    const first = await restart();
    const save = first.writeBody(currentEpoch(), ...root, "current", "a.md", "old-words ".repeat(3000));
    await jest.advanceTimersByTimeAsync(5);
    expect(await save).toBe(true);
    const page = mockConnection!.prepare("SELECT rootpage FROM sqlite_schema WHERE name='body'").all()[0]!.rootpage!;
    const size = mockConnection!.prepare("PRAGMA page_size").all()[0]!.page_size!;
    mockConnection!.close();
    mockConnection = undefined;
    const bytes = readFileSync(mockPath);
    bytes.fill(0, (page - 1) * size, page * size);
    expect(bytes.includes("old-words")).toBe(true);
    writeFileSync(mockPath, bytes);
    const damaged = await restart();
    await expect(damaged.clearAll()).rejects.toThrow(/Error code 11:/);
    const repaired = await restart();
    expect(await repaired.readBody(...root, "current", "a.md")).toBeNull();
    for (const file of readdirSync(dir)) expect(readFileSync(join(dir, file)).includes("old-words")).toBe(false);
    expect(mockFiles.has("offline-notes-reset")).toBe(false);
  } finally {
    jest.useRealTimers();
    (mockConnection as Connection | undefined)?.close();
    mockConnection = undefined;
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each(["forget", "clear", "damaged read"])("a failed %s requests cleanup at restart", async (action) => {
  const dir = mkdtempSync(join(tmpdir(), "reset-"));
  mockPath = join(dir, "notes.db");
  mockFiles.clear();
  jest.useFakeTimers();
  try {
    const store = await restart();
    mockFailure = action === "damaged read" ? "Error code 26: file is not a database" : "Error code 13: disk full";
    const failed = action === "forget" ? store.forgetWorkspace("ws") : action === "clear" ? store.clearAll() : store.roots();
    await expect(failed).rejects.toThrow(mockFailure);
    expect(mockFiles.has("offline-notes-reset")).toBe(true);
  } finally {
    mockFailure = undefined;
    mockFiles.clear();
    jest.useRealTimers();
    mockConnection?.close();
    mockConnection = undefined;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a retried save still names the version kept for an unsent edit", async () => {
  const old = files();
  await old.writeIndex(...root, list("a.md", "missing.md"));
  await old.writeBody(...root, "current", "a.md", JSON.stringify(note("a.md")));
  const store = guardMirror(layeredStore(await openSqlNotes(testDb().db), old));
  const write = store.writeBody;
  store.writeBody = async (...args) => {
    const saved = await write(...args);
    if (args[3] === "current") await store.carry!(currentEpoch(), 8);
    return saved;
  };
  const next = { ...note("a.md"), etag: "v2", text: "new" };
  expect(await putMirroredNotes(store, currentEpoch(), ...root, [next], () => new Set(["v"]), 8)).toBe(true);
  expect(parseIndex(await store.readIndex(...root))?.entries.get("a.md")?.base).toBe("v");
  expect(await mirroredAncestor(store, ...root, "a.md", "v")).toEqual({ text: "words", etag: "v" });
  await putMirroredNotes(store, currentEpoch(), ...root, [next], NOTHING_NEEDED, 9);
  expect(await store.readBody(...root, "base", "a.md")).toBeNull();
});

test("a database restart finishes removing files even after their body flags were cleared", async () => {
  const old = files();
  const db = testDb().db;
  const paths = ["a.md", "b.md"];
  await old.writeIndex(...root, list(...paths));
  for (const path of paths) await old.writeBody(...root, "current", path, JSON.stringify(note(path)));
  const first = guardMirror(layeredStore(await openSqlNotes(db), old));
  expect(await first.carry!(currentEpoch(), 3)).toBe(1);
  const partial = parseIndex(await old.readIndex(...root))!;
  expect(partial).toMatchObject({ incomplete: "interrupted", complete: false, listedComplete: false });
  expect([...partial.entries.values()].map((entry) => entry.body)).toEqual([false, false]);
  const again = guardMirror(layeredStore(await openSqlNotes(db), old));
  expect(await again.carry!(currentEpoch(), 8)).toBe(0);
  for (const path of paths) {
    expect(await old.readBody(...root, "current", path)).toBeNull();
    expect((await mirroredNote(again, ...root, path))?.value.text).toBe("words");
  }
});

test.each(["clear", "forget"])("after a failed %s an open store cannot serve or refill the affected copy", async (action) => {
  const db = await openSqlNotes(testDb().db);
  const fail = async () => { throw new Error("disk full"); };
  const store = guardMirror(layeredStore({ ...db, clearAll: fail, forgetWorkspace: fail }, files()));
  for (const id of ["ws", "other"]) {
    await putMirroredNotes(store, currentEpoch(), "private", id, [note("a.md")], NOTHING_NEEDED, 1);
    expect(await store.readNote!("private", id, "a.md")).not.toBeNull();
  }
  await expect(action === "clear" ? store.clearAll() : store.forgetWorkspace("ws")).rejects.toThrow("disk full");
  for (const id of ["ws", "other"]) {
    const allowed = action === "forget" && id === "other";
    const at = ["private", id] as const;
    expect((await store.readIndex(...at)) !== null).toBe(allowed);
    expect((await store.readNote!(...at, "a.md")) !== null).toBe(allowed);
    expect((await store.readBody(...at, "current", "a.md")) !== null).toBe(allowed);
    expect(await store.writeBody(currentEpoch(), ...at, "current", "b.md", "new")).toBe(allowed);
    expect(await store.writeIndex(currentEpoch(), ...at, list("b.md"))).toBe(allowed);
    expect(await store.applyIndex!(currentEpoch(), ...at, [], [], null)).toBe(allowed);
    expect(await putMirroredNotes(store, currentEpoch(), ...at, [note("c.md")], NOTHING_NEEDED, 2)).toBe(allowed);
  }
});
