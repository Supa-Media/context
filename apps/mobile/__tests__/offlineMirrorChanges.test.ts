import { beforeEach, describe, expect, test } from "@jest/globals";
import { currentEpoch } from "../features/offline/epoch";
import { mirroredNote, readIndex } from "../features/offline/mirror";
import { FULL_WALK_MS, NODES_FULL_WALK_MS } from "../features/offline/mirrorListing";
import { memoryMirrorStore, type MirrorStore } from "../features/offline/mirrorStoreCore";
import {
  refreshMetadata,
  syncAll,
  syncContext,
  type BatchRead,
  type ChangesPage,
  type ManifestEntry,
  type MirrorSyncDeps,
} from "../features/offline/mirrorSync";

/**
 * An app's copy catches up from the tree table's change log instead of
 * walking the whole tree, while its last whole walk is fresh. Each rule here
 * fails its test when removed (sabotage-checked while writing):
 *
 *  - a walk's first page records where a catch-up starts, and a truncated
 *    walk records nothing;
 *  - a catch-up applies changed notes and drops gone ones, and never prunes
 *    what it did not hear about;
 *  - the server saying `full`, a privacy change, a stale walk or a failed
 *    page each fall back to a walk or change nothing.
 */

const W = "w1";

interface Remote {
  path: string;
  text: string;
  etag: string;
}

let bucket: Remote[];
let store: MirrorStore;
let clock: number;
let calls: string[];
let changePages: ChangesPage[] | Error;

function entryOf(note: Remote): ManifestEntry {
  return {
    path: note.path,
    etag: note.etag,
    size: note.text.length,
    visibility: "private",
    inherited: "private",
    exception: false,
    readOnly: false,
  };
}

function page(overrides: Partial<ChangesPage> = {}): ChangesPage {
  return {
    full: false,
    entries: [],
    folders: [],
    gone: [],
    goneFolders: [],
    since: 200,
    after: "",
    more: false,
    privacy: "e1",
    manifestUsable: true,
    ...overrides,
  };
}

function deps(overrides: Partial<MirrorSyncDeps> = {}): MirrorSyncDeps {
  const epoch = currentEpoch();
  return {
    store,
    epoch,
    mine: () => epoch === currentEpoch(),
    now: () => clock,
    needed: async () => () => new Set(),
    manifest: async (_workspaceId, cursor) => {
      calls.push("manifest");
      return {
        entries: bucket.map(entryOf),
        cursor: null,
        truncated: false,
        manifestUsable: true,
        ...(cursor === undefined ? { since: 100, privacy: "e1" } : {}),
      };
    },
    changes: async (_workspaceId, cursor) => {
      calls.push(`changes:${cursor.since}:${cursor.after}:${cursor.privacy}`);
      if (changePages instanceof Error) throw changePages;
      const next = changePages.shift();
      if (next === undefined) throw new Error("no page scripted");
      return next;
    },
    readNotes: async (_workspaceId, paths) => {
      calls.push(`read:${paths.join(",")}`);
      return paths.map((path): BatchRead => {
        const found = bucket.find((note) => note.path === path);
        return found === undefined
          ? { path, outcome: "error", code: "FILE_NOT_FOUND", message: "not found" }
          : {
              path,
              outcome: "read",
              note: { ...entryOf(found), etag: found.etag, text: found.text, encrypted: false },
            };
      });
    },
    ...overrides,
  };
}

const target = { workspaceId: W, tier: "private" as const };

beforeEach(() => {
  store = memoryMirrorStore();
  clock = 1_000;
  calls = [];
  changePages = [];
  bucket = [
    { path: "index.md", text: "# Home\n", etag: "h1" },
    { path: "1-projects/plan.md", text: "plan v1\n", etag: "p1" },
    { path: "1-projects/old.md", text: "old\n", etag: "o1" },
  ];
});

describe("a walk records where a catch-up starts", () => {
  test("from the walk's first page", async () => {
    await syncContext(deps(), target);
    const index = await readIndex(store, "private", W);
    expect(index?.changes).toEqual({ since: 100, after: "", privacy: "e1", walkedAt: 1_000 });
  });

  test("not from a truncated walk", async () => {
    await syncContext(
      deps({
        manifest: async () => ({
          entries: bucket.map(entryOf),
          cursor: null,
          truncated: true,
          manifestUsable: true,
          since: 100,
          privacy: "e1",
        }),
      }),
      target,
    );
    expect((await readIndex(store, "private", W))?.changes).toBeUndefined();
  });
});

