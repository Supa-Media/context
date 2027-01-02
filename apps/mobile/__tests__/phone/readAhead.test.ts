/**
 * A phone reads the folders on screen ahead of a press. Each of those asked the server too: about 90 notes read by name
 * and 60 folder lists in two minutes of use (2027-01-02), none of them opened. What the phone holds is enough until
 * somebody opens one, and opening it still asks.
 */
import { beforeEach, expect, test } from "@jest/globals";
import { openSqlNotes } from "@context/offline-store";
import { preloadAreas } from "../../features/console/files/folderPage/areas/preloadAreas";
import { cachedBody, cachedFolder, cachedFront, forgetPageCache, preloadFronts, readFolder, readFronts } from "../../features/console/files/folderPage/pageCache";
import type { FolderListSource } from "../../features/console/files/listBlock/model";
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
    folderNotes: (folder) => never(`list ${folder}`),
    frontNotes: (folders) => never(`fronts ${folders.join(" ")}`),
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
  forgetMirrorLists();
  forgetPageCache();
  store = guardMirror(await openSqlNotes(testDb().db));
});

test("folders read ahead are held whole, and the server is not asked", async () => {
  await keep(NOTES);
  const list = source();
  preloadFronts(list, ["teams/one"]);
  preloadAreas(list, "teams");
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
