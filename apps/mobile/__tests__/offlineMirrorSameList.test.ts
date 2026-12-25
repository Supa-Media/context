import { beforeEach, describe, expect, test } from "@jest/globals";
import { currentEpoch } from "../features/offline/epoch";
import { treeThroughGateway } from "../features/offline/gatewayTree";
import { parseIndex, putMirroredNotes, readIndex } from "../features/offline/mirror";
import { FULL_WALK_MS } from "../features/offline/mirrorListing";
import { memoryMirrorStore, type MirrorStore } from "../features/offline/mirrorStoreCore";
import { syncAll, type BatchRead, type ManifestEntry, type MirrorSyncDeps } from "../features/offline/mirrorSync";

/**
 * A list the gateway sends word for word again is put down unread
 * (`markToAsk`, `mirrorListing.ts`): a pass over every workspace each five
 * minutes unpacked all of them, and the Rust app's page grew by 250 MB while it did.
 *
 * Sabotage, confirmed: asking with the mark whatever is on the device fails
 * "a workspace kept on the device again"; never dropping the mark on a commit
 * fails "a run that stopped part-way".
 */

const W = "w1";
let store: MirrorStore;
let clock: number;
let remote: Map<string, string>;
let kept: (path: string) => boolean;
let asked: (string | undefined)[];
let read: string[];
let unpacked: number;
let refuse: boolean;

const entry = (path: string, etag: string): ManifestEntry => ({
  path, etag, size: 1, visibility: "private", inherited: "private", exception: false, readOnly: false,
});

const answer = (): string =>
  JSON.stringify({ entries: [...remote].map(([path, etag]) => entry(path, etag)), folders: [], cursor: null, truncated: false, manifestUsable: true });

const fetchImpl = (async () => new Response(answer(), { status: 200 })) as unknown as typeof fetch;

const deps = (): MirrorSyncDeps => {
  const epoch = currentEpoch();
  return {
    store,
    epoch,
    mine: () => epoch === currentEpoch(),
    now: () => clock,
    needed: async () => () => new Set(),
    keepsBody: (_id, path) => kept(path),
    // As in the app: a change log is offered, and a gateway walk leaves no place in it.
    changes: async () => {
      throw new Error("nothing to catch up from");
    },
    manifest: async (_id, cursor, known) => {
      asked.push(known);
      const page = await treeThroughGateway({ url: "https://gateway.test/files/tree", token: async () => "t", cursor, known, fetchImpl });
      if (page === null) throw new Error("no page");
      if (page.same !== true) unpacked += 1;
      return page;
    },
    readNotes: async (_id, paths): Promise<BatchRead[]> => {
      if (refuse) throw new Error("offline");
      read.push(...paths);
      return paths.map((path) => ({
        path,
        outcome: "read" as const,
        note: { path, text: path, etag: remote.get(path)!, visibility: "private" as const, inherited: "private" as const, exception: false, readOnly: false },
      }));
    },
  };
};

const pass = () => syncAll(deps(), [{ workspaceId: W, tier: "private" }]);
const bodies = async () => [...(await readIndex(store, "private", W))!.entries.values()].filter((each) => each.body).map((each) => each.path);

beforeEach(async () => {
  store = memoryMirrorStore();
  clock = 1_000_000;
  remote = new Map([["a.md", "1"], ["archive/b.md", "1"]]);
  kept = () => true;
  asked = [];
  read = [];
  unpacked = 0;
  refuse = false;
  await pass();
  expect((await bodies()).sort()).toEqual(["a.md", "archive/b.md"]);
  expect(unpacked).toBe(1);
});

describe("the same list again", () => {
  test("is not unpacked, and changes nothing", async () => {
    const before = await store.readIndex("private", W);
    expect(await pass()).toEqual([]);
    expect(asked[1]).toMatch(/^[0-9a-f]{64}$/);
    expect(unpacked).toBe(1);
    expect(await store.readIndex("private", W)).toBe(before);
  });

  test("a changed note is a different list, and is fetched", async () => {
    remote.set("a.md", "2");
    read = [];
    await pass();
    expect(read).toEqual(["a.md"]);
    expect(unpacked).toBe(2);
    await pass();
    expect(unpacked).toBe(2);
  });

  test("a note that left is a different list, and leaves the device", async () => {
    remote.delete("a.md");
    await pass();
    expect(await bodies()).toEqual(["archive/b.md"]);
  });

  test("is unpacked all the same once an hour", async () => {
    clock += FULL_WALK_MS;
    await pass();
    expect(unpacked).toBe(2);
  });

  test("a workspace kept on the device again downloads what was left out", async () => {
    kept = (path) => !path.startsWith("archive/");
    await pass();
    expect(await bodies()).toEqual(["a.md"]);
    kept = () => true;
    await pass();
    expect((await bodies()).sort()).toEqual(["a.md", "archive/b.md"]);
  });

  test("a run that stopped part-way is not taken for a whole one", async () => {
    remote.set("a.md", "2");
    refuse = true;
    await pass();
    // The old list again: what it says is not what is here any more.
    expect(parseIndex(await store.readIndex("private", W))?.said).toBeUndefined();
    refuse = false;
    await pass();
    expect((await readIndex(store, "private", W))!.entries.get("a.md")!.rawEtag).toBe("2");
  });

  test("the mark is kept with the list", async () => {
    expect(parseIndex(await store.readIndex("private", W))?.said?.at).toBe(1_000_000);
    await putMirroredNotes(store, currentEpoch(), "private", W, [], () => new Set(), clock);
    expect(parseIndex(await store.readIndex("private", W))?.said).toBeDefined();
  });
});

test("a runtime with no way to mark an answer reads it as JSON, and marks nothing", async () => {
  const real = Object.getOwnPropertyDescriptor(globalThis, "crypto")!;
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: undefined });
  try {
    const body = JSON.parse(answer()) as unknown;
    const phone = (async () => ({ status: 200, json: async () => body })) as unknown as typeof fetch;
    const page = await treeThroughGateway({ url: "https://gateway.test/files/tree", token: async () => "t", cursor: undefined, known: "", fetchImpl: phone });
    expect(page?.entries).toHaveLength(remote.size);
    expect(page?.mark).toBeUndefined();
  } finally {
    Object.defineProperty(globalThis, "crypto", real);
  }
});

test("one with nothing to download is finished before the next is asked for", async () => {
  const order: string[] = [];
  const base = deps();
  store = memoryMirrorStore();
  const empty = { ...base, store, manifest: async (id: string) => {
    order.push(`list ${id}`);
    return { entries: id === "w2" ? [entry("n.md", "1")] : [], folders: [], cursor: null, truncated: false, manifestUsable: true };
  } };
  remote.set("n.md", "1");
  await syncAll(empty, ["w1", "w2", "w3"].map((workspaceId) => ({ workspaceId, tier: "private" as const })), (run) => void order.push(`done ${run.workspaceId}`));
  expect(order).toEqual(["list w1", "done w1", "list w2", "list w3", "done w3", "done w2"]);
});
