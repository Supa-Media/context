/**
 * Every folder page waits for the front notes of the folders above it, and a phone asked its server for them each time
 * (2027-01-02): the folder's rows were ready on the phone and the page still waited for the network. They come from the
 * phone now, and the server's answer behind them redraws only what it changes.
 */
import { afterEach, beforeEach, expect, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import { openSqlNotes } from "@context/offline-store";
import { folderListSource, LIST_REFRESH_MS, type FolderListIO } from "../../features/offline/folderListSource";
import { cachedBody, folderPageReady, forgetPageCache, readFolder, readFronts } from "../../features/console/files/folderPage/pageCache";
import { announceBucketWrite } from "../../features/console/files/bucketWrites";
import type { ListNote } from "../../features/console/files/listBlock/model";
import { currentEpoch } from "../../features/offline/epoch";
import { serialiseIndex, type MirrorEntry } from "../../features/offline/mirrorIndex";
import { forgetMirrorLists } from "../../features/offline/mirrorLists";
import { guardMirror, type MirrorStore } from "../../features/offline/mirrorStoreCore";
import { parseListNote } from "../../features/offline/serverLists";
import { testDb } from "./sqliteDb";

const WS = "w1";
const ABOUT = "work/one/about.md";
let store: MirrorStore;
let server: (folders: readonly string[], signal?: AbortSignal) => Promise<ListNote[]>;
let asks: number;
let now: number;
const realNow = Date.now;
const text = (status: string) => `---\nstatus: ${status}\n---\n# One\n\nWords about it.\n`;
const entry = (path: string, rest: Partial<MirrorEntry> = {}): MirrorEntry => ({
  path, etag: "e1", visibility: "private", inherited: "private", exception: false, readOnly: false, body: true, syncedAt: 1, updatedAt: 1, ...rest,
});
const keep = async (entries: MirrorEntry[], words: Record<string, string>, listedComplete = true) => {
  await store.writeIndex(currentEpoch(), "private", WS, serialiseIndex({ v: 1, entries: new Map(entries.map((each) => [each.path, each])), folders: new Map(), listedComplete }));
  for (const each of entries) {
    const said = words[each.path];
    if (said !== undefined) await store.writeBody(currentEpoch(), "private", WS, "current", each.path, JSON.stringify({ path: each.path, etag: each.etag, text: said }));
  }
};
const served = (said: string): ListNote => ({ ...parseListNote(ABOUT, said, 9), rawEtag: "other", text: said });
const source = () => {
  const io: FolderListIO = {
    folderNotes: () => new Promise(() => {}),
    frontNotes: (folders, options) => {
      asks += 1;
      return server(folders, options?.signal);
    },
    readNotes: async () => Promise.reject(new Error("not asked here")),
    readNote: async () => Promise.reject(new Error("not asked here")),
    writeNote: async () => Promise.reject(new Error("no writes here")),
  };
  const list = folderListSource({ workspaceId: WS, scope: "private", canEdit: false, io, openMirror: async () => store, needed: async () => () => new Set(), online: () => true, deviceFirst: true });
  let told = 0;
  list.subscribe!(() => { told += 1; });
  return { list, told: () => told };
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const statuses = (notes: readonly ListNote[]) => notes.map((note) => `${note.path}=${String(note.properties.status)}`);

beforeEach(async () => {
  forgetMirrorLists();
  forgetPageCache();
  asks = 0;
  now = realNow();
  Date.now = () => now;
  store = guardMirror(await openSqlNotes(testDb().db));
  server = () => new Promise(() => {});
});
afterEach(() => { Date.now = realNow; });

test("a folder's page is whole while the server has answered nothing", async () => {
  await keep([entry(ABOUT), entry("work/one/plan.md"), entry("work/about.md")], { [ABOUT]: text("open"), "work/one/plan.md": "# Plan", "work/about.md": "# Work" });
  const { list } = source();
  await Promise.all([readFronts(list, ["work/one"]), readFolder(list, "work/one")]);
  expect(folderPageReady(list, "work/one")).toBe(true);
  expect(cachedBody(list, ABOUT)).toEqual({ kind: "text", text: text("open") });
});

test("the server saying the same thing redraws nothing, and is not asked again at once", async () => {
  await keep([entry(ABOUT)], { [ABOUT]: text("open") });
  server = async () => [served(text("open"))];
  const { list, told } = source();
  await list.loadFront!(["work/one"]);
  await settle();
  await list.loadFront!(["work/one"]);
  await settle();
  expect([told(), asks]).toEqual([0, 1]);
  now += LIST_REFRESH_MS;
  await list.loadFront!(["work/one"]);
  announceBucketWrite({ workspaceId: WS, path: "work/one/plan.md" });
  await list.loadFront!(["work/one"]);
  expect(asks).toBe(3);
});

test("the server saying something else redraws once, and stands until the phone's own changes", async () => {
  await keep([entry(ABOUT)], { [ABOUT]: text("open") });
  server = async () => [served(text("done"))];
  const { list, told } = source();
  expect(statuses(await list.loadFront!(["work/one"]))).toEqual([`${ABOUT}=open`]);
  await settle();
  expect(told()).toBe(1);
  expect(statuses(await list.loadFront!(["work/one"]))).toEqual([`${ABOUT}=done`]);
  await settle();
  expect([told(), asks]).toEqual([1, 1]);
  // Saved here: the phone's words, not the server's from before it.
  await keep([entry(ABOUT, { etag: "e2" })], { [ABOUT]: text("held") });
  server = () => new Promise(() => {});
  expect(statuses(await list.loadFront!(["work/one"]))).toEqual([`${ABOUT}=held`]);
  expect(asks).toBe(2);
});

test("a phone that can't say waits for the server", async () => {
  server = async () => [served(text("server"))];
  const waited = async () => statuses(await source().list.loadFront!(["work/one"]));
  expect(await waited()).toEqual([`${ABOUT}=server`]);
  await keep([entry(ABOUT)], { [ABOUT]: text("open") }, false);
  expect(await waited()).toEqual([`${ABOUT}=server`]);
  await keep([entry(ABOUT, { etag: "e3", body: false })], {});
  expect(await waited()).toEqual([`${ABOUT}=server`]);
});

test("a folder with no front note is an answer, and a locked one is not listed", async () => {
  await keep([entry("work/one/plan.md"), entry("work/two/about.md", { encrypted: true })], { "work/one/plan.md": "# Plan", "work/two/about.md": "sealed" });
  expect(await source().list.loadFront!(["work/one", "work/two"])).toEqual([]);
});

test("a refusal takes back what the server said, and a failure does not", async () => {
  await keep([entry(ABOUT)], { [ABOUT]: text("open") });
  server = async () => [served(text("done"))];
  const { list } = source();
  const read = async () => {
    now += LIST_REFRESH_MS;
    const notes = statuses(await list.loadFront!(["work/one"]));
    await settle();
    return notes;
  };
  await read();
  server = async () => Promise.reject(new Error("network"));
  expect(await read()).toEqual([`${ABOUT}=done`]);
  expect(await read()).toEqual([`${ABOUT}=done`]);
  server = async () => Promise.reject(new ConvexError({ code: "denied", message: "You are not a member of this context." }));
  await read();
  expect(await read()).toEqual([`${ABOUT}=open`]);
});

test("a page that closed first gets no answer", async () => {
  await keep([entry(ABOUT)], { [ABOUT]: text("open") });
  const gone = new AbortController();
  const read = source().list.loadFront!(["work/one"], { signal: gone.signal });
  gone.abort();
  await expect(read).rejects.toThrow();
});

test("a title or first words that changed redraw, where the server sent no text", async () => {
  await keep([entry(ABOUT)], { [ABOUT]: text("open") });
  server = async () => [{ ...served(text("open")), text: undefined, heading: "Renamed" } as ListNote];
  const { list, told } = source();
  await list.loadFront!(["work/one"]);
  await settle();
  expect(told()).toBe(1);
});

test("the server is asked after the phone is read, so it never stands older than what it replaces", async () => {
  await keep([entry(ABOUT)], { [ABOUT]: text("open") });
  const order: string[] = [];
  const read = store.readNotes!.bind(store);
  store.readNotes = async (...args) => {
    const found = await read(...args);
    order.push("phone");
    return found;
  };
  server = async () => {
    order.push("server");
    return [served(text("open"))];
  };
  await source().list.loadFront!(["work/one"]);
  expect(order).toEqual(["phone", "server"]);
});

test("one request stands for every read while it is out, until something is written here", async () => {
  await keep([entry(ABOUT)], { [ABOUT]: text("open") });
  const { list } = source();
  for (let n = 0; n < 3; n += 1) await list.loadFront!(["work/one"]);
  expect(asks).toBe(1);
  announceBucketWrite({ workspaceId: WS, path: ABOUT });
  await list.loadFront!(["work/one"]);
  expect(asks).toBe(2);
});

test("the next reader still hears the server when the first has gone", async () => {
  await keep([entry(ABOUT)], { [ABOUT]: text("open") });
  server = async (_, signal) => {
    await settle();
    if (signal?.aborted === true) throw new Error("cancelled");
    return [served(text("done"))];
  };
  const { list, told } = source();
  const first = new AbortController();
  await list.loadFront!(["work/one"], { signal: first.signal });
  first.abort();
  await list.loadFront!(["work/one"]);
  await settle();
  await settle();
  expect([asks, told()]).toEqual([1, 1]);
});
