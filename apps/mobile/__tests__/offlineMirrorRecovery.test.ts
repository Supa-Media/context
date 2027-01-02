import { beforeEach, expect, jest, test } from "@jest/globals";
import { testDb as mockTestDb } from "./phone/sqliteDb";

let mockDb: ReturnType<typeof mockTestDb>;
let mockOffline = false;
let mockSetupFailure = false;
const mockFiles = new Map<string, string>();

jest.mock("expo-modules-core", () => ({ requireOptionalNativeModule: () => ({}) }));
jest.mock("expo-sqlite", () => ({
  openDatabaseAsync: async () => {
    if (mockOffline) throw new Error("Error code \x1a: file is not a database");
    return {
      getAllAsync: async (sql: string, params: never[]) => {
        if (mockSetupFailure) {
          mockSetupFailure = false;
          throw new Error("Error code 11: database disk image is malformed");
        }
        return (await mockDb.db.run([[sql, params]]))[0];
      },
      withTransactionAsync: async (run: () => Promise<void>) => run(),
      closeAsync: async () => {},
    };
  },
  deleteDatabaseAsync: async () => {
    if (mockOffline) throw new Error("delete failed");
    mockDb = mockTestDb();
  },
}));

jest.mock("expo-file-system", () => {
  class Entry {
    uri: string;
    constructor(...parts: (Entry | string)[]) {
      this.uri = parts.map((part) => typeof part === "string" ? part : part.uri).join("/");
    }
  }
  class File extends Entry {
    get exists() { return mockFiles.has(this.uri); }
    async text() { return mockFiles.get(this.uri); }
    write(value: string) { mockFiles.set(this.uri, value); }
    delete() { mockFiles.delete(this.uri); }
  }
  class Directory extends Entry {
    get exists() { return [...mockFiles.keys()].some((key) => key.startsWith(this.uri + "/")); }
    create() {}
    list() { return []; }
    delete() {
      for (const key of mockFiles.keys()) if (key.startsWith(this.uri + "/")) mockFiles.delete(key);
    }
  }
  return { File, Directory, Paths: { document: new Directory("doc") } };
});

async function restart() {
  jest.resetModules();
  const { openMirrorStore } = require("../features/offline/mirrorStore.ts") as typeof import("../features/offline/mirrorStore");
  const { currentEpoch } = require("../features/offline/epoch") as typeof import("../features/offline/epoch");
  const store = (await openMirrorStore())!;
  return { store, epoch: currentEpoch() };
}

beforeEach(() => {
  mockDb = mockTestDb();
  mockFiles.clear();
  mockOffline = mockSetupFailure = false;
});

test.each(["sign out", "forget"])("%s during a failed open and delete cannot revive old notes", async (action) => {
  const first = await restart();
  expect(first.store.carry).toBeDefined();
  await first.store.writeBody(first.epoch, "private", "ws", "current", "a.md", "old");
  mockOffline = true;
  const fallback = await restart();
  expect(fallback.store.carry).toBeUndefined();
  if (action === "sign out") await fallback.store.clearAll();
  else await fallback.store.forgetWorkspace("ws");
  mockOffline = false;
  const again = await restart();
  expect(again.store.carry).toBeDefined();
  expect(await again.store.readBody("private", "ws", "current", "a.md")).toBeNull();
});

test("replacing SQLite preserves a pending picture and its upload index until sign-out", async () => {
  const first = await restart();
  const picture = "paste-12345678.png";
  const index = JSON.stringify({ [picture]: { pending: { contentType: "image/png", queuedAt: 1 } } });
  await first.store.writeBody(first.epoch, "team", "ws", "pictures", picture, "data:image/png;base64,AA==");
  await first.store.writeBody(first.epoch, "team", "ws", "pictures", ".index", index);
  const previous = mockDb;
  mockSetupFailure = true;
  const { store } = await restart();
  expect(mockDb).not.toBe(previous);
  expect(await store.readBody("team", "ws", "pictures", ".index")).toBe(index);
  expect(await store.readBody("team", "ws", "pictures", picture)).toBe("data:image/png;base64,AA==");
  await store.clearAll();
  expect(await store.readBody("team", "ws", "pictures", picture)).toBeNull();
  expect(await store.readBody("team", "ws", "pictures", ".index")).toBeNull();
});
