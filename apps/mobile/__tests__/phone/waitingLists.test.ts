/**
 * Waiting changes in the lists (`offline/changes/waitingLists.ts`, `changeIO.ts`): without signal a change is kept and
 * drawn, with signal it goes out, and nobody's change is written over, this person's own included.
 */
import { beforeEach, describe, expect, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import type { ListNote } from "../../features/console/files/listBlock/model";
import type { OpenNote } from "../../features/console/files/types";
import { changeIO } from "../../features/offline/changes/changeIO";
import { changesWaiting, changeStore, workspacesWaiting, type ChangeStore } from "../../features/offline/changes/changeStore";
import { sendChanges } from "../../features/offline/changes/sendChanges";
import { sendWaiting, waitingLists } from "../../features/offline/changes/waitingLists";
import type { FolderListSource } from "../../features/console/files/listBlock/model";
import { memoryStore, type KeyValueStore } from "../../features/offline/memory";

interface Held { path: string; noteId: string; status: string | null; etag: number; readOnly?: boolean }
let workspace: string;
let server: Held[];
/** What the lists were last told, which can be behind the server. */
let listed: Held[];
let online: boolean;
let mine: boolean;
let direct: string[];
let wrote: string[];
let asked: number;
let kv: KeyValueStore;
let store: ChangeStore;
let hook: ((note: Held) => void | Promise<void>) | undefined;
let n = 0;

const textOf = (note: Held) => (note.status === null ? "---\nowner: ada\n---\nWords.\n" : `---\nstatus: ${note.status}\nowner: ada\n---\nWords.\n`);
const rowOf = (note: Held) => ({ path: note.path, noteId: note.noteId, etag: String(note.etag), properties: { owner: "ada", ...(note.status === null ? {} : { status: note.status }) } }) as unknown as ListNote;
const refuse = (code: string) => new ConvexError({ code, message: code });
const io = changeIO({
  readNote: async (path) => {
    if (!online) throw new Error("no line");
    const note = server.find((each) => each.path === path);
    if (note === undefined) throw refuse("FILE_NOT_FOUND");
    return { path, noteId: note.noteId, text: textOf(note), etag: String(note.etag), readOnly: note.readOnly === true } as OpenNote;
  },
  writeNote: async (path, text, etag, noteId) => {
    const note = server.find((each) => each.path === path)!;
    await hook?.(note);
    if (String(note.etag) !== etag || note.noteId !== noteId) throw refuse("CONFLICT");
    note.status = /^status: (.*)$/m.exec(text)?.[1] ?? null;
    note.etag += 1;
    wrote.push(`${path} ${note.status}`);
  },
  whereIs: async (noteId) => listed.find((each) => each.noteId === noteId)?.path ?? null,
});
const base = (): FolderListSource => ({
  load: async () => ({ notes: listed.map(rowOf), complete: true }),
  loadFront: async () => listed.map(rowOf),
  loadAbouts: async () => ({ notes: listed.map(rowOf), complete: true }),
  loadProjects: async () => listed.map(rowOf),
  queryNotes: async (input) => ({ kind: "noteQuery", nextCursor: null, rows: listed.map((each) => ({ noteId: each.noteId, path: each.path, properties: Object.fromEntries(Object.entries(rowOf(each).properties).filter(([key]) => input.select === undefined || input.select.includes(key))) as Record<string, string> })) }),
  setProperty: async (path, key, value) => { direct.push(`${path} ${key}=${value}`); if (!online) return "That note could not be opened."; const note = server.find((each) => each.path === path)!; note.status = value; note.etag += 1; return null; },
  setProperties: async (path) => { direct.push(path); return online ? null : "That note could not be opened."; },
});
const lists = (source = base()) => waitingLists(source, { workspaceId: workspace, store, online: () => online, mine: () => mine, send: () => { asked += 1; }, newId: () => `id${(n += 1)}` });
const shown = async (from = lists()) => (await from.load("projects", false))!.notes.map((each) => each.properties.status ?? null);
const send = () => sendWaiting(workspace, store, io);

beforeEach(() => {
  workspace = `ws${(n += 1)}`;
  server = [{ path: "projects/tea.md", noteId: "tea", status: "open", etag: 1 }, { path: "projects/milk.md", noteId: "milk", status: "open", etag: 1 }];
  listed = server.map((each) => ({ ...each }));
  online = false;
  mine = true;
  direct = [];
  wrote = [];
  asked = 0;
  hook = undefined;
  kv = memoryStore();
  store = changeStore(kv, workspace);
});

describe("without signal", () => {
  test("a change is accepted, and every kind of read draws it", async () => {
    const source = lists();
    expect(await source.setProperty!("projects/tea.md", "status", "done")).toBeNull();
    expect(direct).toEqual([]);
    expect(await shown(source)).toEqual(["done", "open"]);
    const all = [await source.loadFront!(["projects"]), (await source.loadAbouts!("projects"))!.notes, (await source.loadProjects!())!, (await source.queryNotes!({ folder: "projects" })).rows];
    expect(all.map((notes) => notes[0]!.properties.status)).toEqual(["done", "done", "done", "done"]);
    // A field nobody asked for isn't added to an answer.
    expect((await source.queryNotes!({ folder: "projects", select: ["owner"] })).rows[0]!.properties).toEqual({ owner: "ada" });
    expect(await store.list()).toMatchObject([{ noteId: "tea", path: "projects/tea.md", key: "status", was: "open", value: "done" }]);
  });

  test("it is still there in another list, and after the app was closed", async () => {
    await lists().setProperty!("projects/tea.md", "status", "done");
    expect(await shown()).toEqual(["done", "open"]);
  });

  test("the phone's own answers draw it too", async () => {
    const onDevice = { queryNotes: async (_input: { folder: string }) => ({ kind: "noteQuery", nextCursor: null, rows: listed.map(rowOf) }), loadFront: async () => listed.map(rowOf) };
    const source = lists({ ...base(), onDevice } as FolderListSource) as unknown as { setProperty: NonNullable<FolderListSource["setProperty"]>; onDevice: typeof onDevice };
    await source.setProperty("projects/tea.md", "status", "done");
    expect([(await source.onDevice.queryNotes({ folder: "projects" })).rows[0]!.properties.status, (await source.onDevice.loadFront())[0]!.properties.status]).toEqual(["done", "done"]);
  });

  test("several fields at once are all kept, a cleared one included", async () => {
    expect(await lists().setProperties!("projects/tea.md", [["status", null], ["tags", ["a", "b"]]])).toBeNull();
    expect((await store.list()).map((each) => [each.key, each.was, each.value])).toEqual([["status", "open", null], ["tags", null, ["a", "b"]]]);
    expect(await shown()).toEqual([null, "open"]);
  });

  test("what can't be kept is refused, as it is today", async () => {
    const source = lists();
    expect(await source.setProperty!("projects/new.md", "status", "done", { create: true })).toBe("That note could not be opened.");
    expect(await source.setProperty!("projects/none.md", "status", "done")).not.toBeNull();
    expect(await source.setProperty!("projects/tea.md", "status", "done", { noteId: "somebody-elses" })).not.toBeNull();
    expect(await source.setProperty!("projects/tea.md", "visibility", "team")).not.toBeNull();
    mine = false;
    expect(await source.setProperty!("projects/tea.md", "status", "done")).not.toBeNull();
    expect(await store.list()).toEqual([]);
  });

  test("the line going during a save keeps the change; a refusal with the line there doesn't", async () => {
    online = true;
    const going = { ...base(), setProperty: async () => { online = false; return "That note could not be opened."; } };
    expect(await lists(going).setProperty!("projects/tea.md", "status", "done")).toBeNull();
    expect(await store.list()).toHaveLength(1);
    online = true;
    expect(await lists({ ...base(), setProperty: async () => "You can read that note but not change it." }).setProperty!("projects/milk.md", "status", "done")).toBe("You can read that note but not change it.");
    expect(await store.list()).toHaveLength(1);
  });

  test("every open list is told", async () => {
    let told = 0;
    const stop = lists().subscribe!(() => { told += 1; });
    await lists().setProperty!("projects/tea.md", "status", "done");
    expect(told).toBe(1);
    stop();
    await lists().setProperty!("projects/tea.md", "status", "parked");
    expect(told).toBe(1);
  });
});

describe("with signal again", () => {
  test("it is sent, and a list that is a moment behind doesn't show the old value", async () => {
    await lists().setProperty!("projects/tea.md", "status", "done");
    online = true;
    expect(await send()).toEqual({ saved: 1, left: [], stopped: false });
    expect([wrote, await store.list()]).toEqual([["projects/tea.md done"], []]);
    // `listed` still says "open": it was read before the save.
    expect(await shown()).toEqual(["done", "open"]);
    // Somebody else's newer value is never hidden by that.
    listed[0]!.status = "parked";
    expect(await shown()).toEqual(["parked", "open"]);
  });

  test("with nothing waiting, a change is saved as it always was", async () => {
    online = true;
    expect(await lists().setProperty!("projects/tea.md", "status", "done")).toBeNull();
    expect([direct, await store.list(), asked]).toEqual([["projects/tea.md status=done"], [], 0]);
  });

  test("a field that still waits is changed in its place, and a send is asked for", async () => {
    await lists().setProperty!("projects/tea.md", "status", "done");
    online = true;
    await lists().setProperty!("projects/tea.md", "status", "parked");
    expect([direct, asked]).toEqual([[], 1]);
    await send();
    expect(wrote).toEqual(["projects/tea.md parked"]);
  });

  test("somebody else changed it: theirs stays and is shown, mine is kept to ask about", async () => {
    await lists().setProperty!("projects/tea.md", "status", "done");
    server[0]!.status = "parked"; server[0]!.etag += 1; listed[0]!.status = "parked";
    online = true;
    expect((await send()).left.map((each) => each.why)).toEqual(["asked"]);
    expect([wrote, await shown(), await changesWaiting(kv)]).toEqual([[], ["parked", "open"], { pending: 0, conflicted: 1 }]);
  });

  test("two sends at once are one", async () => {
    await lists().setProperty!("projects/tea.md", "status", "done");
    online = true;
    await Promise.all([send(), send()]);
    expect(wrote).toEqual(["projects/tea.md done"]);
  });
});

describe("no conflict with oneself", () => {
  // Sabotage: forget what was tried and the second send asks about this person's own "done".
  test("changed again while the first value was being sent", async () => {
    await lists().setProperty!("projects/tea.md", "status", "done");
    online = true;
    hook = async () => { hook = undefined; await lists().setProperty!("projects/tea.md", "status", "parked"); };
    await sendChanges(store, io);
    expect((await sendChanges(store, io)).left).toEqual([]);
    expect([wrote, await store.list()]).toEqual([["projects/tea.md done", "projects/tea.md parked"], []]);
  });

  test("the answer was lost, and the field was put back to what it said first", async () => {
    await lists().setProperty!("projects/tea.md", "status", "done");
    online = true;
    const lost = { ...io, write: async (...at: Parameters<typeof io.write>) => { await io.write(...at); throw new Error("lost"); } };
    expect((await sendChanges(store, lost)).stopped).toBe(true);
    online = false;
    await lists().setProperty!("projects/tea.md", "status", "open");
    online = true;
    expect((await send()).left).toEqual([]);
    expect(server[0]!.status).toBe("open");
  });
});

describe("which note, and which refusals pass", () => {
  test("a moved note is found where the phone last saw it, and another note at the old path is left alone", async () => {
    await lists().setProperty!("projects/tea.md", "status", "done");
    server[0]!.path = "archive/tea.md"; listed[0]!.path = "archive/tea.md";
    server.push({ path: "projects/tea.md", noteId: "new", status: "open", etag: 1 });
    online = true;
    await send();
    expect(wrote).toEqual(["archive/tea.md done"]);
  });

  test("one note that refuses doesn't hold up the next", async () => {
    await lists().setProperty!("projects/tea.md", "status", "done");
    await lists().setProperty!("projects/milk.md", "status", "done");
    hook = (note) => { if (note.noteId === "tea") throw refuse("SEAT_READ_ONLY"); };
    online = true;
    const sent = await send();
    expect([sent.saved, sent.stopped, sent.left.map((each) => each.why), wrote]).toEqual([1, false, ["refused"], ["projects/milk.md done"]]);
    expect(await store.list()).toHaveLength(1);
  });

  test("a server that can't answer now stops it, and everything waits", async () => {
    await lists().setProperty!("projects/tea.md", "status", "done");
    hook = () => { throw refuse("WRITE_BUDGET_EXCEEDED"); };
    online = true;
    expect(await send()).toEqual({ saved: 0, left: [], stopped: true });
    expect(await store.list()).toHaveLength(1);
  });
});

test("signing out counts what waits in every workspace", async () => {
  await lists().setProperty!("projects/tea.md", "status", "done");
  await changeStore(kv, "other").add({ id: "x", noteId: "a", path: "a.md", key: "status", was: "a", value: "b", theirs: "c", at: 1 });
  expect((await workspacesWaiting(kv)).sort()).toEqual(["other", workspace].sort());
  expect(await changesWaiting(kv)).toEqual({ pending: 1, conflicted: 1 });
});
