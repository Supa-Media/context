/** The parts under `unsentTypingReopen.test.ts`: finding a note's kept words, and never typing over ones not on screen (SUPA-368). */
import { describe, expect, test } from "@jest/globals";
import { createSharedDoc } from "../features/console/presence/sharedDoc";
import { keptTypingIn, type Persisted } from "../features/console/collaboration/record";
import { legacyDraftFor } from "../features/console/collaboration/legacyDraft";
import { mergeTyping, UnseenWords } from "../features/console/collaboration/unseenWords";
import { withKeptWords, seedEtagFor } from "../features/console/files/fileBrowser/keptWords";
import { editorReducer, emptyEditor } from "../features/console/files/editor";
import type { OpenNote } from "../features/console/files/types";

const ETAG = "c2.doc-1.r1";
const NOTE: OpenNote = { path: "a.md", text: "base", etag: ETAG, visibility: "private", inherited: "private", exception: false, readOnly: false };
const KEPT = { text: "base words", etag: ETAG };
const record = (more: Partial<Persisted>) => JSON.stringify({ version: 1, documentId: "doc-1", etag: ETAG, snapshot: "", pending: [], ...more });

describe("the words a record holds", () => {
  test("an offline draft, or updates not confirmed yet", () => {
    expect(keptTypingIn(record({ recovery: { baseline: "base", desired: "base words", baseEtag: ETAG, offline: true } }))).toEqual(KEPT);
    const doc = createSharedDoc({});
    doc.doc.transact(() => doc.text.insert(0, "base words"), "local");
    expect(keptTypingIn(record({ snapshot: doc.snapshot(), pending: [{ id: "1", update: "x" }] }))).toEqual(KEPT);
    expect(keptTypingIn(record({ snapshot: doc.snapshot() }))).toBeNull();
  });
  test("nothing from a missing or broken record, or words with no shared version", () => {
    for (const raw of [null, "", "{", "{}", record({ recovery: { baseline: "", desired: "x", baseEtag: "raw" } })]) expect(keptTypingIn(raw)).toBeNull();
  });
});

describe("typing over kept words", () => {
  test("both edits survive a merge, in the order they were typed", () => {
    expect(mergeTyping("base ", "base FIRST ", "base SECOND").text).toBe("base FIRST SECOND");
  });
  test("words on screen are edited, and deleted, as typed", () => {
    const unseen = new UnseenWords();
    expect(unseen.over("base words", "base words", "base wor")).toBe("base wor");
    // The screen lags a render behind: this editor's own typing is still its own.
    expect(unseen.over("base wor", "base words", "base wo")).toBe("base wo");
  });
  test("typing that already holds every kept word is taken as it is", () => {
    expect(new UnseenWords().over("base words", "base", "base words!")).toBe("base words!");
  });
  test("words not on screen are kept through every keystroke until the merged text is drawn", () => {
    const unseen = new UnseenWords();
    expect(unseen.over("base FIRST ", "base ", "base S")).toBe("base FIRST S");
    expect(unseen.over("base FIRST S", "base ", "base SE")).toBe("base FIRST SE");
    expect(unseen.over("base FIRST SE", "base FIRST SE", "base FIRST SEC")).toBe("base FIRST SEC");
    expect(unseen.over("base FIRST SEC", "base FIRST SE", "base FIRST SECO")).toBe("base FIRST SECO");
  });
});

describe("putting them back", () => {
  test("never on an encrypted or read-only note, but on a held copy", () => {
    for (const note of [{ ...NOTE, encrypted: true }, { ...NOTE, readOnly: true }]) expect(withKeptWords(note, KEPT)).toEqual({ note });
    expect(withKeptWords({ ...NOTE, readOnly: true, heldCopy: true }, KEPT).restored?.text).toBe("base words");
  });
  test("a note read without its shared version opens at the record's", () => {
    expect(withKeptWords({ ...NOTE, etag: "stored-1" }, KEPT).note.etag).toBe(ETAG);
    expect(withKeptWords({ ...NOTE, etag: "stored-1" }, null).note.etag).toBe("stored-1");
  });
  test("they are the record's to send, never a second copy from the editor", () => {
    const { note, restored } = withKeptWords(NOTE, KEPT);
    expect(legacyDraftFor(editorReducer(emptyEditor, { type: "opened", note, restored }))).toBeUndefined();
  });
  test("the seed version of a kept draft is its stored base, not the note's newer read", () => {
    const { note, restored } = withKeptWords({ ...NOTE, text: "newer", etag: "c2.doc-1.r9" }, KEPT);
    const editor = editorReducer(emptyEditor, { type: "opened", note, restored });
    expect(editor.etag).toBe("c2.doc-1.r9");
    expect(seedEtagFor(editor)).toBe(ETAG);
  });
  test("a version arriving behind a held copy goes in under them; a locked one takes the screen", () => {
    const { note, restored } = withKeptWords({ ...NOTE, readOnly: true, heldCopy: true }, KEPT);
    const held = editorReducer(emptyEditor, { type: "opened", note, restored, fromCache: true, checking: true });
    const now = { ...NOTE, text: "newer", etag: "c2.doc-1.r2" };
    expect(editorReducer(held, { type: "arrived", note: now })).toMatchObject({ draft: "base words", baseline: "newer", etag: now.etag, status: "dirty", readOnly: false });
    expect(editorReducer(held, { type: "arrived", note: now }).heldCopy).toBeUndefined();
    expect(editorReducer(held, { type: "arrived", note: { ...now, text: "sealed", encrypted: true, readOnly: true } })).toMatchObject({ draft: "sealed", status: "clean" });
  });
});