describe("a catch-up", () => {
  test("applies what changed and drops what went, without walking", async () => {
    await syncContext(deps(), target);
    calls = [];
    clock = 2_000;
    bucket[1] = { path: "1-projects/plan.md", text: "plan v2\n", etag: "p2" };
    bucket = bucket.filter((note) => note.path !== "1-projects/old.md");
    changePages = [page({ entries: [entryOf(bucket[1]!)], gone: ["1-projects/old.md"], since: 300, after: "x" })];
    const run = await syncContext(deps(), target);
    expect(run?.complete).toBe(true);
    expect(calls).toEqual(["changes:100::e1", "read:1-projects/plan.md"]);
    expect((await mirroredNote(store, "private", W, "1-projects/plan.md"))?.value.text).toBe("plan v2\n");
    expect(await mirroredNote(store, "private", W, "1-projects/old.md")).toBeNull();
    // Unmentioned notes stay: a catch-up is not the whole list.
    expect((await mirroredNote(store, "private", W, "index.md"))?.value.text).toBe("# Home\n");
    const index = await readIndex(store, "private", W);
    expect(index?.changes).toEqual({ since: 300, after: "x", privacy: "e1", walkedAt: 1_000 });
    expect(index?.listedComplete).toBe(true);
  });

  test("follows pages until the log says it is done", async () => {
    await syncContext(deps(), target);
    calls = [];
    changePages = [page({ more: true, since: 150, after: "a" }), page({ since: 160, after: "b" })];
    await syncContext(deps(), target);
    expect(calls.filter((call) => call.startsWith("changes"))).toEqual(["changes:100::e1", "changes:150:a:e1"]);
    expect((await readIndex(store, "private", W))?.changes?.since).toBe(160);
  });

  test("walks when the server says the log cannot answer", async () => {
    await syncContext(deps(), target);
    calls = [];
    changePages = [page({ full: true })];
    await syncContext(deps(), target);
    expect(calls).toContain("manifest");
  });

  test("walks when privacy.md changed", async () => {
    await syncContext(deps(), target);
    calls = [];
    changePages = [page({ privacy: null })];
    await syncContext(deps(), target);
    expect(calls).toContain("manifest");
  });

  test("walks once the last whole walk is an hour old", async () => {
    await syncContext(deps(), target);
    calls = [];
    clock = 1_000 + FULL_WALK_MS;
    await syncContext(deps(), target);
    expect(calls[0]).toBe("manifest");
    expect((await readIndex(store, "private", W))?.changes?.walkedAt).toBe(clock);
  });

  test("a copy fed from the Convex tree's log catches up past the hour, and walks after a day", async () => {
    const walkFromNodes = deps({
      manifest: async (_workspaceId, cursor) => {
        calls.push("manifest");
        return {
          entries: bucket.map(entryOf),
          cursor: null,
          truncated: false,
          manifestUsable: true,
          ...(cursor === undefined ? { since: 100, privacy: "nodes:e1" } : {}),
        };
      },
    });
    await syncContext(walkFromNodes, target);
    calls = [];
    clock = 1_000 + FULL_WALK_MS;
    changePages = [page({ privacy: "nodes:e1" })];
    await syncContext(walkFromNodes, target);
    expect(calls[0]).toBe("changes:100::nodes:e1");
    calls = [];
    clock = 1_000 + NODES_FULL_WALK_MS;
    await syncContext(walkFromNodes, target);
    expect(calls[0]).toBe("manifest");
  });

  test("a log that cannot be reached changes nothing", async () => {
    await syncContext(deps(), target);
    calls = [];
    changePages = new Error("offline");
    const run = await syncContext(deps(), target);
    expect(run?.complete).toBe(false);
    expect((await mirroredNote(store, "private", W, "1-projects/old.md"))?.value.text).toBe("old\n");
    expect((await readIndex(store, "private", W))?.changes?.since).toBe(100);
  });
});

/**
 * The workspace object's own marker (SUPA-203), and when any place to ask from moves on. Sabotage, confirmed: keeping
 * the marker of a doubted walk, writing it before the bodies arrive, or walking after a failed ask each fail here.
 */
