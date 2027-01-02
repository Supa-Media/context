/** What a note says of itself, kept a row a note: asked for by folder, and gone with its words. */
import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { openSqlNotes, type NotesAsk } from "@context/offline-store";
import { countMeetings, readDeviceHome, readUnread } from "../../features/console/home/deviceHome";
import { bulkTagTargets, folderTagTarget } from "../../features/console/home/folderTags";
import { currentEpoch } from "../../features/offline/epoch";
import { serialiseIndex, type MirrorEntry, type MirrorIndex } from "../../features/offline/mirrorIndex";
import { forgetMirrorLists, mirroredListNotes } from "../../features/offline/mirrorLists";
import { mirroredNames } from "../../features/offline/mirrorFolders";
import { notesAsked } from "../../features/offline/mirrorNotes";
import { memoryStore } from "../../features/offline/memory";
import { guardMirror, kvMirrorStore, type MirrorStore } from "../../features/offline/mirrorStoreCore";
import { layeredStore } from "../../features/offline/mirrorStoreLayered";
import { testDb } from "./sqliteDb";

const WS = "w1";
let db: ReturnType<typeof testDb>;
let store: MirrorStore;
const entry = (path: string, rest: Partial<MirrorEntry> = {}): MirrorEntry => ({
  path, etag: "e1", visibility: "private", inherited: "private", exception: false, readOnly: false, body: true, syncedAt: 1, updatedAt: 1, ...rest,
});
const index = (entries: MirrorEntry[], rest: Partial<MirrorIndex> = {}) =>
  store.writeIndex(currentEpoch(), "private", WS, serialiseIndex({ v: 1, entries: new Map(entries.map((each) => [each.path, each])), folders: new Map(), listedComplete: true, ...rest }));
const body = (path: string, text: string, etag = "e1") => store.writeBody(currentEpoch(), "private", WS, "current", path, JSON.stringify({ path, etag, text }));
const asked = async (ask: NotesAsk) => (await notesAsked(store, "private", WS, ask))!.rows.map((row) => [row.entry.path, row.note?.heading ?? null]);
const titles = async (folder: string, subfolders = false, depth?: number) =>
  (await mirroredListNotes(store, "private", WS, folder, subfolders, depth))!.notes.map((note) => `${note.path}=${note.heading}`).sort();

beforeEach(async () => {
  forgetMirrorLists();
  db = testDb();
  store = guardMirror(await openSqlNotes(db.db));
});

describe("one folder's notes", () => {
  test("are read without the list or any other note, and once read come from what was kept", async () => {
    await index([entry("a/one.md"), entry("a/deep/two.md"), entry("a/deep/about.md"), entry("a0.md"), entry("b/three.md")]);
    for (const path of ["a/one.md", "a/deep/two.md", "a/deep/about.md", "a0.md", "b/three.md"]) await body(path, `# ${path}`);
    const whole = jest.spyOn(store, "readIndex");
    const bodies = jest.spyOn(store, "readBody");
    expect(await titles("a")).toEqual(["a/one.md=a/one.md"]);
    expect(bodies.mock.calls.map((call) => call[3])).toEqual(["a/one.md"]);
    // A level, and the front notes one further down.
    expect(await titles("a", true, 1)).toEqual(["a/deep/about.md=a/deep/about.md", "a/one.md=a/one.md"]);
    expect(await titles("a", true)).toHaveLength(3);
    expect(await titles("", true)).toHaveLength(5);
    bodies.mockClear();
    expect(await titles("", true)).toHaveLength(5);
    expect(bodies).not.toHaveBeenCalled();
    expect(whole).not.toHaveBeenCalled();
  });

  test("says what is missing, and whether the list is whole", async () => {
    await index([entry("a/one.md", { body: false })]);
    expect(await mirroredListNotes(store, "private", WS, "a", false)).toEqual({ notes: [], complete: false, missing: ["a/one.md"] });
    await index([], { listedComplete: false });
    expect(await mirroredListNotes(store, "private", WS, "a", false)).toEqual({ notes: [], complete: false });
  });
});

