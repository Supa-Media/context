/**
 * Back online (`offline/changes/sendChanges.ts`): what nobody else touched is saved, a field two people changed is
 * asked about, and nothing else in the note is touched.
 */
import { beforeEach, describe, expect, test } from "@jest/globals";
import { changeStore, type ChangeStore } from "../../features/offline/changes/changeStore";
import type { FieldValue, PropertyChange } from "../../features/offline/changes/propertyChanges";
import { sendChanges, type ChangeIO } from "../../features/offline/changes/sendChanges";
import { memoryStore } from "../../features/offline/memory";

interface Held { path: string; noteId: string; text: string; etag: string; readOnly?: boolean; encrypted?: boolean }
let notes: Map<string, Held>;
let store: ChangeStore;
let writes: string[];
let beforeWrite: ((note: Held) => void) | undefined;
let n = 0;

const put = (noteId: string, front: string, body = "Body of the note.\n", more: Partial<Held> = {}) =>
  notes.set(noteId, { path: `projects/${noteId}.md`, noteId, text: `---\n${front}\n---\n${body}`, etag: `v${(n += 1)}`, ...more });
const waiting = (noteId: string, key: string, was: FieldValue, value: FieldValue): Promise<PropertyChange[]> =>
  store.add({ id: `c${(n += 1)}`, noteId, path: `projects/${noteId}.md`, key, was, value, at: n });
const io: ChangeIO = {
  read: async (noteId) => { const note = notes.get(noteId); return note === undefined ? null : { ...note }; },
  write: async (path, text, etag, noteId) => {
    const note = notes.get(noteId)!;
    beforeWrite?.(note);
    if (note.etag !== etag) return "conflict";
    writes.push(path);
    notes.set(noteId, { ...note, text, etag: `v${(n += 1)}` });
    return "saved";
  },
};
beforeEach(() => {
  notes = new Map();
  store = changeStore(memoryStore(), "ws");
  writes = [];
  beforeWrite = undefined;
});

describe("sending what waited", () => {
  test("is saved, one write a note, and nothing else in the note moves", async () => {
    put("tea", "title: Tea # kept\nstatus: open\nowner: ada", "Words.\n\n---\nstatus: not this one\n");
    await waiting("tea", "status", "open", "done");
    await waiting("tea", "owner", "ada", null);
    expect(await sendChanges(store, io)).toEqual({ saved: 2, left: [], stopped: false });
    expect(writes).toEqual(["projects/tea.md"]);
    expect(notes.get("tea")!.text).toBe("---\ntitle: Tea # kept\nstatus: done\n---\nWords.\n\n---\nstatus: not this one\n");
    expect(await store.list()).toEqual([]);
  });

  test("somebody changed another field, or the words: both changes stand", async () => {
    put("tea", "status: open\nowner: grace", "New words by somebody else.\n");
    await waiting("tea", "status", "open", "done");
    expect((await sendChanges(store, io)).saved).toBe(1);
    expect(notes.get("tea")!.text).toBe("---\nstatus: done\nowner: grace\n---\nNew words by somebody else.\n");
  });

  // Sabotage: write anyway and the teammate's "parked" is gone with nobody told.
  test("somebody changed the same field: theirs stays, mine is kept, and the person is asked", async () => {
    put("tea", "status: parked\nowner: ada");
    await waiting("tea", "status", "open", "done");
    await waiting("tea", "owner", "ada", "grace");
    const sent = await sendChanges(store, io);
    expect([sent.saved, sent.left.map((each) => [each.why, each.change.key, each.change.value, each.change.theirs])]).toEqual([1, [["asked", "status", "done", "parked"]]]);
    expect(notes.get("tea")!.text).toContain("status: parked\nowner: grace");
    expect((await store.list()).map((each) => [each.key, each.theirs])).toEqual([["status", "parked"]]);
    // And is not sent again behind the question.
    writes = [];
    await sendChanges(store, io);
    expect(writes).toEqual([]);
  });

  test("somebody already set the same value: nothing is written", async () => {
    put("tea", "status: done");
    await waiting("tea", "status", "open", "done");
    expect(await sendChanges(store, io)).toEqual({ saved: 1, left: [], stopped: false });
    expect([writes, await store.list()]).toEqual([[], []]);
  });

  test("a note that changed during the save is read again, and judged again", async () => {
    put("tea", "status: open");
    await waiting("tea", "status", "open", "done");
    beforeWrite = (note) => { beforeWrite = undefined; notes.set("tea", { ...note, text: "---\nstatus: parked\n---\n", etag: "moved" }); Object.assign(note, { etag: "moved" }); };
    expect((await sendChanges(store, io)).left.map((each) => each.why)).toEqual(["asked"]);
    expect(notes.get("tea")!.text).toContain("status: parked");
  });

  test("a note that never stops changing is left for the next time, not tried for ever", async () => {
    put("tea", "status: open");
    await waiting("tea", "status", "open", "done");
    let tries = 0;
    beforeWrite = (note) => { tries += 1; note.etag = `busy-${tries}`; };
    expect((await sendChanges(store, io)).saved).toBe(0);
    expect(tries).toBeLessThanOrEqual(5);
    expect(await store.list()).toHaveLength(1);
  });
});

