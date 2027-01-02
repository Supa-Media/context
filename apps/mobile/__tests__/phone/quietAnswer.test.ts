/**
 * A folder is drawn from the phone and the server is asked behind it. Its first answer used to redraw the page whatever
 * it said, a moment after every page opened (2027-01-02). It redraws now only where it holds something the phone did not.
 */
import { beforeEach, expect, test } from "@jest/globals";
import { openSqlNotes } from "@context/offline-store";
import { folderListSource, type FolderListIO } from "../../features/offline/folderListSource";
import { currentEpoch } from "../../features/offline/epoch";
import { serialiseIndex, type MirrorEntry } from "../../features/offline/mirrorIndex";
import { forgetMirrorLists } from "../../features/offline/mirrorLists";
import { guardMirror, type MirrorStore } from "../../features/offline/mirrorStoreCore";
import type { FolderNotesPage } from "../../features/offline/serverLists";
import { testDb } from "./sqliteDb";

const WS = "w1";
let store: MirrorStore;
const entry = (path: string): MirrorEntry => ({
  path, noteId: path, etag: "c2.x", rawEtag: "e1", visibility: "private", inherited: "private", exception: false, readOnly: false, body: true, syncedAt: 1, updatedAt: 1,
});
const row = (path: string, rest: object = {}) => ({ path, noteId: path, rawEtag: "e1", updatedAt: 1, props: JSON.stringify({ properties: {}, heading: path, lede: null }), ...rest });
const page = (notes: FolderNotesPage["notes"], rest: Partial<FolderNotesPage> = {}): FolderNotesPage => ({ available: true, notes, cursor: null, missing: [], ...rest });
const keep = async (paths: string[]) => {
  await store.writeIndex(currentEpoch(), "private", WS, serialiseIndex({ v: 1, entries: new Map(paths.map((path) => [path, entry(path)])), folders: new Map(), listedComplete: true }));
  for (const path of paths) await store.writeBody(currentEpoch(), "private", WS, "current", path, JSON.stringify({ path, etag: "c2.x", text: `# ${path}` }));
};
const open = async (answer: FolderNotesPage) => {
  const io: FolderListIO = {
    folderNotes: async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return answer;
    },
    readNotes: async () => Promise.reject(new Error("not asked here")),
    readNote: async () => Promise.reject(new Error("not asked here")),
    writeNote: async () => Promise.reject(new Error("no writes here")),
  };
  const list = folderListSource({ workspaceId: WS, scope: "private", canEdit: false, io, openMirror: async () => store, needed: async () => () => new Set(), online: () => true, deviceFirst: true });
  let told = 0;
  list.subscribe!(() => { told += 1; });
  const first = (await list.load("a", true, 2))!.notes.map((note) => note.path).sort();
  await new Promise((resolve) => setTimeout(resolve, 15));
  return { first, told, then: (await list.load("a", true, 2))!.notes.map((note) => note.path).sort() };
};

beforeEach(async () => {
  forgetMirrorLists();
  store = guardMirror(await openSqlNotes(testDb().db));
});

test("the same notes at the same versions redraw nothing", async () => {
  await keep(["a/one.md", "a/two.md"]);
  expect((await open(page([row("a/two.md"), row("a/one.md")]))).told).toBe(0);
});

test.each<[string, FolderNotesPage]>([
  ["a note more", page([row("a/one.md"), row("a/two.md"), row("a/new.md")])],
  ["a note less", page([row("a/one.md")])],
  ["another note in its place", page([row("a/one.md"), row("a/new.md")])],
  ["a newer version", page([row("a/one.md"), row("a/two.md", { rawEtag: "e2" })])],
  ["a version it doesn't say", page([row("a/one.md"), row("a/two.md", { rawEtag: undefined })])],
  ["another date", page([row("a/one.md"), row("a/two.md", { updatedAt: 9 })])],
  ["another note at the same path", page([row("a/one.md"), row("a/two.md", { noteId: "other" })])],
  ["notes still missing", page([row("a/one.md"), row("a/two.md")], { missing: ["a/x.md"] })],
  ["a sheet", page([row("a/one.md"), row("a/two.md")], { sheets: [{ path: "a/lifecycle.csv", text: "x" }] })],
])("%s redraws once", async (_, answer) => {
  await keep(["a/one.md", "a/two.md"]);
  const { first, told, then } = await open(answer);
  expect([first, told, then]).toEqual([["a/one.md", "a/two.md"], 1, answer.notes.map((note) => note.path).sort()]);
});

test("a page that waited for the server draws that answer, and is not told to draw it again", async () => {
  const { first, told } = await open(page([row("a/one.md")]));
  expect([first, told]).toEqual([["a/one.md"], 0]);
});

test("a server not ready yet is asked again", async () => {
  expect((await open(page([], { available: false }))).told).toBe(1);
});