describe("what was read out of a note goes with it", () => {
  beforeEach(async () => {
    await index([entry("a/one.md")]);
    await body("a/one.md", "# Said once");
    expect(await titles("a")).toEqual(["a/one.md=Said once"]);
  });

  test.each<[string, () => Promise<unknown>]>([
    ["its words are removed", () => store.removeBody("private", WS, "current", "a/one.md")],
    ["it leaves the list", () => index([])],
    ["it changes", () => index([entry("a/one.md", { etag: "e2" })])],
    ["it is sealed", () => index([entry("a/one.md", { encrypted: true })])],
    ["it is kept online only", () => index([entry("a/one.md", { body: false })])],
    ["the workspace is forgotten", () => store.forgetWorkspace(WS)],
    ["everything is cleared", () => store.clearAll()],
  ])("when %s", async (_, change) => {
    expect(db.count("fact")).toBe(1);
    await change();
    expect(db.count("fact")).toBe(0);
  });

  test("and a slow reading cannot put it back", async () => {
    await index([entry("a/one.md", { etag: "e2" })]);
    await store.writeFacts!(currentEpoch(), "private", WS, [{ path: "a/one.md", etag: "e1", note: { heading: "Old" } }, { path: "gone.md", etag: "e1", note: {} }]);
    expect(db.count("fact")).toBe(0);
  });

  test("a team reader is never given what a private copy said", async () => {
    expect(await notesAsked(store, "team", WS, { at: ["a/one.md"] })).toBeUndefined();
  });
});

test("the one record an older app kept is taken apart when the app opens, and is gone after", async () => {
  await index([entry("a.md"), entry("changed.md", { etag: "e2" }), entry("sealed.md", { encrypted: true })]);
  const line = (path: string) => ({ etag: "e1", note: { path, properties: {}, heading: `Title ${path}` } });
  await store.writeBody(currentEpoch(), "private", WS, "lists", "notes.json", JSON.stringify({ v: 1, notes: ["a.md", "changed.md", "sealed.md", "gone.md"].map(line) }));
  await store.writeBody(currentEpoch(), "team", WS, "lists", "notes.json", "not json");
  const again = guardMirror(await openSqlNotes(db.db));
  expect(db.count("fact")).toBe(1);
  expect((await notesAsked(again, "private", WS, { at: ["a.md"] }))!.rows[0]!.note!.heading).toBe("Title a.md");
  expect(await again.readBody("private", WS, "lists", "notes.json")).toBeNull();
});

