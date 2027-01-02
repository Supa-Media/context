/**
 * A phone reads the folders on screen ahead of a press. Each of those asked the server too: about 90 notes read by name
 * and 60 folder lists in two minutes of use (2027-01-02), none of them opened. What the phone holds is enough until
 * somebody opens one, and opening it still asks.
 */
import { beforeEach, expect, test } from "@jest/globals";
import { openSqlNotes } from "@context/offline-store";
import { PRELOAD_AREAS } from "../../features/console/files/folderPage/areaPreloadHere";
import { cachedBody, cachedFolder, cachedFront, forgetPageCache, preloadFronts, readFolder, readFronts } from "../../features/console/files/folderPage/pageCache";
import type { FolderListSource, ListNote } from "../../features/console/files/listBlock/model";
import { currentEpoch } from "../../features/offline/epoch";
import { folderListSource, type FolderListIO } from "../../features/offline/folderListSource";
import { serialiseIndex, type MirrorEntry } from "../../features/offline/mirrorIndex";
import { forgetMirrorLists } from "../../features/offline/mirrorLists";
import { guardMirror, type MirrorStore } from "../../features/offline/mirrorStoreCore";
import { testDb } from "./sqliteDb";

const WS = "w1";
const NOTES = ["teams/about.md", "teams/one/about.md", "teams/one/plan.md", "teams/two/about.md"];
let store: MirrorStore;
let asked: string[];
let answers: ((notes: ListNote[]) => void)[];
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const keep = async (paths: string[]) => {
  const entry = (path: string): MirrorEntry => ({ path, etag: "e1", visibility: "private", inherited: "private", exception: false, readOnly: false, body: true, syncedAt: 1, updatedAt: 1 });
  await store.writeIndex(currentEpoch(), "private", WS, serialiseIndex({ v: 1, entries: new Map(paths.map((path) => [path, entry(path)])), folders: new Map(), listedComplete: true }));
  for (const path of paths) await store.writeBody(currentEpoch(), "private", WS, "current", path, JSON.stringify({ path, etag: "e1", text: `# ${path}` }));
};
const source = (device = true): FolderListSource => {
  const never = (what: string) => {
    asked.push(what);
    return new Promise<never>(() => {});
  };
  const io: FolderListIO = {
    folderNotes: (folder, _subfolders, _cursor, _depth, signal) => {
      asked.push(`list ${folder}`);
      return new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new Error("given up"))));
    },
    frontNotes: (folders) => {
      asked.push(`fronts ${folders.join(" ")}`);
      return new Promise((resolve) => answers.push(resolve));
    },
    peekNote: (path) => never(`note ${path}`),
    readNotes: () => never("notes"),
    readNote: (path) => never(`note ${path}`),
    writeNote: async () => Promise.reject(new Error("no writes here")),
  };
  const list = folderListSource({ workspaceId: WS, scope: "private", canEdit: false, io, openMirror: async () => store, needed: async () => () => new Set(), online: () => true, deviceFirst: device });
  return device ? Object.assign(list, { onDevice: {} }) : list;
};

beforeEach(async () => {
  asked = [];
  answers = [];
  forgetMirrorLists();
  forgetPageCache();
  store = guardMirror(await openSqlNotes(testDb().db));
});

test("folders read ahead are held whole, and the server is not asked", async () => {
  await keep(NOTES);
  const list = source();
  preloadFronts(list, ["teams/one"]);
  PRELOAD_AREAS!(list, "teams");
  await settle();
  expect(asked).toEqual([]);
  expect(cachedFront(list, "teams/one")).toHaveLength(1);
  expect(cachedFolder(list, "teams")?.notes.length).toBeGreaterThan(2);
  expect(cachedBody(list, "teams/two/about.md")).toEqual({ kind: "text", text: "# teams/two/about.md" });
});

test("opening one asks, and so does one opened while it is read ahead", async () => {
  await keep(NOTES);
  const list = source();
  preloadFronts(list, ["teams/one"]);
  void readFronts(list, ["teams/one"]);
  void readFolder(list, "teams/one");
  await settle();
  expect(asked.sort()).toEqual(["fronts teams ", "fronts teams/one", "list teams/one"]);
});

test("what the phone does not hold is asked for ahead, as before", async () => {
  const list = source();
  preloadFronts(list, ["teams/one"]);
  await settle();
  expect(asked).toEqual(["fronts teams/one"]);
});

test("a browser reads ahead from the server, and a page opened meanwhile shares that read", async () => {
  await keep(NOTES);
  const list = source(false);
  preloadFronts(list, ["teams/one"]);
  void readFronts(list, ["teams/one"]);
  await settle();
  expect(asked).toEqual(["fronts teams/one"]);
});

test("the Projects folder among them asks nothing either", async () => {
  await keep(["projects/about.md", "teams/about.md"]);
  const read: (boolean | undefined)[] = [];
  const list = source();
  const through = list.loadFront!;
  list.loadFront = (folders, options) => {
    read.push(options?.refusals);
    return through(folders, options);
  };
  preloadFronts(list, ["projects", "teams"]);
  await settle();
  expect([read, asked]).toEqual([[undefined], []]);
});

test("an answer that comes late to a read ahead does not replace what was read since", async () => {
  const list = source();
  preloadFronts(list, ["teams/one"]);
  await settle();
  const opened = readFronts(list, ["teams/one"]);
  await settle();
  const note = (status: string): ListNote => ({ path: "teams/one/about.md", properties: { status }, text: status });
  answers[1]!([note("new")]);
  await opened;
  answers[0]!([note("old")]);
  await settle();
  expect(cachedFront(list, "teams/one")![0]!.properties.status).toBe("new");
});

test("a page opened while its list is read ahead is not given up with it", async () => {
  const list = source();
  const gone = new AbortController();
  PRELOAD_AREAS!(list, "teams", { signal: gone.signal });
  await settle();
  const listed = asked.filter((each) => each === "list teams").length;
  let failed: unknown = null;
  readFolder(list, "teams").catch((error: unknown) => { failed = error; });
  await settle();
  gone.abort();
  await settle();
  expect([listed, failed]).toEqual([1, null]);
});
