import { describe, expect, jest, test } from "@jest/globals";
import { mirroredNote, serialiseIndex, emptyIndex, type MirrorEntry } from "../features/offline/mirror";
import { guardMirror, type RawMirrorStore, type StoredNote } from "../features/offline/mirrorStoreCore";

/**
 * Opening a note from a store that can answer for one note.
 *
 * The desktop app's store keeps a row a file, so the page asks it for the row
 * instead of reading the list of every note. What has to stay true: a row is
 * checked like any other entry, an answer about another note is never shown,
 * and a store that cannot answer costs time and not the note.
 *
 * Sabotage-checked: dropping the path comparison in `mirroredNote` fails "a
 * row for another note"; dropping its `catch` fails "falls back to the list".
 */

const entry: MirrorEntry = {
  path: "projects/a.md",
  etag: "e1",
  visibility: "team",
  inherited: "team",
  exception: false,
  readOnly: false,
  body: true,
  syncedAt: 5,
};

const nothing: RawMirrorStore = {
  kind: "memory",
  readIndex: async () => null,
  writeIndex: async () => {},
  readBody: async () => null,
  writeBody: async () => {},
  removeBody: async () => {},
  roots: async () => [],
  forgetWorkspace: async () => {},
  clearAll: async () => {},
};

function storeAnswering(readNote: () => Promise<StoredNote | null>) {
  const readIndex = jest.fn(async () => serialiseIndex({ ...emptyIndex(), entries: new Map([[entry.path, entry]]) }));
  const readBody = async () => JSON.stringify({ path: entry.path, etag: entry.etag, text: "from the list" });
  return { store: guardMirror({ ...nothing, readIndex, readBody, readNote }), readIndex };
}

const open = (store: ReturnType<typeof guardMirror>) => mirroredNote(store, "team", "w1", entry.path);

describe("a note opened from a store with its own index", () => {
  test("is read without the list", async () => {
    const { store, readIndex } = storeAnswering(async () => ({ entry: { ...entry }, text: "from the row" }));
    const note = await open(store);
    expect(note?.value.text).toBe("from the row");
    expect(note?.cachedAt).toBe(5);
    expect(readIndex).not.toHaveBeenCalled();
  });

  test("is absent when the store says so, and the list is not read to doubt it", async () => {
    const { store, readIndex } = storeAnswering(async () => null);
    expect(await open(store)).toBeNull();
    expect(readIndex).not.toHaveBeenCalled();
  });

  test("falls back to the list when the store does not answer", async () => {
    const { store } = storeAnswering(async () => Promise.reject(new Error("refused")));
    expect((await open(store))?.value.text).toBe("from the list");
  });

  test.each([
    ["a row for another note", { ...entry, path: "projects/b.md" }],
    ["a row with no clearance on it", { ...entry, visibility: "everyone" }],
    ["a row that is not one", null],
    ["a row that says its text is not here", { ...entry, body: false }],
  ])("%s is not shown", async (_name, row) => {
    const { store } = storeAnswering(async () => ({ entry: row, text: "SOMETHING ELSE" }));
    expect((await open(store))?.value.text).toBe("from the list");
  });

  test("does not wait behind a sync's write", async () => {
    const { store } = storeAnswering(async () => ({ entry: { ...entry }, text: "from the row" }));
    const stuck = guardMirror({
      ...nothing,
      readIndex: () => new Promise(() => {}),
      readNote: store.readNote,
    });
    void stuck.readIndex("team", "w1");
    expect((await open(stuck))?.value.text).toBe("from the row");
  });
});