describe("Home", () => {
  test("asks for the notes it names, the newest, and the folders on screen, never the list", async () => {
    const many = Array.from({ length: 500 }, (_, n) => entry(`old/${n}.md`, { updatedAt: n }));
    await index([...many, entry("pinned.md"), entry("open/deep/about.md"), entry("open/deep/other.md"), entry("x/mail/y.md", { updatedAt: 9_999 }), entry("met.md")]);
    await body("pinned.md", "---\ntitle: Kept\n---\n#tag");
    await body("met.md", "---\ntype: Meeting\n---\n");
    await readUnread(store, "private", WS, () => false);
    const whole = jest.spyOn(store, "readIndex");
    const home = (await readDeviceHome(store, "private", WS, { paths: ["pinned.md", "none.md"], folders: ["open"] }, new Map()))!;
    const paths = home.notes.map((note) => note.path);
    expect(home.notes.find((note) => note.path === "pinned.md")).toMatchObject({ title: "Kept", tags: ["tag"] });
    expect(paths).toContain("old/499.md");
    expect(paths).not.toContain("old/10.md");
    expect(paths).toContain("open/deep/about.md");
    expect(paths).not.toContain("open/deep/other.md");
    expect(paths).not.toContain("x/mail/y.md");
    expect(home.meetings).toEqual(["met.md"]);
    // Nothing changed: the same rows, so nothing is drawn again.
    const next = (await readDeviceHome(store, "private", WS, { paths: ["pinned.md"], folders: ["open"] }, home.drawn))!;
    expect(next.notes.every((note) => home.notes.includes(note))).toBe(true);
    expect(whole).not.toHaveBeenCalled();
    const tagged = (await readDeviceHome(store, "private", WS, { paths: [], folders: [], tagged: true, held: "old" }, new Map()))!;
    expect(tagged.notes.some((note) => note.tags.includes("tag"))).toBe(true);
  });

  test("meetings are counted by what they say and by where they are", () => {
    expect(countMeetings(["inbox/2026-10-01-a-abcdefgh.md", "work/a.md", "team/meetings/2026-10-02-b.md", "team/meetings/notes.md"], ["work/a.md", "work/moved.md"])).toBe(2);
  });

  test("words the phone names and does not have do not keep it reading", async () => {
    await index([...Array.from({ length: 70 }, (_, n) => entry(`${100 + n}.md`)), entry("z.md")]);
    await body("z.md", "---\ntype: [meeting]\n---\n");
    await readUnread(store, "private", WS, () => false);
    expect(await asked({ typed: "meeting" })).toEqual([["z.md", null]]);
    // Nor does a disk with no room to keep what was read.
    await index([entry("z.md", { etag: "e2" })]);
    await body("z.md", "# Z", "e2");
    store.writeFacts = async () => { throw new Error("full"); };
    // `false`: nothing new to draw, so Home does not ask again and start it over.
    expect(await readUnread(store, "private", WS, () => false)).toBe(false);
  });

  test("the newest are notes: no pictures, nothing archived, and mail only where its folder is asked about", async () => {
    await index([...Array.from({ length: 420 }, (_, n) => entry(`p/${n}.png`, { updatedAt: 99 })), entry("archive/old.md", { updatedAt: 99 }), entry("mail/direct/x.md"), entry("n.md")]);
    const home = (await readDeviceHome(store, "private", WS, { paths: [], folders: [] }, new Map()))!;
    expect(home.notes.map((note) => note.path)).toEqual(["n.md"]);
    expect(await asked({ newest: 3, folder: "mail" })).toHaveLength(1);
  });
});

test("an older app's files: the record of titles is taken apart as the list moves, and leaves the files", async () => {
  const old = kvMirrorStore(memoryStore(), "files") as unknown as MirrorStore;
  const at = [currentEpoch(), "private", WS] as const;
  await old.writeIndex(...at, serialiseIndex({ v: 1, entries: new Map([["a.md", entry("a.md")]]), folders: new Map(), listedComplete: true }));
  await old.writeBody(...at, "lists", "notes.json", JSON.stringify({ v: 1, notes: [{ etag: "e1", note: { path: "a.md", properties: {}, heading: "Secret" } }] }));
  await old.writeBody(...at, "current", "a.md", JSON.stringify({ path: "a.md", etag: "e1", text: "# Secret" }));
  const files = { ...old, writeIndex: async (scope: never, ws: string, json: string) => void (await old.writeIndex(at[0], scope, ws, json)), writeBody: async (scope: never, ws: string, slot: never, path: string, text: string) => void (await old.writeBody(at[0], scope, ws, slot, path, text)) };
  store = guardMirror(layeredStore(await openSqlNotes(db.db), files as never));
  const bodies = jest.spyOn(store, "readBody");
  expect((await mirroredNames(store, "private", WS))!.paths).toEqual(["a.md"]);
  expect(await titles("")).toEqual(["a.md=Secret"]);
  expect(bodies).not.toHaveBeenCalled();
  expect(await old.readBody("private", WS, "lists", "notes.json")).toBeNull();
  // Its words are still in the files, and what they said goes with them all the same.
  expect(db.count("fact")).toBe(1);
  await store.removeBody("private", WS, "current", "a.md");
  expect(db.count("fact")).toBe(0);
});

test("tags nothing has read yet are not none: the sheet is not opened on them", () => {
  const note = { path: "a/about.md", tags: [], unread: true as const };
  expect(folderTagTarget("a", [note])).toBeNull();
  expect(bulkTagTargets(["a/about.md"], [note], [])).toEqual([]);
});
