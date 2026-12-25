import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { endSession, currentEpoch } from "../features/offline/epoch";
import { memoryStore } from "../features/offline/memory";
import { parseIndex, putMirroredNotes, readIndex, updateIndex, type MirrorEntry, type MirrorIndex } from "../features/offline/mirror";
import { mirroredTree, treeOf } from "../features/offline/mirror";
import { adoptMirroredTree } from "../features/console/files/fileBrowser/liveListing";
import { CONFIRMED_AGAIN_MS, DraftEntries } from "../features/offline/mirrorHeld";
import { syncContext, type MirrorSyncDeps } from "../features/offline/mirrorSync";
import { forgetMirrorSearch, searchMirror, SEARCH_KEPT_MS } from "../features/offline/mirrorSearch";
import { guardMirror, kvMirrorStore, type MirrorStore, type RawMirrorStore } from "../features/offline/mirrorStoreCore";

/** The parsed list a page holds, and that only what changed is written back (`mirrorHeld.ts`). */

const row = (path: string, etag = "e1", more: Partial<MirrorEntry> = {}): MirrorEntry => ({
  path, etag, rawEtag: etag, visibility: "team", inherited: "team", exception: false, readOnly: false, body: false, syncedAt: 1, ...more,
});

/** The Rust app's store: rows and a few words about the list, kept apart. */
function app() {
  const lists = new Map<string, { rows: Map<string, unknown>; meta: Record<string, unknown> }>();
  const calls = { read: 0, whole: 0, put: 0, removed: 0 };
  const inner = memoryStore();
  const kv = kvMirrorStore(inner, "files");
  let fails = 0;
  const raw: RawMirrorStore = {
    kind: "files",
    readIndex: async (scope, id) => {
      calls.read += 1;
      const list = lists.get(`${scope}/${id}`);
      return list === undefined ? null : JSON.stringify({ ...list.meta, entries: [...list.rows.values()] });
    },
    writeIndex: async (scope, id, json) => {
      calls.whole += 1;
      const { entries, ...meta } = JSON.parse(json) as { entries: MirrorEntry[] };
      lists.set(`${scope}/${id}`, { meta, rows: new Map(entries.map((entry) => [entry.path, entry])) });
    },
    applyIndex: async (scope, id, put, remove, meta) => {
      if (fails > 0 && (fails -= 1) === 0) throw new Error("disk");
      const list = lists.get(`${scope}/${id}`) ?? { rows: new Map<string, unknown>(), meta: {} };
      if (!lists.has(`${scope}/${id}`) && meta === null) return false;
      if (meta !== null) list.meta = JSON.parse(meta) as Record<string, unknown>;
      for (const entry of JSON.parse(JSON.stringify(put)) as MirrorEntry[]) list.rows.set(entry.path, entry);
      for (const path of remove) list.rows.delete(path);
      calls.put += put.length;
      calls.removed += remove.length;
      lists.set(`${scope}/${id}`, list);
      return true;
    },
    readBody: (...at) => kv.readBody(...at),
    writeBody: async (...at) => void (await kv.writeBody(currentEpoch(), ...at)),
    removeBody: async (...at) => void (await kv.removeBody(...at)),
    roots: () => kv.roots(),
    forgetWorkspace: async (id) => {
      for (const key of [...lists.keys()]) if (key.endsWith(`/${id}`)) lists.delete(key);
    },
    clearAll: async () => lists.clear(),
  };
  return { store: guardMirror(raw), calls, failAt: (n: number) => (fails = n) };
}

const change = (store: MirrorStore, work: (index: MirrorIndex) => void | boolean) =>
  updateIndex(store, currentEpoch(), "team", "ws", async (index) => work(index) !== false);

const plain = (index: MirrorIndex | null) =>
  index && { ...index, entries: [...index.entries].sort(([a], [b]) => (a < b ? -1 : 1)), folders: [...index.folders] };

let shell = app();
beforeEach(() => {
  shell = app();
  forgetMirrorSearch();
});

const fill = (count: number) =>
  change(shell.store, (index) => {
    for (let n = 0; n < count; n += 1) index.entries.set(`n${n}.md`, row(`n${n}.md`));
  });

