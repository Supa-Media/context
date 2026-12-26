/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { ManifestPage } from "../features/offline/mirrorSync";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * How long a note somebody may no longer read stays saved in their open app (SUPA-203). Other changes wait five
 * minutes for a background listing (`FEED_PASS_FLOOR_MS`); losing a note must take no longer than it did before that.
 *
 * What the app hears is one head per workspace. With an updated gateway its second half moves only when access does
 * (`apps/mcp/test/treeHeadAccess.test.mjs` holds which changes move it: a share taken back, a note or folder made
 * private, a group left or deleted). An older gateway sends one digest that cannot say.
 *
 * Sabotage record (2026-12-24), each run and seen to fail:
 * - `promptFeed` following nothing fails every "leaves" test;
 * - dropping `atOnce` fails "the workspace on screen";
 * - `accessOf` answering "" for an older head fails both "before the server is updated" tests;
 * - dropping the `failed` retry fails "a listing that failed";
 * - `putMirroredNotes` without `listedOnly` in `mirrorSync.ts` fails "a download under way", and in
 *   `mirrorFolder.ts` "a project folder's own download";
 * - dropping `owed`, or an offline listing answering "nothing", fails "asked while offline";
 * - `commitListing` taking its place while a listed note is stale (`waiting`) fails "saved again by the next pass" and all "an edit is not lost";
 * - keeping `said` in `putMirroredNotes` fails "a note opened here before any listing named it";
 * - `refreshMetadata` answering "nothing" for every unchanged list fails "saved while the list was on its way";
 * - keeping `said` in `adoptCachedNotes` fails "an old copy taken in";
 * - keeping `changes` in `leaveUnnamed` fails all "with the object's marker, a note" and "an old copy"; `takeChanges` without its check on the place
 *   it was asked from, or `refreshMetadata` without `stillStands` after a catch-up, fails "other changes were on their way";
 * - `fetchContext` taking a whole list's marker over a note not in it (`unnamed`) fails "while a whole list's notes were downloading";
 * - `overtaken` answering false, or `commitListing` not asking it, fails "two asks answered out of order"; without its last check, "came to the same place";
 * - an overtaken listing always answering "listed" fails "a listing that a newer one overtook".
 */

