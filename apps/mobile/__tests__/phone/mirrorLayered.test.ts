/**
 * From files to SQLite without a download (`mirrorStoreLayered.ts`): the new store answers, the old files answer what
 * it does not have yet, and they move over a few at a time. Stopped anywhere, no note is lost; cleared, neither is left.
 */
import { beforeEach, describe, expect, test } from "@jest/globals";
import { currentEpoch, endSession } from "../../features/offline/epoch";
import { memoryStore } from "../../features/offline/memory";
import { mirroredNote, putMirroredNotes, readIndex, NOTHING_NEEDED } from "../../features/offline/mirror";
import { guardMirror, kvMirrorStore, type MirrorStore, type RawMirrorStore } from "../../features/offline/mirrorStoreCore";
import { layeredStore } from "../../features/offline/mirrorStoreLayered";
import { openSqlNotes, STATEMENTS } from "@context/offline-store";
import { testDb } from "./sqliteDb";

const note = (path: string, text: string, etag = "e1") => ({ kind: "file" as const, path, text, etag, visibility: "team" as const, inherited: "team" as const, exception: false, readOnly: false, encrypted: false });
const put = (store: MirrorStore, notes: ReturnType<typeof note>[], ws = "ws") =>
  putMirroredNotes(store, currentEpoch(), "private", ws, notes as never, NOTHING_NEEDED, 5);

let files: MirrorStore;
let fileCalls = 0;
let fileFailAt = 0;
let kept: ReturnType<typeof testDb>;

/** The files store as the phone has it, counted and able to fail. */
function oldRaw(): RawMirrorStore {
  const step = () => { fileCalls += 1; if (fileCalls === fileFailAt) throw new Error("file"); };
  return {
    kind: "files",
    readIndex: async (...a) => { step(); return files.readIndex(...a); },
    writeIndex: async (...a) => { step(); await files.writeIndex(currentEpoch(), ...a); },
    readBody: async (...a) => { step(); return files.readBody(...a); },
    writeBody: async (...a) => { step(); await files.writeBody(currentEpoch(), ...a); },
    removeBody: async (...a) => { step(); await files.removeBody(...a); },
    roots: async () => { step(); return files.roots(); },
    forgetWorkspace: async (id) => { step(); await files.forgetWorkspace(id); },
    clearAll: async () => { step(); await files.clearAll(); },
  };
}
/** The app opened (again) with SQLite over what is on the device. */
const open = async () => guardMirror(layeredStore(await openSqlNotes(kept.db), oldRaw()));
const words = async (store: MirrorStore, path: string, ws = "ws") => (await mirroredNote(store, "private", ws, path))?.value.text;

const MANY = Array.from({ length: 12 }, (_, n) => note(`n${n}.md`, `words ${n}`));
beforeEach(async () => {
  files = kvMirrorStore(memoryStore(), "files");
  fileCalls = fileFailAt = 0;
  kept = testDb();
  await put(files, MANY);
  await files.writeBody(currentEpoch(), "private", "ws", "base", "n1.md", "an unsent edit's ancestor");
  await files.writeBody(currentEpoch(), "private", "filed-away", "base", "x.md", "another account's ancestor");
});

const carryAll = async (store: MirrorStore, limit = 5) => {
  for (let turn = 0; turn < 20; turn += 1) if ((await store.carry!(currentEpoch(), limit)) === 0) return turn + 1;
  throw new Error("never finished");
};