describe("the held list", () => {
  test("is read once, and a change writes only the rows that changed", async () => {
    await fill(1_200);
    shell.calls.read = shell.calls.put = 0;
    await change(shell.store, (index) => {
      index.entries.set("n3.md", row("n3.md", "e2"));
      index.entries.set("n4.md", row("n4.md"));
      index.entries.delete("n5.md");
      index.folders.set("a", "private");
    });
    const now = await readIndex(shell.store, "team", "ws");
    expect(shell.calls).toEqual({ read: 0, whole: 0, put: 1, removed: 1 });
    expect([now?.entries.size, now?.entries.get("n3.md")?.etag, now?.entries.has("n5.md")]).toEqual([1_199, "e2", false]);
  });

  test("is always what the store holds, over many random changes", async () => {
    let seed = 11;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 200; round += 1) {
      await change(shell.store, (index) => {
        for (let step = 0; step < random(12); step += 1) {
          const path = `n${random(30)}.md`;
          if (random(3) === 0) index.entries.delete(path);
          else index.entries.set(path, row(path, `e${random(4)}`));
        }
        if (random(9) === 0) index.entries.clear();
        if (random(4) === 0) index.folders.set(`f${random(5)}`, "team");
        return random(5) !== 0;
      });
      const held = await readIndex(shell.store, "team", "ws");
      expect(plain(held)).toEqual(plain(parseIndex(await shell.store.readIndex("team", "ws"))));
    }
  });

  test("an abandoned change and a refused write leave no trace in it", async () => {
    await fill(3);
    const before = plain(await readIndex(shell.store, "team", "ws"));
    await change(shell.store, (index) => {
      index.entries.clear();
      index.folders.set("x", "private");
      return false;
    });
    expect(plain(await readIndex(shell.store, "team", "ws"))).toEqual(before);
    shell.failAt(1);
    await expect(change(shell.store, (index) => void index.entries.delete("n1.md"))).rejects.toThrow("disk");
    expect(plain(await readIndex(shell.store, "team", "ws"))).toEqual(before);
  });

  test("goes with a sign-out and with its workspace", async () => {
    await fill(2);
    await shell.store.forgetWorkspace("ws");
    expect(await readIndex(shell.store, "team", "ws")).toBeNull();
    await fill(2);
    endSession();
    await shell.store.clearAll();
    expect(await readIndex(shell.store, "team", "ws")).toBeNull();
  });

  test("a sign-out during a change writes nothing and holds nothing", async () => {
    await fill(2);
    const epoch = currentEpoch();
    const wrote = await updateIndex(shell.store, epoch, "team", "ws", async (index) => {
      index.entries.set("late.md", row("late.md"));
      endSession();
      await shell.store.clearAll();
      return true;
    });
    expect([wrote, await readIndex(shell.store, "team", "ws")]).toEqual([false, null]);
  });

  test("somebody still walking an older list sees it whole", async () => {
    await fill(3);
    const old = await readIndex(shell.store, "team", "ws");
    await change(shell.store, (index) => void index.entries.delete("n0.md"));
    expect(old?.entries.size).toBe(3);
  });

  test("a store other tabs write too is read each time", async () => {
    const inner = memoryStore();
    const [one, two] = [kvMirrorStore(inner, "indexeddb"), kvMirrorStore(inner, "indexeddb")];
    await change(one, (index) => void index.entries.set("a.md", row("a.md")));
    await readIndex(one, "team", "ws");
    await change(two, (index) => void index.entries.set("b.md", row("b.md")));
    expect((await readIndex(one, "team", "ws"))?.entries.size).toBe(2);
  });
});

describe("the tree drawn from it", () => {
  const tree = async () => (await mirroredTree(shell.store, "team", "ws"))!;
  const adopt = (current: Record<string, unknown>, next: Awaited<ReturnType<typeof tree>>) =>
    adoptMirroredTree(current as never, { ...next, complete: true, listedAt: 1 }, new Map(), false);

  test("is the same tree after a sync that changed no row, so nothing is drawn again", async () => {
    await change(shell.store, (index) => {
      for (const path of ["a/1.md", "a/2.md", "b/1.md"]) index.entries.set(path, row(path));
    });
    const before = await tree();
    const drawn = adopt({}, before);
    shell.calls.put = 0;
    await change(shell.store, (index) => {
      index.lastSyncedAt = 9;
      index.entries.set("a/1.md", row("a/1.md", "e1", { syncedAt: 50 }));
      index.folders = new Map(index.folders);
    });
    const after = await tree();
    expect([shell.calls.put, after.value === before.value, after.cachedAt]).toEqual([0, true, 9]);
    expect(adopt(drawn as never, after)).toBe(drawn);
  });

  test("keeps every folder but the changed one, and draws what a fresh one would", async () => {
    await change(shell.store, (index) => {
      for (const path of ["a/1.md", "a/2.md", "b/1.md", "b/c/1.md"]) index.entries.set(path, row(path));
    });
    const before = await tree();
    await change(shell.store, (index) => {
      index.entries.set("a/1.md", row("a/1.md", "e1", { visibility: "private", updatedAt: 7 }));
      index.entries.set("a/3.md", row("a/3.md"));
      index.entries.delete("b/c/1.md");
    });
    const after = await tree();
    const index = (await readIndex(shell.store, "team", "ws"))!;
    expect(after.value.get("b")).not.toBe(before.value.get("b"));
    expect(after.value.get("")).toBe(before.value.get(""));
    expect(after.value.get("a")).not.toBe(before.value.get("a"));
    expect(after.value.has("b/c")).toBe(false);
    const fresh = treeOf({ ...index, entries: new Map([...index.entries].map(([path, entry]) => [path, { ...entry }])) });
    expect([...after.value].sort()).toEqual([...fresh].sort());
  });

  test("a confirmation is written once a day, not once a walk", async () => {
    await fill(1);
    shell.calls.put = 0;
    const at = async (syncedAt: number) => {
      await change(shell.store, (index) => void index.entries.set("n0.md", row("n0.md", "e1", { syncedAt })));
      return shell.calls.put;
    };
    expect([await at(60_000), await at(CONFIRMED_AGAIN_MS + 1)]).toEqual([0, 1]);
  });
});