describe("a marker from the workspace's object", () => {
  const MARKER = "object:0f8fad5b-d9cb-469f-a165-70867728950e";
  const NEXT = "object:7c9e6679-7425-40de-944b-e07fc1f90ae7";
  const walking = (extra: Partial<MirrorSyncDeps> = {}) =>
    deps({
      manifest: async () => {
        calls.push("manifest");
        return { entries: bucket.map(entryOf), folders: [], cursor: null, truncated: false, manifestUsable: true, since: 0, privacy: MARKER };
      },
      ...extra,
    });
  const marker = async () => (await readIndex(store, "private", W))?.changes?.privacy;
  const edited = () => {
    bucket[1] = { path: "1-projects/plan.md", text: "plan v2\n", etag: "p2" };
    return page({ since: 0, privacy: NEXT, entries: [entryOf(bucket[1]!)] });
  };

  test("is asked with, moved on, and set aside for a whole list every hour", async () => {
    await syncContext(walking(), target);
    calls = [];
    changePages = [edited()];
    await syncContext(walking(), target);
    expect(calls).toEqual([`changes:0::${MARKER}`, "read:1-projects/plan.md"]);
    expect(await marker()).toBe(NEXT);
    calls = [];
    clock = 1_000 + FULL_WALK_MS;
    await syncContext(walking(), target);
    expect(calls).toEqual(["manifest"]);
  });

  test("is dropped when a later page of its walk is doubted", async () => {
    await syncContext(
      walking({
        manifest: async (_workspaceId, cursor) =>
          cursor === undefined
            ? { entries: bucket.slice(0, 1).map(entryOf), cursor: "c1", truncated: false, manifestUsable: true, since: 0, privacy: MARKER }
            : { entries: bucket.slice(1).map(entryOf), cursor: null, truncated: false, manifestUsable: true, unsure: true },
      }),
      target,
    );
    expect((await readIndex(store, "private", W))?.listedComplete).toBe(true);
    expect(await marker()).toBeUndefined();
  });

  test("outlives an ask that failed, with the copy as it was, and says to ask again", async () => {
    await syncContext(walking(), target);
    const before = await readIndex(store, "private", W);
    calls = [];
    changePages = new Error("busy");
    const again: string[] = [];
    await syncContext(walking({ onUnanswered: (workspaceId) => again.push(workspaceId) }), target);
    await refreshMetadata(walking({ onUnanswered: (workspaceId) => again.push(workspaceId) }), target);
    expect(calls).toEqual([`changes:0::${MARKER}`, `changes:0::${MARKER}`]);
    expect(again).toEqual([W, W]);
    expect(await readIndex(store, "private", W)).toEqual(before);
  });

  test("a whole list whose first page never came says to ask again", async () => {
    const again: string[] = [];
    await syncContext(walking({ manifest: async () => { throw new Error("busy"); }, onUnanswered: (workspaceId) => again.push(workspaceId) }), target);
    expect(again).toEqual([W]);
  });

  test("moves on only once the notes it named are here", async () => {
    await syncContext(walking(), target);
    // The console's own refresh reads no bodies.
    changePages = [edited()];
    await refreshMetadata(walking(), target);
    expect(await marker()).toBe(MARKER);
    // The connection goes while the body is being read.
    changePages = [edited()];
    const again: string[] = [];
    await syncContext(
      walking({ onUnanswered: (workspaceId) => again.push(workspaceId), readNotes: async () => { throw new Error("offline"); } }),
      target,
    );
    expect(await marker()).toBe(MARKER);
    expect(again).toEqual([W]);
    calls = [];
    changePages = [edited()];
    // Asked again from the same marker, however long since the walk: never a whole list for a dropped download.
    clock = 1_000 + FULL_WALK_MS - 1;
    expect((await syncContext(walking(), target))?.complete).toBe(true);
    expect(calls).toEqual([`changes:0::${MARKER}`, "read:1-projects/plan.md"]);
    expect(await marker()).toBe(NEXT);
    expect((await mirroredNote(store, "private", W, "1-projects/plan.md"))?.value.text).toBe("plan v2\n");
  });

  test("a copy marked short by a dropped download says it is whole once the note it owed is deleted", async () => {
    await syncContext(walking(), target);
    changePages = [edited()];
    await syncContext(walking({ readNotes: async () => { throw new Error("offline"); } }), target);
    expect((await readIndex(store, "private", W))?.incomplete).toBe("interrupted");
    bucket = bucket.filter((note) => note.path !== "1-projects/plan.md");
    changePages = [page({ since: 0, privacy: NEXT, gone: ["1-projects/plan.md"] })];
    await refreshMetadata(walking(), target);
    expect(await marker()).toBe(NEXT);
    changePages = [page({ since: 0, privacy: NEXT }), page({ since: 0, privacy: NEXT })];
    expect((await syncAll(walking(), [target]))[0]?.complete).toBe(true);
    expect((await readIndex(store, "private", W))?.incomplete).toBeUndefined();
    // Whole again, so a quiet ask is skipped as before.
    expect(await syncAll(walking(), [target])).toEqual([]);
  });

  test("a note the server would not read stays owed through a dropped download", async () => {
    const refusing = { readNotes: async (_w: string, paths: string[]) => paths.map((path): BatchRead => ({ path, outcome: "error", code: "STORE", message: "no" })) };
    await syncContext(walking(refusing), target);
    changePages = [edited()];
    await syncContext(walking({ readNotes: async () => { throw new Error("offline"); } }), target);
    expect((await readIndex(store, "private", W))?.incomplete).toBe("read-failed");
  });

  test("is not kept by a walk that has bodies still to fetch, so the next run fetches them", async () => {
    await refreshMetadata(walking(), target);
    expect(await marker()).toBeUndefined();
    await syncContext(walking(), target);
    expect(await marker()).toBe(MARKER);
  });

  /** An answer from the object: the marker it was asked with, and what it says. */
  const folderNames = async () => [...((await readIndex(store, "private", W))?.folders.keys() ?? [])].sort();

  test("a folder that came and went between two answers is not left behind", async () => {
    await syncContext(walking(), target);
    const arrived: Remote = { path: "q/new.md", text: "new\n", etag: "n1" };
    bucket.push(arrived);
    // The console's refresh hears of the note and its folder, and reads no bodies.
    changePages = [page({ since: 0, privacy: NEXT, entries: [entryOf(arrived)], folders: [{ path: "q", visibility: "private" }] })];
    await refreshMetadata(walking(), target);
    expect(await marker()).toBe(MARKER);
    // The note left before it was downloaded: since the same marker the folder never changed, so the answer leaves it out.
    bucket.pop();
    changePages = [page({ since: 0, privacy: NEXT, gone: ["q/new.md"] })];
    await syncContext(walking(), target);
    expect(await marker()).toBe(NEXT);
    expect(await folderNames()).toEqual([]);
  });

  test("an empty folder that arrives with a changed note is shown once the note is here", async () => {
    await syncContext(walking(), target);
    changePages = [{ ...edited(), folders: [{ path: "empty", visibility: "private" }] }];
    await syncContext(walking(), target);
    expect(await folderNames()).toEqual(["empty"]);
    changePages = [page({ since: 0, privacy: MARKER, goneFolders: ["empty"] })];
    await syncContext(walking(), target);
    expect(await folderNames()).toEqual([]);
  });

  test("switching online only takes one whole list, both ways, though nothing changed on the server", async () => {
    let onlineOnly = false;
    const choosing = (extra: Partial<MirrorSyncDeps> = {}) => walking({ onlineOnly: () => onlineOnly, keepsBody: () => !onlineOnly, ...extra });
    const bodies = async () => [...((await readIndex(store, "private", W))?.entries.values() ?? [])].filter((entry) => entry.body).length;
    await syncAll(choosing(), [target]);
    expect(await bodies()).toBe(3);
    for (const [choice, held] of [[true, 0], [false, 3]] as const) {
      onlineOnly = choice;
      calls = [];
      // A refresh that reads no bodies may land first: it must not settle the choice.
      await refreshMetadata(choosing(), target);
      await syncAll(choosing(), [target]);
      expect(await bodies()).toBe(held);
      calls = [];
      // One whole list is enough: a catch-up from it is still under the same choice, and so is the one after that.
      changePages = [page({ since: 0, privacy: NEXT, gone: ["never.md"] }), page({ since: 0, privacy: NEXT })];
      await syncAll(choosing(), [target]);
      await syncAll(choosing(), [target]);
      expect(calls).toEqual([`changes:0::${MARKER}`, `changes:0::${NEXT}`]);
    }
  });

  test("a switch flipped while a run is reading notes is not lost when that run ends", async () => {
    let onlineOnly = false;
    const choosing = (extra: Partial<MirrorSyncDeps> = {}) => walking({ onlineOnly: () => onlineOnly, keepsBody: () => !onlineOnly, ...extra });
    await syncAll(choosing(), [target]);
    changePages = [edited()];
    const read = choosing().readNotes;
    await syncAll(choosing({ readNotes: async (w, paths) => { onlineOnly = true; return await read(w, paths); } }), [target]);
    calls = [];
    await syncAll(choosing(), [target]);
    expect(calls).toContain("manifest");
    expect([...(await readIndex(store, "private", W))!.entries.values()].some((entry) => entry.body)).toBe(false);
  });

  describe("online only switched on and back off within one run loses no note", () => {
    let onlineOnly = false;
    beforeEach(() => { onlineOnly = false; });
    const choosing = (extra: Partial<MirrorSyncDeps> = {}) => walking({ onlineOnly: () => onlineOnly, keepsBody: () => !onlineOnly, ...extra });
    const held = async () => [...((await readIndex(store, "private", W))?.entries.values() ?? [])].filter((entry) => entry.body).length;
    const recovers = async () => {
      onlineOnly = false;
      changePages = [page({ since: 0, privacy: NEXT }), page({ since: 0, privacy: NEXT })];
      await syncAll(choosing(), [target]);
      expect(await held()).toBe(bucket.length);
    };
    /** On while the run reads, so the run drops what it holds, and off again before the next one. */
    const reading = (): MirrorSyncDeps => choosing({ readNotes: async (w, paths) => { onlineOnly = true; return await walking().readNotes(w, paths); } });

    test("from a catch-up", async () => {
      await syncAll(choosing(), [target]);
      changePages = [edited()];
      await syncAll(reading(), [target]);
      expect(await held()).toBe(0);
      expect(await marker()).toBeUndefined();
      await recovers();
    });

    test("from a whole list", async () => {
      await syncAll(reading(), [target]);
      expect(await held()).toBe(0);
      expect(await marker()).toBeUndefined();
      await recovers();
    });

    test("on only while the run chose what to download, or a refresh read the list", async () => {
      await syncAll(choosing(), [target]);
      const late: Remote = { path: "late.md", text: "late\n", etag: "l1" };
      bucket.push(late);
      const named = () => [page({ since: 0, privacy: NEXT, entries: [entryOf(late)] })];
      const asking = (): MirrorSyncDeps => choosing({ changes: async (w, cursor) => { const answer = await walking().changes!(w, cursor); onlineOnly = true; return answer; }, needed: async () => { onlineOnly = false; return () => new Set(); } });
      changePages = named();
      await syncAll(asking(), [target]);
      await recovers();
      bucket.push({ path: "later.md", text: "later\n", etag: "l2" });
      changePages = [page({ since: 0, privacy: NEXT, entries: [entryOf(bucket.at(-1)!)] })];
      await refreshMetadata(asking(), target);
      await recovers();
    });
  });

  /**
   * The gateway marks a list so that one word for word the last is put down unread (`known`). Asked that way while a
   * marker stands, the answer would bring no new marker, and every pass from then on would ask for the whole list.
   */
  test("a whole list taken in place of an answer brings a new marker, though the list reads as the last one did", async () => {
    const asked: (string | undefined)[] = [];
    let serving = true;
    const marking = (): MirrorSyncDeps => walking({
      manifest: async (w, cursor, known) => {
        asked.push(known);
        if (known === "m1") return { entries: [], folders: [], cursor: null, truncated: false, manifestUsable: true, same: true };
        const { since: _since, privacy: _privacy, ...rest } = await walking().manifest(w, cursor);
        return { ...rest, ...(serving ? { since: 0, privacy: MARKER } : {}), mark: "m1" };
      },
    });
    await syncAll(marking(), [target]);
    expect((await readIndex(store, "private", W))?.said?.mark).toBe("m1");
    changePages = [page({ full: true }), page({ since: 0, privacy: MARKER })];
    await syncAll(marking(), [target]);
    expect(await marker()).toBe(MARKER);
    await syncAll(marking(), [target]);
    expect(asked).toEqual(["", ""]);
    // The feature turned off: no more markers, so the marked list saves the reading again.
    serving = false;
    changePages = [page({ full: true })];
    await syncAll(marking(), [target]);
    expect(await marker()).toBeUndefined();
    await syncAll(marking(), [target]);
    expect(asked).toEqual(["", "", "", "m1"]);
  });

  test("a run overtaken by a newer listing leaves the marker to it", async () => {
    await syncContext(walking(), target);
    const read = walking().readNotes;
    changePages = [edited()];
    await syncContext(
      walking({
        readNotes: async (w, paths) => {
          clock += 1;
          const late: Remote = { path: "late.md", text: "late\n", etag: "l1" };
          bucket.push(late);
          changePages = [page({ since: 0, privacy: "object:11111111-2222-3333-4444-555555555555", entries: [entryOf(bucket[1]!), entryOf(late)] })];
          await refreshMetadata(walking(), target);
          return await read(w, paths);
        },
      }),
      target,
    );
    expect(await marker()).toBe(MARKER);
  });
});
