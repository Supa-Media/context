import { describe, expect, jest, test } from "@jest/globals";
jest.mock("../features/offline/mirrorStore", () => ({
  mirrorSupported: () => false,
  openMirrorStore: async () => null,
}));

import { getNote, putNote } from "../features/offline/cache";
import { editorReducer, emptyEditor, isManifestReadOnly } from "../features/console/files/editor";
import { memoryStore } from "../features/offline/memory";
import { emptyOutbox } from "../features/offline/outbox";
import { buildOfflineNotesApi, type OfflineNotesInputs } from "../features/offline/offlineNotes/api";
import type { OpenNote } from "../features/console/files/types";

/**
 * The browser copy of an opened note (`app.browser-copy`, SUPA-272 option C): a browser tab has no mirror, so the
 * note it opened last is the copy. It is read-only (guard 1), only with the flag on, and gone on a refusal.
 */

const note: OpenNote = {
  path: "projects/a.md",
  text: "saved words",
  etag: "e1",
  visibility: "private",
  inherited: "private",
  exception: false,
  readOnly: false,
};

function inputs(overrides: Partial<OfflineNotesInputs>): OfflineNotesInputs {
  return {
    workspaceId: "w1",
    scope: "private",
    store: memoryStore(),
    ready: true,
    reachability: "online",
    outbox: emptyOutbox("w1"),
    lastDrain: null,
    mine: () => true,
    commit: jest.fn<() => void>(),
    drain: jest.fn<() => void>(),
    rememberSent: jest.fn<() => void>(),
    undoTo: jest.fn() as never,
    epochRef: { current: 1 },
    outboxRef: { current: emptyOutbox("w1") },
    draining: { current: false },
    draftPending: { current: null },
    draftTimer: { current: null },
    ...overrides,
  };
}

describe("the browser copy of an opened note", () => {
  test("with the flag on, the saved note comes back read-only, even if it was editable when saved", async () => {
    const store = memoryStore();
    await putNote(store, "private", "w1", note, Date.now());
    const api = buildOfflineNotesApi(inputs({ store, browserCopy: true }));
    const copy = await api.instantCopy("projects/a.md");
    expect(api.browserCopy).toBe(true);
    expect(copy?.value.text).toBe("saved words");
    expect(copy?.value.readOnly).toBe(true);
  });

  test("with the flag off, a browser tab shows no early copy, as before", async () => {
    const store = memoryStore();
    await putNote(store, "private", "w1", note, Date.now());
    const api = buildOfflineNotesApi(inputs({ store }));
    expect(api.browserCopy).toBe(false);
    expect(await api.instantCopy("projects/a.md")).toBeNull();
  });

  test("a note never opened here has no copy, and an unknown clearance has none either", async () => {
    const store = memoryStore();
    await putNote(store, "private", "w1", note, Date.now());
    expect(await buildOfflineNotesApi(inputs({ store, browserCopy: true })).instantCopy("projects/b.md")).toBeNull();
    expect(await buildOfflineNotesApi(inputs({ store, browserCopy: true, scope: null })).instantCopy("projects/a.md")).toBeNull();
  });

  test("forgetting the note (a refusal) removes the copy", async () => {
    const store = memoryStore();
    await putNote(store, "private", "w1", note, Date.now());
    const api = buildOfflineNotesApi(inputs({ store, browserCopy: true }));
    api.forgetNote("projects/a.md");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await api.instantCopy("projects/a.md")).toBeNull();
  });
});

describe("the held copy on the page", () => {
  test("is read-only without being explained as privacy.md, and the current version lifts both", async () => {
    const store = memoryStore();
    await putNote(store, "private", "w1", note, Date.now());
    const copy = await buildOfflineNotesApi(inputs({ store, browserCopy: true })).instantCopy("projects/a.md");
    expect(copy?.value.heldCopy).toBe(true);
    const shown = editorReducer(emptyEditor, { type: "opened", note: copy!.value, fromCache: true, checking: true });
    expect(shown.readOnly).toBe(true);
    expect(shown.heldCopy).toBe(true);
    expect(isManifestReadOnly(shown)).toBe(false);
    const current = editorReducer(shown, { type: "reloaded", note: { ...note, text: "current words" } });
    expect(current.readOnly).toBe(false);
    expect(current.heldCopy).toBeUndefined();
  });

  test("privacy.md still gets its explanation", () => {
    const manifest = editorReducer(emptyEditor, { type: "opened", note: { ...note, path: "privacy.md", readOnly: true } });
    expect(isManifestReadOnly(manifest)).toBe(true);
  });

  test("the saved copy itself is never stored as held", async () => {
    const store = memoryStore();
    await putNote(store, "private", "w1", note, Date.now());
    const kept = await getNote(store, "private", "w1", "projects/a.md");
    expect(kept?.value.heldCopy).toBeUndefined();
    expect(kept?.value.readOnly).toBe(false);
  });
});
