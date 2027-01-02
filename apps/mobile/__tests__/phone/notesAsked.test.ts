/** What a note says of itself, kept a row a note: asked for by folder, and gone with its words. */
import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { openSqlNotes, type NotesAsk } from "@context/offline-store";
import { countMeetings, readDeviceHome, readUnread } from "../../features/console/home/deviceHome";
import { currentEpoch } from "../../features/offline/epoch";
import { serialiseIndex, type MirrorEntry, type MirrorIndex } from "../../features/offline/mirrorIndex";
import { forgetMirrorLists, mirroredListNotes } from "../../features/offline/mirrorLists";
import { notesAsked } from "../../features/offline/mirrorNotes";
import { guardMirror, type MirrorStore } from "../../features/offline/mirrorStoreCore";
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
    expect(countMeetings(["inbox/2026-10-01-a-abcdefgh.md", "work/a.md", "team/meetings/2026-10-02-b.md", "team/meetings/notes.md"], ["work/a.md"])).toBe(2);
  });

  test("words the phone names and does not have do not keep it reading", async () => {
    await index([entry("a.md")]);
    await readUnread(store, "private", WS, () => false);
    expect(await asked({ unread: 5 })).toEqual([["a.md", null]]);
  });
});