jest.mock("../features/offline/mirrorStore", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { memoryMirrorStore } = require("../features/offline/mirrorStoreCore");
  let store = memoryMirrorStore();
  return { openMirrorStore: async () => store, mirrorSupported: () => true, freshStore: () => (store = memoryMirrorStore()) };
});
let mockReach = "online";
jest.mock("../features/offline/reachability", () => ({ useReachability: () => mockReach }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { FEED_PASS_FLOOR_MS, PROMPT_FLOOR_MS } = require("../features/offline/feedPasses") as typeof import("../features/offline/feedPasses");
const { openMirrorStore, freshStore } = require("../features/offline/mirrorStore") as typeof import("../features/offline/mirrorStore") & { freshStore: () => void };
const { requestMirrorFolder, requestMirrorRefresh } = require("../features/offline/mirrorEvents") as typeof import("../features/offline/mirrorEvents");
const { useMirrorSync } = require("../features/offline/useMirrorSync") as typeof import("../features/offline/useMirrorSync");
const { adoptCachedNotes, mirroredNote, putMirroredNotes, readIndex, updateIndex } = require("../features/offline/mirror") as typeof import("../features/offline/mirror");
const { refreshMetadata, syncContext } = require("../features/offline/mirrorSync") as typeof import("../features/offline/mirrorSync");
const { currentEpoch } = require("../features/offline/epoch") as typeof import("../features/offline/epoch");
/* eslint-enable @typescript-eslint/no-require-imports */

const NOTE = "projects/shared.md";
const MINUTE = 60_000;
const SHOWN = { visibility: "team", inherited: "team", exception: false, readOnly: false };
/** A head from an updated gateway, and one from an older gateway. */
const head = (content: number, access: number) => `object:${String(content).padStart(32, "0")}${String(access).padStart(32, "a")}`;
const oldHead = (content: number) => `object:${String(content).padStart(32, "0")}`;

let readable = true;
let refused = false;
let walks: string[] = [];
/** Set, a download waits for it: a read answered before the note was lost, and saved after. */
let reading: Promise<void> | null = null;
let etag = "e1";
/** Set, the list also names a note that every read refuses. */
let broken = false;
const BROKEN = "projects/broken.md";
/** The change log's place and the rules' version: a catch-up answers what is newer than the first, whole when the second moved. */
let logged = 1;
let ruled = 1;
/** Asks made with the object's marker. */
let asks = 0;
const entry = () => ({ path: NOTE, etag, size: 5, ...SHOWN });
/** The log a server with one offers (`syncTreeChanges`): with it, a listing soon after another is only what changed since. */
const syncTreeChanges = async ({ workspaceId, since, privacy }: { workspaceId: string; since: number; privacy: string }) => {
  walks.push(workspaceId);
  if (refused) throw new Error("busy");
  const full = privacy !== `p${ruled}`;
  const entries = !full && since < logged && (readable || workspaceId !== "w1") ? [entry()] : [];
  return { full, entries, folders: [], gone: [], goneFolders: [], since: logged, after: "", more: false, privacy: `p${ruled}`, manifestUsable: true };
};
/** The same log from the workspace's object: a whole list with the object's marker, and what changed since it (`gatewayTree.ts`). */
const marker = () => `object:${ruled}.${logged}`;
const gatewayTree = async ({ workspaceId }: { workspaceId: string }): Promise<ManifestPage> => ({
  ...((await (actions.syncManifest as (args: { workspaceId: string }) => Promise<ManifestPage>)({ workspaceId }))),
  since: 0,
  privacy: marker(),
});
const gatewayChanges = async ({ workspaceId, marker: since }: { workspaceId: string; marker: string }) => {
  asks += 1;
  const [rules, place] = since.slice("object:".length).split(".");
  const answer = await syncTreeChanges({ workspaceId, since: Number(place), privacy: `p${rules}` });
  return { ...answer, since: 0, privacy: marker() };
};
/** The three ways a listing can follow another: whole again, by the control plane's log, or by the object's marker. */
const FOLLOWING = { "no change log": {}, "the control plane's change log": { syncTreeChanges }, "the object's marker": { gatewayTree, gatewayChanges } };
const actions: Record<string, unknown> = {
  syncManifest: async ({ workspaceId }: { workspaceId: string }): Promise<ManifestPage> => {
    walks.push(workspaceId);
    if (refused) throw new Error("busy");
    const shown = readable || workspaceId !== "w1";
    return {
      entries: [...(shown ? [entry()] : []), ...(broken ? [{ ...entry(), path: BROKEN }] : [])],
      folders: [{ path: "", visibility: "private" }],
      cursor: null,
      truncated: false,
      manifestUsable: true,
      since: logged,
      privacy: `p${ruled}`,
    } as ManifestPage;
  },
  readNotes: async ({ paths }: { paths: string[] }) => (await reading, {
    results: paths.map((path) =>
      path === BROKEN
        ? { path, outcome: "error", code: "STORAGE_ERROR", message: "" }
        : { path, outcome: "read", note: { path, text: `text ${etag}`, etag, ...SHOWN } },
    ),
  }),
};

/** The gateway's road, where a list word for word the last one is only said to be the same. Asked with a mark only where there is a change log. */
const markedTree = async ({ known }: { known?: string }) =>
  known === "m1"
    ? { entries: [], folders: [], cursor: null, truncated: false, manifestUsable: true, same: true }
    : { entries: [entry()], folders: [{ path: "", visibility: "private" }], cursor: null, truncated: false, manifestUsable: true, mark: "m1" };

async function settle() {
  await act(async () => {
    for (let i = 0; i < 600; i += 1) await Promise.resolve();
  });
}
async function wait(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
  await settle();
}
const saved = async () => (await (await openMirrorStore())!.readBody("team", "w1", "current", NOTE)) !== null;
/** The text this device would show for the note, or null. */
const savedText = async () => (await mirroredNote((await openMirrorStore())!, "team", "w1", NOTE))?.value.text ?? null;

beforeEach(() => {
  readable = true;
  refused = false;
  reading = null;
  etag = "e1";
  broken = false;
  logged = 1;
  ruled = 1;
  mockReach = "online";
  asks = 0;
  for (const each of Object.values(FOLLOWING)) for (const name of Object.keys(each)) delete actions[name];
  walks = [];
  freshStore();
  jest.useFakeTimers({ doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
});
afterEach(() => {
  jest.useRealTimers();
});

/** The app open on `opened`, its first listings and downloads done and every floor run out. */
async function openApp(first: string, opened: string) {
  let feed = new Map([["w1", first], ["w2", first]]);
  const contexts = [{ workspaceId: "w1", role: "member" }, { workspaceId: "w2", role: "member" }];
  function Harness() {
    useMirrorSync({ contexts, actions: actions as never, feed });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const render = async () => {
    await act(async () => root.render(createElement(Harness)));
    await settle();
  };
  await render();
  await act(async () => requestMirrorRefresh(opened));
  await settle();
  await wait(FEED_PASS_FLOOR_MS);
  await wait(FEED_PASS_FLOOR_MS);
  expect(await saved()).toBe(true);
  walks = [];
  return {
    hears: async (next: string) => {
      feed = new Map([...feed, ["w1", next]]);
      await render();
    },
    reach: async (now: string) => {
      mockReach = now;
      await render();
    },
    signal: async () => {
      await act(async () => requestMirrorRefresh("w1", { background: true }));
      await settle();
    },
    close: async () => act(async () => root.unmount()),
  };
}

describe("with the server updated", () => {
  test("a save waits the five minutes, and so does the tree signal", async () => {
    const app = await openApp(head(1, 1), "w1");
    await app.hears(head(2, 1));
    walks = [];
    await app.hears(head(3, 1));
    await app.signal();
    await wait(FEED_PASS_FLOOR_MS - 1);
    expect(walks).toEqual([]);
    await wait(1);
    expect(walks).toEqual(["w1"]);
    await app.close();
  });

  test("the workspace on screen: the note leaves at once, even just after another listing", async () => {
    const app = await openApp(head(1, 1), "w1");
    await app.hears(head(2, 2));
    expect(await saved()).toBe(true);
    readable = false;
    await app.hears(head(3, 3));
    expect(await saved()).toBe(false);
    await app.close();
  });

  test("another workspace: the note leaves at once, or within a minute of the last such listing", async () => {
    const app = await openApp(head(1, 1), "w2");
    // Somebody else's sharing, just before: this one has its floor to wait out.
    await app.hears(head(2, 2));
    expect(new Set(walks)).toEqual(new Set(["w1"]));
    readable = false;
    await app.hears(head(3, 3));
    await wait(PROMPT_FLOOR_MS - 1);
    expect(await saved()).toBe(true);
    await wait(1);
    expect(await saved()).toBe(false);

    readable = true;
    await app.hears(head(4, 4));
    await wait(FEED_PASS_FLOOR_MS);
    await wait(MINUTE);
    expect(await saved()).toBe(true);
    readable = false;
    await app.hears(head(5, 5));
    expect(await saved()).toBe(false);
    await app.close();
  });

  test("a listing that failed is asked again a minute later, though nothing else changes", async () => {
    const app = await openApp(head(1, 1), "w1");
    readable = false;
    refused = true;
    await app.hears(head(2, 2));
    expect(await saved()).toBe(true);
    refused = false;
    await wait(PROMPT_FLOOR_MS);
    expect(await saved()).toBe(false);
    const after = walks.length;
    await wait(PROMPT_FLOOR_MS);
    expect(walks.length).toBe(after);
    await app.close();
  });

  test("asked while offline, or by a listing that failed: a pass that fails too does not cancel it", async () => {
    for (const heard of ["online", "offline"]) {
      const app = await openApp(head(1, 1), "w1");
      readable = false;
      refused = true;
      await app.reach(heard);
      await app.hears(head(2, 2));
      await app.reach("offline");
      await wait(1_000);
      await app.reach("online");
      expect(await saved()).toBe(true);
      refused = false;
      // Saves go on meanwhile, and none of them says that access changed.
      for (let at = 3; at < 9; at += 1) {
        await app.hears(head(at, 2));
        await wait(10_000);
      }
      expect(await saved()).toBe(false);
      await app.close();
      readable = true;
      freshStore();
    }
  });

  for (const opened of ["w1", "w2"]) {
    for (const [log, roads] of Object.entries(FOLLOWING)) {
      test(`a download under way when the note was lost does not save it again: open on ${opened}, with ${log}`, async () => {
        Object.assign(actions, roads);
        const app = await openApp(head(1, 1), opened);
        let finish = () => {};
        reading = new Promise((resolve) => (finish = resolve));
        etag = "e2";
        logged = 2;
        await app.hears(head(2, 1));
        readable = false;
        ruled = 2;
        // A listing no older than the download's own, so what follows is the read and not the clock.
        await wait(1);
        await app.hears(head(3, 2));
        await wait(MINUTE / 2);
        expect(await saved()).toBe(false);
        finish();
        await settle();
        expect(await saved()).toBe(false);
        // Nor does the copy call itself short of a note that is no longer this person's.
        const index = await readIndex((await openMirrorStore())!, "team", "w1");
        expect([index?.complete, index?.remaining]).toEqual([true, 0]);
        await wait(30 * MINUTE);
        expect(await saved()).toBe(false);
        expect(asks > 0).toBe("gatewayChanges" in roads);
        await app.close();
      });
    }
  }

  // A listing downloads nothing, so what it names must still be the next pass's to fetch, though the log has moved on.
  for (const opened of ["w1", "w2"]) for (const [log, roads] of Object.entries(FOLLOWING).slice(1)) {
    const floorRunning = async () => {
      Object.assign(actions, roads);
      const app = await openApp(head(1, 1), opened);
      logged = 2;
      etag = "e2";
      await app.hears(head(2, 1));
      expect(await savedText()).toBe("text e2");
      return app;
    };
    const edited = () => {
      logged += 1;
      etag = "e3";
    };

    test(`a note lost and shared again is saved again by the next pass: open on ${opened}, with ${log}`, async () => {
      const app = await floorRunning();
      readable = false;
      ruled = 2;
      await app.hears(head(3, 2));
      await wait(PROMPT_FLOOR_MS);
      expect(await saved()).toBe(false);
      readable = true;
      ruled = 3;
      await app.hears(head(4, 3));
      await wait(FEED_PASS_FLOOR_MS);
      expect(await savedText()).toBe("text e2");
      await app.close();
    });

    test(`an edit is not lost to a listing for access that came first: open on ${opened}, with ${log}`, async () => {
      const app = await floorRunning();
      edited();
      await app.hears(head(3, 1));
      ruled = 2;
      await app.hears(head(4, 2));
      await wait(FEED_PASS_FLOOR_MS);
      expect(await savedText()).toBe("text e3");
      await app.close();
    });

    test(`an edit is not lost to the listing this person's own change asks for: open on ${opened}, with ${log}`, async () => {
      const app = await floorRunning();
      edited();
      await app.hears(head(3, 1));
      await act(async () => requestMirrorRefresh("w1", { own: true }));
      await settle();
      await wait(FEED_PASS_FLOOR_MS);
      expect(await savedText()).toBe("text e3");
      await app.close();
    });

    test(`an edit is not lost to another folder's listing: open on ${opened}, with ${log}`, async () => {
      const app = await floorRunning();
      edited();
      await app.hears(head(3, 1));
      await act(async () => requestMirrorFolder("w1", "areas/other"));
      await settle();
      expect(await savedText()).toBe("text e2");
      await wait(FEED_PASS_FLOOR_MS);
      expect(await savedText()).toBe("text e3");
      await app.close();
    });
  }

  for (const [log, roads] of Object.entries(FOLLOWING)) {
    test(`a project folder's own download does not save it again either: with ${log}`, async () => {
      Object.assign(actions, roads);
      const app = await openApp(head(1, 1), "w1");
      let finish = () => {};
      reading = new Promise((resolve) => (finish = resolve));
      etag = "e2";
      logged = 2;
      await act(async () => requestMirrorFolder("w1", "projects"));
      await settle();
      readable = false;
      ruled = 2;
      await wait(1);
      await app.hears(head(2, 2));
      expect(await saved()).toBe(false);
      finish();
      await settle();
      expect(await saved()).toBe(false);
      await app.close();
    });
  }

  test("a note opened here before any listing named it leaves too, though the list reads as it did before", async () => {
    // The gateway's road: a list word for word the last one is put down unread (`mirrorListing.ts` `markToAsk`).
    const NEW = "projects/new.md";
    actions.syncTreeChanges = syncTreeChanges;
    actions.gatewayTree = markedTree;
    const app = await openApp(head(1, 1), "w1");
    const store = (await openMirrorStore())!;
    expect((await readIndex(store, "team", "w1"))?.said?.mark).toBe("m1");
    const note = { path: NEW, text: "new", etag: "n1", ...SHOWN } as never;
    await putMirroredNotes(store, currentEpoch(), "team", "w1", [note], () => new Set<string>(), Date.now());
    expect(await store.readBody("team", "w1", "current", NEW)).not.toBeNull();
    await app.hears(head(2, 2));
    expect(await store.readBody("team", "w1", "current", NEW)).toBeNull();
    await app.close();
  });

  test("a note saved while the list was on its way leaves within a minute", async () => {
    const NEW = "projects/new.md";
    let answer = () => {};
    let held: Promise<void> | null = null;
    actions.syncTreeChanges = syncTreeChanges;
    actions.gatewayTree = async (asked: { known?: string }) => (await held, markedTree(asked));
    const app = await openApp(head(1, 1), "w1");
    const store = (await openMirrorStore())!;
    held = new Promise((resolve) => (answer = resolve));
    await app.hears(head(2, 2));
    const note = { path: NEW, text: "new", etag: "n1", ...SHOWN } as never;
    await putMirroredNotes(store, currentEpoch(), "team", "w1", [note], () => new Set<string>(), Date.now());
    expect(await store.readBody("team", "w1", "current", NEW)).not.toBeNull();
    held = null;
    answer();
    await settle();
    await wait(PROMPT_FLOOR_MS);
    expect(await store.readBody("team", "w1", "current", NEW)).toBeNull();
    await app.close();
  });

  test("an old copy taken in from the read cache leaves too, though the list reads as it did before", async () => {
    const OLD = "projects/old.md";
    actions.syncTreeChanges = syncTreeChanges;
    actions.gatewayTree = markedTree;
    const app = await openApp(head(1, 1), "w1");
    const store = (await openMirrorStore())!;
    const note = { path: OLD, text: "old", etag: "o1", ...SHOWN };
    await adoptCachedNotes(store, currentEpoch(), "team", "w1", [{ value: note, cachedAt: Date.now() }] as never);
    expect(await store.readBody("team", "w1", "current", OLD)).not.toBeNull();
    await app.hears(head(2, 2));
    expect(await store.readBody("team", "w1", "current", OLD)).toBeNull();
    await app.close();
  });

  // What changed since the object's marker names nothing here, as when a note came and went between two asks.
  test("with the object's marker, a note opened here before any listing named it leaves too", async () => {
    const NEW = "projects/new.md";
    Object.assign(actions, FOLLOWING["the object's marker"]);
    const app = await openApp(head(1, 1), "w1");
    const store = (await openMirrorStore())!;
    expect((await readIndex(store, "team", "w1"))?.changes?.privacy).toBe(marker());
    const note = { path: NEW, text: "new", etag: "n1", ...SHOWN } as never;
    await putMirroredNotes(store, currentEpoch(), "team", "w1", [note], () => new Set<string>(), Date.now());
    expect(await store.readBody("team", "w1", "current", NEW)).not.toBeNull();
    await app.hears(head(2, 2));
    expect(await store.readBody("team", "w1", "current", NEW)).toBeNull();
    // And the next ask is for what changed again.
    expect((await readIndex(store, "team", "w1"))?.changes?.privacy).toBe(marker());
    await app.close();
  });

  test("with the object's marker, an old copy taken in from the read cache leaves too", async () => {
    const OLD = "projects/old.md";
    Object.assign(actions, FOLLOWING["the object's marker"]);
    const app = await openApp(head(1, 1), "w1");
    const store = (await openMirrorStore())!;
    const note = { path: OLD, text: "old", etag: "o1", ...SHOWN };
    await adoptCachedNotes(store, currentEpoch(), "team", "w1", [{ value: note, cachedAt: Date.now() }] as never);
    await app.hears(head(2, 2));
    expect(await store.readBody("team", "w1", "current", OLD)).toBeNull();
    await app.close();
  });

  for (const others of [false, true]) {
    test(`with the object's marker, a note saved while ${others ? "other changes were on their way" : "an answer of nothing was"} leaves within a minute`, async () => {
      const NEW = "projects/new.md";
      let answer = () => {};
      let held: Promise<void> | null = null;
      Object.assign(actions, FOLLOWING["the object's marker"]);
      actions.gatewayChanges = async (asked: { workspaceId: string; marker: string }) => (await held, gatewayChanges(asked));
      const app = await openApp(head(1, 1), "w1");
      const store = (await openMirrorStore())!;
      held = new Promise((resolve) => (answer = resolve));
      if (others) {
        etag = "e2";
        logged = 2;
      }
      await app.hears(head(2, 2));
      const note = { path: NEW, text: "new", etag: "n1", ...SHOWN } as never;
      await putMirroredNotes(store, currentEpoch(), "team", "w1", [note], () => new Set<string>(), Date.now());
      expect(await store.readBody("team", "w1", "current", NEW)).not.toBeNull();
      held = null;
      answer();
      await settle();
      await wait(PROMPT_FLOOR_MS);
      expect(await store.readBody("team", "w1", "current", NEW)).toBeNull();
      await app.close();
    });
  }

  test("with the object's marker, a note saved while a whole list's notes were downloading leaves at the next pass, though one of them could not be read", async () => {
    const NEW = "projects/new.md";
    Object.assign(actions, FOLLOWING["the object's marker"]);
    const app = await openApp(head(1, 1), "w1");
    const store = (await openMirrorStore())!;
    let finish = () => {};
    reading = new Promise((resolve) => (finish = resolve));
    // The rules moved, so the answer is a whole list, and it names a note no read will give.
    ruled = 2;
    etag = "e2";
    broken = true;
    await app.hears(head(2, 1));
    const note = { path: NEW, text: "new", etag: "n1", ...SHOWN } as never;
    await putMirroredNotes(store, currentEpoch(), "team", "w1", [note], () => new Set<string>(), Date.now());
    finish();
    await settle();
    expect(await savedText()).toBe("text e2");
    // An unfinished run drops nothing its list did not name, so the note is still here, and no marker stands over it.
    const index = await readIndex(store, "team", "w1");
    expect([index?.complete, index?.changes]).toEqual([false, undefined]);
    expect(await store.readBody("team", "w1", "current", NEW)).not.toBeNull();
    await app.hears(head(3, 2));
    await wait(PROMPT_FLOOR_MS);
    expect(await store.readBody("team", "w1", "current", NEW)).toBeNull();
    // The next pass that downloads, with nothing unnamed left, has its marker back.
    await wait(FEED_PASS_FLOOR_MS);
    expect((await readIndex(store, "team", "w1"))?.changes?.privacy).toBe(marker());
    await app.close();
  });
});

/** Two asks from one place, the first asked answered last and saved first, on the object's road and on the change log's. */
for (const [road, place] of [
  ["the object's marker", (n: number) => ({ since: 0, privacy: `object:${n}` })],
  ["the control plane's change log", (n: number) => ({ since: n, privacy: "p1" })],
] as const) {
  const NEW = "projects/new.md";
  type Said = { entries?: unknown[]; gone?: string[]; at: number };
  const twoAsks = async (first: Said, second: Said) => {
    const store = (await openMirrorStore())!;
    const page = { folders: [], cursor: null, truncated: false, manifestUsable: true };
    const answers: ((said: Said) => void)[] = [];
    let clock = 1;
    let whole = 0;
    const deps = {
      store,
      epoch: currentEpoch(),
      mine: () => true,
      now: () => (clock += 1),
      needed: async () => () => new Set<string>(),
      readNotes: async (_: string, paths: string[]) => paths.map((path) => ({ path, outcome: "read", note: { path, text: "t", etag: "e1", ...SHOWN } })),
      manifest: async () => ((whole += 1), { ...page, entries: [entry()], ...place(9) }),
      changes: () =>
        new Promise((resolve) =>
          answers.push(({ at, entries = [], gone = [] }) =>
            resolve({ full: false, entries, gone, folders: [], goneFolders: [], after: "", more: false, manifestUsable: true, ...place(at) }),
          ),
        ),
    } as never;
    const target = { workspaceId: "w1", tier: "team" } as const;
    await syncContext(deps, target);
    const a = syncContext(deps, target);
    await settle();
    const b = refreshMetadata(deps, target);
    await settle();
    expect([whole, answers.length]).toEqual([1, 2]);
    answers[0]!(first);
    await a;
    answers[1]!(second);
    await b;
    const index = async () => (await readIndex(store, "team", "w1"))!;
    return { index, next: () => refreshMetadata(deps, target), walked: () => whole };
  };

  test(`two asks answered out of order do not leave a deleted note listed: with ${road}`, async () => {
    const { index, next, walked } = await twoAsks({ gone: [NEW], at: 11 }, { entries: [{ ...entry(), path: NEW }], at: 10 });
    // Back, since the answer that named it was asked for last; and the place past its deletion does not stand over it.
    expect((await index()).entries.has(NEW)).toBe(true);
    expect((await index()).changes).toBeUndefined();
    await next();
    expect(walked()).toBe(2);
    expect((await index()).entries.has(NEW)).toBe(false);
    expect((await index()).changes).toMatchObject(place(9));
  });

  test(`two asks that came to the same place cost no whole list: with ${road}`, async () => {
    const { index, walked } = await twoAsks({ gone: ["projects/old.md"], at: 10 }, { gone: ["projects/old.md"], at: 10 });
    expect((await index()).changes).toMatchObject(place(10));
    expect(walked()).toBe(1);
  });
}

test("a listing that a newer one overtook has only landed if the newer one was whole", async () => {
  for (const [whole, answer] of [[true, "listed"], [false, "failed"]] as const) {
    freshStore();
    const store = (await openMirrorStore())!;
    const page = { entries: [], folders: [], cursor: null, truncated: false, manifestUsable: true };
    const deps = { store, epoch: currentEpoch(), mine: () => true, now: () => 1, needed: async () => () => new Set<string>(), readNotes: async () => [] };
    const manifest = async () => {
      await updateIndex(store, currentEpoch(), "team", "w1", (index) => Object.assign(index, { listedAt: 2, listedComplete: whole }) === index);
      return page;
    };
    expect(await refreshMetadata({ ...deps, manifest }, { workspaceId: "w1", tier: "team" })).toBe(answer);
  }
});

describe("before the server is updated", () => {
  test("a share taken back leaves the workspace on screen at once, by the tree signal, as today", async () => {
    const app = await openApp(oldHead(1), "w1");
    await app.hears(oldHead(2));
    readable = false;
    await app.signal();
    expect(await saved()).toBe(false);
    await app.close();
  });

  test("any moved head is listed within a minute, as today: a share, or a group once the socket reopens", async () => {
    expect(PROMPT_FLOOR_MS).toBe(MINUTE);
    const app = await openApp(oldHead(1), "w2");
    await app.hears(oldHead(2));
    readable = false;
    await app.hears(oldHead(3));
    await wait(MINUTE - 1);
    expect(await saved()).toBe(true);
    await wait(1);
    expect(await saved()).toBe(false);
    await app.close();
  });

  test("the server updating under an open app costs one listing, and the wait is the new one from then on", async () => {
    const app = await openApp(oldHead(1), "w1");
    await app.hears(head(1, 1));
    walks = [];
    await app.hears(head(2, 1));
    await wait(PROMPT_FLOOR_MS);
    expect(walks).toEqual([]);
    await app.close();
  });
});