describe("a walk that finds nothing new", () => {
  test("writes no row, whatever is in it", async () => {
    const listed = ["a/1.md", "a/2.md", "a/pic.png"].map((path) => ({
      path, etag: "e1", size: 10, updatedAt: 5, visibility: "team" as const, inherited: "team" as const, exception: false, readOnly: false,
    }));
    let now = 1_000;
    const deps = {
      store: shell.store,
      epoch: currentEpoch(),
      mine: () => true,
      now: () => (now += 60_000),
      needed: async () => () => new Set<string>(),
      manifest: async () => ({ entries: listed, folders: [], cursor: null, truncated: false, manifestUsable: true }),
      readNotes: async (_: string, paths: readonly string[]) =>
        paths.map((path) => ({
          path,
          outcome: "read" as const,
          note: { path, text: "words", etag: "e1", visibility: "team" as const, inherited: "team" as const, exception: false, readOnly: false },
        })),
    } as unknown as MirrorSyncDeps;
    const walk = () => syncContext(deps, { workspaceId: "ws", tier: "team" });
    expect((await walk())?.fetched).toBe(2);
    await walk();
    const { value } = (await mirroredTree(shell.store, "team", "ws"))!;
    shell.calls.put = 0;
    expect(await walk()).toMatchObject({ complete: true, fetched: 0 });
    expect(shell.calls.put).toBe(0);
    expect((await mirroredTree(shell.store, "team", "ws"))!.value).toBe(value);
    listed[0] = { ...listed[0]!, visibility: "team", updatedAt: 6 };
    await walk();
    expect(shell.calls.put).toBe(1);
  });
});

describe("a draft", () => {
  test("counts and lists as a Map would", () => {
    const base = new Map([["a", row("a")], ["b", row("b")]]);
    const draft = new DraftEntries(base);
    draft.set("b", row("b", "e2")).set("c", row("c"));
    draft.delete("a");
    expect([draft.size, [...draft.keys()], [...draft.values()].map((entry) => entry.etag)]).toEqual([2, ["b", "c"], ["e2", "e1"]]);
    draft.set("b", row("b")).set("a", row("a"));
    draft.delete("c");
    expect([draft.size, draft.changes(), base.size]).toEqual([2, { put: [], remove: [] }, 2]);
    draft.delete("a");
    draft.delete("a");
    expect([draft.size, draft.changes().remove]).toEqual([1, ["a"]]);
  });
});

describe("search over the held list", () => {
  const put = (text: string, etag: string) =>
    putMirroredNotes(shell.store, currentEpoch(), "team", "ws", [{ path: "a.md", text, etag, rawEtag: etag, visibility: "team", inherited: "team", exception: false, readOnly: false }], () => new Set(), 1);

  test("sees a change, and lets the text go when the searching is over", async () => {
    await put("first words", "e1");
    const found = async (words: string) => (await searchMirror(shell.store, "team", "ws", words)).hits.length;
    expect(await found("first")).toBe(1);
    await put("second words", "e2");
    expect([await found("first"), await found("second")]).toEqual([0, 1]);
    const reads = jest.spyOn(shell.store, "readBody");
    await found("second");
    expect(reads).toHaveBeenCalledTimes(0);
    jest.useFakeTimers();
    try {
      await found("second");
      jest.advanceTimersByTime(SEARCH_KEPT_MS);
      await found("second");
      expect(reads).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});