describe("files to SQLite", () => {
  test("every note is there at once, before anything has moved", async () => {
    const store = await open();
    for (const each of MANY) expect(await words(store, each.path)).toBe(each.text);
  });

  test("they move a few at a time, and the files go", async () => {
    const store = await open();
    expect(await carryAll(store)).toBeGreaterThan(1);
    for (const each of MANY) {
      expect(await files.readBody("private", "ws", "current", each.path)).toBeNull();
      expect(await words(await open(), each.path)).toBe(each.text);
    }
  });

  // An unsent edit is merged against its ancestor. No list names it, so nothing could move it: it has to stay readable.
  test("an unsent edit's ancestor is still found after the move", async () => {
    const store = await open();
    await carryAll(store);
    expect(await store.readBody("private", "ws", "base", "n1.md")).toBe("an unsent edit's ancestor");
    expect(await store.readBody("private", "filed-away", "base", "x.md")).toBe("another account's ancestor");
  });

  test("a note saved since is never replaced by its old file", async () => {
    const store = await open();
    await put(store, [note("n3.md", "newer", "e2")]);
    await carryAll(store);
    expect(await words(store, "n3.md")).toBe("newer");
  });

  test("a note removed since does not come back", async () => {
    const store = await open();
    await store.removeBody("private", "ws", "current", "n4.md");
    await carryAll(store);
    expect(await store.readBody("private", "ws", "current", "n4.md")).toBeNull();
    expect(await words(await open(), "n4.md")).toBeUndefined();
  });

  test("moving and saving at the same time keeps what was saved", async () => {
    const store = await open();
    const moving = carryAll(store, 2);
    await Promise.all(MANY.map((each) => put(store, [note(each.path, `newer ${each.path}`, "e2")])));
    await moving;
    for (const each of MANY) expect(await words(store, each.path)).toBe(`newer ${each.path}`);
  });

  test("stopped or failing at any step, no note is lost, and the next opening finishes", async () => {
    for (const where of ["files", "sqlite"] as const) {
      for (let fail = 1; fail <= 40; fail += 3) {
        files = kvMirrorStore(memoryStore(), "files");
        await put(files, MANY);
        kept = testDb();
        const store = await open();
        fileCalls = kept.calls.statements = 0;
        if (where === "files") fileFailAt = fail;
        else kept.calls.failAt = fail;
        await carryAll(store, 4).catch(() => {});
        fileFailAt = kept.calls.failAt = 0;
        const again = await open();
        for (const each of MANY) expect([where, fail, await words(again, each.path)]).toEqual([where, fail, each.text]);
        await carryAll(again);
        for (const each of MANY) expect(await words(again, each.path)).toBe(each.text);
      }
    }
  });

  test("a note opened by itself is found while it is still a file, or asked for the slow way", async () => {
    const store = await open();
    await readIndex(store, "private", "ws");
    // `null` would say "not on this device", which is false.
    await expect(store.readNote!("private", "ws", "n1.md").then((found) => found?.text ?? "nothing")).rejects.toThrow();
    await carryAll(store);
    expect((await store.readNote!("private", "ws", "n1.md"))?.text).toBe("words 1");
    expect(await store.readNote!("private", "ws", "never.md")).toBeNull();
  });
});

describe("clearing both", () => {
  test("a sign-out half way leaves neither copy, and the move does not go on", async () => {
    const store = await open();
    await store.carry!(currentEpoch(), 3);
    const epoch = currentEpoch();
    endSession();
    await store.clearAll();
    expect(await store.carry!(epoch, 3)).toBeNull();
    expect([await files.roots(), await (await open()).roots()]).toEqual([[], []]);
  });

  test("a forgotten workspace goes from both, and the others stay", async () => {
    await put(files, [note("o.md", "other")], "other");
    const store = await open();
    await store.carry!(currentEpoch(), 3);
    await store.forgetWorkspace("ws");
    await carryAll(store);
    expect((await store.roots()).map((root) => root.workspaceId).sort()).toEqual(["filed-away", "other"]);
    expect(await words(store, "o.md", "other")).toBe("other");
  });

  // Sabotage: stop at the first failure and the files stay readable on a signed-out phone.
  test("one copy failing to clear still clears the other, and says so", async () => {
    const store = await open();
    await carryAll(store);
    kept.calls.statements = 0;
    kept.calls.failAt = 1;
    await expect(store.clearAll()).rejects.toThrow();
    expect(await files.roots()).toEqual([]);
  });
});