describe("what can't be sent", () => {
  test("no signal stops it, and everything unsent still waits", async () => {
    for (const noteId of ["a", "b", "c"]) { put(noteId, "status: open"); await waiting(noteId, "status", "open", "done"); }
    let calls = 0;
    const line: ChangeIO = { ...io, write: async (...at) => { calls += 1; if (calls === 2) throw new Error("unreached"); return io.write(...at); } };
    expect(await sendChanges(store, line)).toEqual({ saved: 1, left: [], stopped: true });
    expect((await store.list()).map((each) => each.noteId)).toEqual(["b", "c"]);
    expect((await sendChanges(store, io)).saved).toBe(2);
  });

  // The save landed and its answer was lost: asking about one's own change would be nonsense.
  test("an answer that was lost is not a conflict with oneself", async () => {
    put("tea", "status: open");
    await waiting("tea", "status", "open", "done");
    const line: ChangeIO = { ...io, write: async (...at) => { await io.write(...at); throw new Error("lost"); } };
    expect((await sendChanges(store, line)).stopped).toBe(true);
    expect(await sendChanges(store, io)).toEqual({ saved: 1, left: [], stopped: false });
    expect(writes).toHaveLength(1);
  });

  test("a moved note is found by its ID, and another note at its old path is never written", async () => {
    put("tea", "status: open", undefined, { path: "archive/tea.md" });
    await waiting("tea", "status", "open", "done");
    await sendChanges(store, io);
    expect(writes).toEqual(["archive/tea.md"]);
    await waiting("milk", "status", "open", "done");
    put("other", "status: open", undefined, { path: "projects/milk.md" });
    const wrong: ChangeIO = { ...io, read: async () => ({ ...notes.get("other")! }) };
    expect((await sendChanges(store, wrong)).left.map((each) => each.why)).toEqual(["gone"]);
    expect(notes.get("other")!.text).toContain("status: open");
  });

  test("gone, read only or sealed: kept, and said", async () => {
    await waiting("gone", "status", "open", "done");
    put("seen", "status: open", undefined, { readOnly: true });
    await waiting("seen", "status", "open", "done");
    put("sealed", "status: open", undefined, { encrypted: true });
    await waiting("sealed", "status", "open", "done");
    expect((await sendChanges(store, io)).left.map((each) => [each.change.noteId, each.why])).toEqual([["gone", "gone"], ["seen", "refused"], ["sealed", "refused"]]);
    expect([writes, (await store.list()).length]).toEqual([[], 3]);
  });

  // Who may see a note is never a field to change from a list, offline or not (`packages/sdk/writable.js`).
  test("a field no list may change is refused, and the others still go", async () => {
    put("tea", "status: open");
    await waiting("tea", "visibility", null, "team");
    await waiting("tea", "status", "open", "done");
    const sent = await sendChanges(store, io);
    expect([sent.saved, sent.left.map((each) => [each.change.key, each.why])]).toEqual([1, [["visibility", "refused"]]]);
    expect(notes.get("tea")!.text).not.toContain("visibility");
  });
});
