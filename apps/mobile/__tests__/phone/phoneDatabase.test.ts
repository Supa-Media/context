/**
 * The phone's database behind its gate (`offline/phoneDatabase.ts`): code reaches phones over the air, where the app may
 * have been built before `expo-sqlite` was in it. There the notes stay in files, as they were.
 */
import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { testDb } from "./sqliteDb";

let mockNative: object | null = null;
let mockFails = false;
let mockLoaded = 0;
let mockInside = false;
let mockKept: ReturnType<typeof testDb>;
const mockDisk = new Map<string, string>();

jest.mock("expo-modules-core", () => ({ requireOptionalNativeModule: (name: string) => (name === "ExpoSQLite" ? mockNative : null), requireNativeModule: () => { throw new Error("gated modules are asked for optionally"); } }));
jest.mock("expo-sqlite", () => {
  mockLoaded += 1;
  // The package itself asks for its native half when it loads, and throws where there is none.
  if (mockNative === null) throw new Error("Cannot find native module 'ExpoSQLite'");
  const over = () => ({
    getAllAsync: async (sql: string, params: never[]) => (await mockKept.db.run([[sql, params]]))[0],
    withTransactionAsync: async (work: () => Promise<void>) => {
      if (mockInside) throw new Error("cannot start a transaction within a transaction");
      mockInside = true;
      try { await work(); } finally { mockInside = false; }
    },
    // It opens a second connection, where `PRAGMA secure_delete` was never set: deleted words would stay in the file.
    withExclusiveTransactionAsync: async () => { throw new Error("use the one connection"); },
  });
  return { openDatabaseAsync: async () => { if (mockFails) throw new Error("file is not a database"); return over(); } };
}, { virtual: true });
jest.mock("expo-file-system", () => {
  const join = (parts: unknown[]) => parts.map((part) => (typeof part === "string" ? part : (part as { uri: string }).uri)).join("/");
  class Directory {
    uri: string;
    constructor(...parts: unknown[]) { this.uri = join(parts); }
    get name() { return this.uri.slice(this.uri.lastIndexOf("/") + 1); }
    get exists() { return [...mockDisk.keys()].some((key) => key.startsWith(`${this.uri}/`)); }
    create() {}
    delete() { for (const key of [...mockDisk.keys()]) if (key.startsWith(`${this.uri}/`)) mockDisk.delete(key); }
    list() { return [...new Set([...mockDisk.keys()].filter((key) => key.startsWith(`${this.uri}/`)).map((key) => key.slice(this.uri.length + 1)).filter((rest) => rest.includes("/")).map((rest) => rest.split("/")[0]!))].map((name) => new Directory(this.uri, name)); }
  }
  class File {
    uri: string;
    constructor(...parts: unknown[]) { this.uri = join(parts); }
    get exists() { return mockDisk.has(this.uri); }
    async text() { return mockDisk.get(this.uri)!; }
    write(text: string) { mockDisk.set(this.uri, text); }
    delete() { mockDisk.delete(this.uri); }
  }
  return { Directory, File, Paths: { document: new Directory("doc") } };
});

/** The app started afresh over what is on the phone. */
async function start() {
  jest.resetModules();
  const { openMirrorStore } = require("../../features/offline/mirrorStore.ts") as typeof import("../../features/offline/mirrorStore");
  const { mirroredNote, putMirroredNotes, NOTHING_NEEDED } = require("../../features/offline/mirror") as typeof import("../../features/offline/mirror");
  const { currentEpoch } = require("../../features/offline/epoch") as typeof import("../../features/offline/epoch");
  const store = (await openMirrorStore())!;
  return {
    store,
    save: (path: string, text: string) => putMirroredNotes(store, currentEpoch(), "private", "ws", [{ kind: "file", path, text, etag: "e1", visibility: "team", inherited: "team", exception: false, readOnly: false, encrypted: false }] as never, NOTHING_NEEDED, 5),
    words: async (path: string) => (await mirroredNote(store, "private", "ws", path))?.value.text,
  };
}
const bodies = () => [...mockDisk.keys()].filter((key) => key.includes("/current/")).length;
const until = async (true_: () => boolean) => { for (let at = 0; at < 200 && !true_(); at += 1) await new Promise((resolve) => setTimeout(resolve, 10)); };

beforeEach(() => {
  mockNative = null;
  mockFails = false;
  mockLoaded = 0;
  mockKept = testDb();
  mockDisk.clear();
});

describe("an app built before the database was in it", () => {
  test("keeps its files and never loads the package", async () => {
    const app = await start();
    await app.save("a.md", "A");
    expect([bodies(), await app.words("a.md"), mockLoaded]).toEqual([1, "A", 0]);
  });
});

describe("an app with the database", () => {
  test("has every note it had in files, and moves them by itself", async () => {
    const before = await start();
    for (let n = 0; n < 30; n += 1) await before.save(`n${n}.md`, `words ${n}`);
    expect(bodies()).toBe(30);
    mockNative = {};
    const after = await start();
    expect(await after.words("n29.md")).toBe("words 29");
    await until(() => bodies() === 0);
    expect(bodies()).toBe(0);
    const again = await start();
    for (let n = 0; n < 30; n += 1) expect(await again.words(`n${n}.md`)).toBe(`words ${n}`);
  });

  test("a sign-out leaves neither files nor rows", async () => {
    await (await start()).save("a.md", "A");
    mockNative = {};
    const app = await start();
    const files = bodies();
    await app.save("b.md", "B");
    expect(bodies()).toBe(files);
    await app.store.clearAll();
    expect([mockDisk.size, await app.store.roots()]).toEqual([0, []]);
  });

  test("one that won't open falls back to files rather than to nothing", async () => {
    await (await start()).save("a.md", "A");
    mockNative = {};
    mockFails = true;
    const app = await start();
    expect(await app.words("a.md")).toBe("A");
    await app.save("b.md", "B");
    expect(await app.words("b.md")).toBe("B");
  });
});

test("the package is listed as one an older app may not have", () => {
  const { core, gated } = require("../../native-deps.json") as { core: string[]; gated: string[] };
  expect([core.includes("expo-sqlite"), gated.includes("expo-sqlite")]).toEqual([false, true]);
});
