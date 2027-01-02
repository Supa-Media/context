/** Changes waiting on the phone (`offline/changes/changeStore.ts`): they are somebody's own work, and there is no other copy. */
import { beforeEach, describe, expect, test } from "@jest/globals";
import { changeStore } from "../../features/offline/changes/changeStore";
import type { PropertyChange } from "../../features/offline/changes/propertyChanges";
import { isOwnTyping, keysForDepartedContexts, keysForWorkspace, ownedKeys } from "../../features/offline/keys";
import { memoryStore, type KeyValueStore } from "../../features/offline/memory";

let n = 0;
const change = (key: string, value: string, more: Partial<PropertyChange> = {}): PropertyChange => ({ id: `c${(n += 1)}`, noteId: "note-1", path: "projects/a.md", key, was: "open", value, at: n, ...more });
let kv: KeyValueStore;
beforeEach(() => { kv = memoryStore(); });

describe("waiting changes", () => {
  test("outlive the app being closed", async () => {
    await changeStore(kv, "ws").add(change("status", "done"));
    expect((await changeStore(kv, "ws").list()).map((each) => each.value)).toEqual(["done"]);
    expect(await changeStore(kv, "other").list()).toEqual([]);
  });

  test("made at the same moment are all kept", async () => {
    await Promise.all(Array.from({ length: 20 }, (_, at) => changeStore(kv, "ws").add(change(`field-${at}`, "x"))));
    expect(await changeStore(kv, "ws").list()).toHaveLength(20);
  });

  // The person is told it isn't kept. Sabotage: swallow the failure and the app says "saved on this phone" of nothing.
  test("a phone with no room says so, and the next one still works", async () => {
    let full = true;
    const store = changeStore({ ...kv, set: async (key, value) => { if (full) throw new Error("full"); await kv.set(key, value); } }, "ws");
    await expect(store.add(change("status", "done"))).rejects.toThrow("full");
    full = false;
    expect(await store.add(change("status", "done"))).toHaveLength(1);
  });

  test("a store that can't be read is never written over", async () => {
    await changeStore(kv, "ws").add(change("status", "done"));
    const broken = changeStore({ ...kv, getOrThrow: async () => { throw new Error("locked"); } }, "ws");
    await expect(broken.add(change("owner", "ada"))).rejects.toThrow("locked");
    expect(await changeStore(kv, "ws").list()).toHaveLength(1);
  });

  test("one that was settled while the person changed it again is not lost", async () => {
    const store = changeStore(kv, "ws");
    const first = change("status", "doing");
    await store.add(first);
    await store.add(change("status", "done"));
    await store.settle(first, null);
    expect((await store.list()).map((each) => each.value)).toEqual(["done"]);
  });

  test("the last one settled leaves no record behind", async () => {
    const store = changeStore(kv, "ws");
    const one = change("status", "done");
    await store.add(one);
    await store.settle(one, null);
    expect(await kv.keys()).toEqual([]);
  });

  test("a damaged entry is left out and the others stay", async () => {
    const store = changeStore(kv, "ws");
    await store.add(change("status", "done"));
    const [key] = await kv.keys();
    const saved = JSON.parse((await kv.get(key!))!) as { changes: unknown[] };
    saved.changes.push({ id: "x", value: 4 }, null);
    await kv.set(key!, JSON.stringify(saved));
    expect(await store.list()).toHaveLength(1);
  });
});

describe("clearing", () => {
  test("they go with a sign-out and with their workspace, and never with a list that came back short", async () => {
    await changeStore(kv, "ws").add(change("status", "done"));
    const keys = await kv.keys();
    expect(ownedKeys(keys)).toEqual(keys);
    expect(keysForWorkspace(keys, "ws")).toEqual(keys);
    expect(keysForWorkspace(keys, "other")).toEqual([]);
    expect(isOwnTyping("change")).toBe(true);
    expect(keysForDepartedContexts(keys, ["other"])).toEqual([]);
  });
});
