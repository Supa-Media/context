/**
 * Opening a note while the phone is syncing (`guardMirror`): the list is parsed once, and a note being opened does not
 * stand behind a sync's writes. What a sign-out cleared is never read back, whatever passed what.
 */
import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { currentEpoch, endSession } from "../../features/offline/epoch";
import { memoryStore } from "../../features/offline/memory";
import { readIndex, updateIndex, type MirrorEntry } from "../../features/offline/mirror";
import { guardMirror, kvMirrorStore, type RawMirrorStore } from "../../features/offline/mirrorStoreCore";

jest.mock("expo-file-system", () => ({
  Paths: { document: "doc" },
  Directory: class { exists = false; create() {} list() { return []; } delete() {} },
  File: class { exists = false; },
}));

/** A store whose every operation waits to be let go, one at a time. */
function slow(more: Partial<RawMirrorStore> = {}) {
  const kv = kvMirrorStore(memoryStore(), "memory");
  const started: string[] = [];
  const gates: (() => void)[] = [];
  const at = async <T,>(name: string, work: () => Promise<T>): Promise<T> => {
    started.push(name);
    await new Promise<void>((resolve) => gates.push(resolve));
    return work();
  };
  const raw: RawMirrorStore = {
    kind: "files",
    readIndex: (...a) => at("readIndex", () => kv.readIndex(...a)),
    writeIndex: (...a) => at("writeIndex", async () => void (await kv.writeIndex(currentEpoch(), ...a))),
    readBody: (...a) => at(`read ${a[3]}`, () => kv.readBody(...a)),
    writeBody: (...a) => at(`write ${a[3]}`, async () => void (await kv.writeBody(currentEpoch(), ...a))),
    removeBody: (...a) => at(`remove ${a[3]}`, () => kv.removeBody(...a)),
    roots: () => kv.roots(),
    forgetWorkspace: (id) => at("forget", () => kv.forgetWorkspace(id)),
    clearAll: () => at("clear", () => kv.clearAll()),
    ...more,
  };
  const settle = async () => { for (let n = 0; n < 20; n += 1) await Promise.resolve(); };
  /** Let everything through, and answer the order it ran in. */
  const drain = async () => {
    await settle();
    while (gates.length > 0) { gates.shift()!(); await settle(); await new Promise((resolve) => setTimeout(resolve, 0)); await settle(); }
    return started;
  };
  return { store: guardMirror(raw), started, settle, drain };
}

const row = (path: string): MirrorEntry => ({ path, etag: "e", rawEtag: "e", visibility: "team", inherited: "team", exception: false, readOnly: false, body: false, syncedAt: 1 });

describe("a note being opened", () => {
  const sync = (store: ReturnType<typeof slow>["store"], count = 5) => {
    for (let n = 0; n < count; n += 1) void store.writeBody(currentEpoch(), "private", "ws", "current", `s${n}.md`, "x");
  };

  test("waits for the write in progress and passes those still waiting", async () => {
    const { store, settle, drain } = slow();
    sync(store);
    await settle();
    void store.readBody("private", "ws", "current", "opened.md");
    const ran = await drain();
    expect(ran).toEqual(["write s0.md", "read opened.md", "write s1.md", "write s2.md", "write s3.md", "write s4.md"]);
  });

  test("never passes a write of its own note: what was saved is what is read", async () => {
    const { store, settle, drain } = slow();
    sync(store, 2);
    void store.writeBody(currentEpoch(), "private", "ws", "current", "opened.md", "new words");
    sync(store, 2);
    await settle();
    const read = store.readBody("private", "ws", "current", "opened.md");
    await drain();
    expect(await read).toBe("new words");
  });

  test("never passes a removal, a forgotten workspace or a sign-out", async () => {
    for (const clear of ["clearAll", "forgetWorkspace", "removeBody"] as const) {
      const { store, settle, drain } = slow();
      void store.writeBody(currentEpoch(), "private", "ws", "current", "opened.md", "secret");
      await drain();
      sync(store, 2);
      if (clear === "clearAll") void store.clearAll();
      else if (clear === "forgetWorkspace") void store.forgetWorkspace("ws");
      else void store.removeBody("private", "ws", "current", "opened.md");
      sync(store, 2);
      await settle();
      const read = store.readBody("private", "ws", "current", "opened.md");
      await drain();
      expect([clear, await read]).toEqual([clear, null]);
    }
  });

  test("two reads are answered in the order they were asked", async () => {
    const { store, settle, drain } = slow();
    sync(store, 2);
    await settle();
    void store.readBody("private", "ws", "current", "a.md");
    void store.readBody("private", "ws", "current", "b.md");
    expect((await drain()).slice(1, 3)).toEqual(["read a.md", "read b.md"]);
  });

  test("a write queued before a sign-out is still dropped after it", async () => {
    const { store, drain } = slow();
    sync(store, 3);
    endSession();
    const ran = await drain();
    expect(ran).toHaveLength(0);
  });

  test("a read that fails is nothing found, and the next one still runs", async () => {
    const { store, drain } = slow({ readIndex: async () => { throw new Error("disk"); } });
    const index = store.readIndex("private", "ws");
    const body = store.readBody("private", "ws", "current", "a.md");
    await drain();
    expect([await index, await body]).toEqual([null, null]);
  });
});

describe("the list", () => {
  let reads = 0;
  const counted = (alone?: true) => {
    reads = 0;
    const kv = kvMirrorStore(memoryStore(), "files");
    return guardMirror({
      kind: "files",
      ...(alone === undefined ? {} : { alone }),
      readIndex: async (...a) => { reads += 1; return kv.readIndex(...a); },
      writeIndex: async (...a) => void (await kv.writeIndex(currentEpoch(), ...a)),
      readBody: (...a) => kv.readBody(...a),
      writeBody: async (...a) => void (await kv.writeBody(currentEpoch(), ...a)),
      removeBody: (...a) => kv.removeBody(...a),
      roots: () => kv.roots(),
      forgetWorkspace: (id) => kv.forgetWorkspace(id),
      clearAll: () => kv.clearAll(),
    });
  };
  const add = (store: ReturnType<typeof counted>, path: string) =>
    updateIndex(store, currentEpoch(), "private", "ws", (index) => { index.entries.set(path, row(path)); return true; });

  beforeEach(() => { reads = 0; });

  test("of a store one page has to itself is parsed once, its own writes included", async () => {
    const store = counted(true);
    await add(store, "a.md");
    reads = 0;
    for (let n = 0; n < 5; n += 1) await readIndex(store, "private", "ws");
    await add(store, "b.md");
    expect([...(await readIndex(store, "private", "ws"))!.entries.keys()]).toEqual(["a.md", "b.md"]);
    expect(reads).toBe(0);
  });

  test("goes with a sign-out and with its workspace", async () => {
    const store = counted(true);
    await add(store, "a.md");
    await store.forgetWorkspace("ws");
    expect(await readIndex(store, "private", "ws")).toBeNull();
    await add(store, "a.md");
    await store.clearAll();
    expect(await readIndex(store, "private", "ws")).toBeNull();
  });

  test("of a store other tabs write is still read each time", async () => {
    const store = counted();
    await add(store, "a.md");
    reads = 0;
    await readIndex(store, "private", "ws");
    await readIndex(store, "private", "ws");
    expect(reads).toBe(2);
    expect(store.revision).toBeUndefined();
  });

  test("the phone's files are such a store: one app, one page", () => {
    const { fileMirrorStore } = require("../../features/offline/mirrorStore.ts") as typeof import("../../features/offline/mirrorStore");
    expect(typeof fileMirrorStore().revision).toBe("function");
  });
});
