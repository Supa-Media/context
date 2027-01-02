/**
 * Every project is asked for its steps by the name they would have, and most have none. In one minute of use a
 * phone asked its server 311 times for sheets that were not there (2027-01-02). The list on the phone says so already.
 */
import { beforeEach, expect, test } from "@jest/globals";
import { openSqlNotes } from "@context/offline-store";
import { folderListSource, type FolderListIO } from "../../features/offline/folderListSource";
import { announceBucketWrite } from "../../features/console/files/bucketWrites";
import { readAbout } from "../../features/console/files/folderPage/pageCache";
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
  folderNotes: async () => ({ available: true, notes: [], cursor: null, missing: [], sheets: [{ path: SHEETS[0]!, text: null, indexed: true }] }),
  readNotes: async () => Promise.reject(new Error("not asked here")),
  readNote: async (path) => {
    asked.push(path);
    return { path, text: "words", etag: "e1", visibility: "private", inherited: "private", exception: false, readOnly: false };
  },
  writeNote: async () => Promise.reject(new Error("no writes here")),
};
const source = (scope: "private" | "team" = "private") =>
  folderListSource({ workspaceId: WS, scope, canEdit: false, io, openMirror: async () => store, needed: async () => () => new Set(), online: () => true, deviceFirst: true });
const SHEETS = ["work/one/lifecycle.csv", "work/one.lifecycle.csv", "lifecycle.csv"];
const GUESS = { guessed: true };

beforeEach(async () => {
  asked = [];
  store = guardMirror(await openSqlNotes(testDb().db));
});

test("a sheet the whole list does not name is not asked for", async () => {
  await index(["work/one/about.md"]);
  for (const path of SHEETS) expect(await source().readBody!(path, GUESS)).toBeNull();
  expect(asked).toEqual([]);
});

test("one it names is, and so is one that was not guessed", async () => {
  await index(SHEETS);
  for (const path of SHEETS) expect((await source().readBody!(path, GUESS))?.text).toBe("words");
  // A link to one names it, and so is never answered from a list that may be behind.
  expect((await source().readBody!("new/lifecycle.csv"))?.text).toBe("words");
  expect(asked).toEqual([...SHEETS, "new/lifecycle.csv"]);
});

test("a list not whole, or of another reader, says nothing of what is missing", async () => {
  await index(["work/one/about.md"], false);
  await source().readBody!(SHEETS[0]!, GUESS);
  await index(["work/one/about.md"]);
  await source("team").readBody!(SHEETS[0]!, GUESS);
  expect(asked).toEqual([SHEETS[0], SHEETS[0]]);
});

test("one written here is asked for before the list has heard of it", async () => {
  await index(["work/one/about.md"]);
  const list = source();
  const stop = list.subscribe!(() => {});
  announceBucketWrite({ workspaceId: "other", path: SHEETS[0]! });
  expect(await list.readBody!(SHEETS[0]!, GUESS)).toBeNull();
  announceBucketWrite({ workspaceId: WS, path: SHEETS[0]! });
  expect((await list.readBody!(SHEETS[0]!, GUESS))?.text).toBe("words");
  stop();
});

test("one the server named is asked for before the list has heard of it", async () => {
  await index(["work/one/about.md"]);
  const list = source();
  await list.load("work", true, 2);
  const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
  await settled();
  expect(await readAbout(list, SHEETS[0]!)).toEqual({ kind: "text", text: "words" });
  expect(await readAbout(list, SHEETS[1]!)).toEqual({ kind: "missing" });
  expect(asked).toEqual([SHEETS[0]]);
});

test("a read given up on is cancelled, not answered", async () => {
  await index([...SHEETS]);
  const gone = new AbortController();
  gone.abort();
  await expect(source().readBody!(SHEETS[0]!, { ...GUESS, signal: gone.signal })).rejects.toThrow();
  await index([]);
  await expect(source().readBody!(SHEETS[0]!, { ...GUESS, signal: gone.signal })).rejects.toThrow();
  expect(asked).toEqual([]);
});
