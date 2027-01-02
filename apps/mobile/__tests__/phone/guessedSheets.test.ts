/**
 * Every project and area is asked for a sheet by the name it would have, and most have none. In one minute of use a
 * phone asked its server 311 times for sheets that were not there (2027-01-02). The list on the phone says so already.
 */
import { beforeEach, expect, test } from "@jest/globals";
import { openSqlNotes } from "@context/offline-store";
import { folderListSource, type FolderListIO } from "../../features/offline/folderListSource";
import { announceBucketWrite } from "../../features/console/files/bucketWrites";
import { currentEpoch } from "../../features/offline/epoch";
import { serialiseIndex, type MirrorEntry } from "../../features/offline/mirrorIndex";
import { guardMirror, type MirrorStore } from "../../features/offline/mirrorStoreCore";
import { testDb } from "./sqliteDb";

const WS = "w1";
let store: MirrorStore;
let asked: string[];
const entry = (path: string): MirrorEntry => ({
  path, etag: "e1", visibility: "private", inherited: "private", exception: false, readOnly: false, body: false, syncedAt: 1, updatedAt: 1,
});
const index = (paths: string[], listedComplete = true) =>
  store.writeIndex(currentEpoch(), "private", WS, serialiseIndex({ v: 1, entries: new Map(paths.map((path) => [path, entry(path)])), folders: new Map(), listedComplete }));
const io: FolderListIO = {
  folderNotes: async () => Promise.reject(new Error("not asked here")),
  readNotes: async () => Promise.reject(new Error("not asked here")),
  readNote: async (path) => {
    asked.push(path);
    return { path, text: "words", etag: "e1", visibility: "private", inherited: "private", exception: false, readOnly: false };
  },
  writeNote: async () => Promise.reject(new Error("no writes here")),
};
const source = (scope: "private" | "team" = "private") =>
  folderListSource({ workspaceId: WS, scope, canEdit: false, io, openMirror: async () => store, needed: async () => () => new Set(), online: () => true, deviceFirst: true });
const SHEETS = ["work/one/lifecycle.csv", "work/one.lifecycle.csv", "lifecycle.csv", "teams/two/metrics.csv"];

beforeEach(async () => {
  asked = [];
  store = guardMirror(await openSqlNotes(testDb().db));
});

test("a sheet the whole list does not name is not asked for", async () => {
  await index(["work/one/about.md"]);
  for (const path of SHEETS) expect(await source().readBody!(path)).toBeNull();
  expect(asked).toEqual([]);
});

test("one it names is, and so is any other file it does not", async () => {
  await index(SHEETS);
  const others = ["work/one/about.md", "work/one/costs.csv", "work/one/mylifecycle.csv"];
  for (const path of [...SHEETS, ...others]) expect((await source().readBody!(path))?.text).toBe("words");
  expect(asked).toEqual([...SHEETS, ...others]);
});

test("a list not whole, or of another reader, says nothing of what is missing", async () => {
  await index(["work/one/about.md"], false);
  await source().readBody!(SHEETS[0]!);
  await index(["work/one/about.md"]);
  await source("team").readBody!(SHEETS[0]!);
  expect(asked).toEqual([SHEETS[0], SHEETS[0]]);
});

test("one written here is asked for before the list has heard of it", async () => {
  await index(["work/one/about.md"]);
  const list = source();
  const stop = list.subscribe!(() => {});
  announceBucketWrite({ workspaceId: "other", path: SHEETS[0]! });
  expect(await list.readBody!(SHEETS[0]!)).toBeNull();
  announceBucketWrite({ workspaceId: WS, path: SHEETS[0]! });
  expect((await list.readBody!(SHEETS[0]!))?.text).toBe("words");
  stop();
});

test("a read given up on is cancelled, not answered", async () => {
  await index([...SHEETS]);
  const gone = new AbortController();
  gone.abort();
  await expect(source().readBody!(SHEETS[0]!, { signal: gone.signal })).rejects.toThrow();
  await index([]);
  await expect(source().readBody!(SHEETS[0]!, { signal: gone.signal })).rejects.toThrow();
  expect(asked).toEqual([]);
});
