import { describe, expect, test } from "@jest/globals";
import { editorReducer, emptyEditor, isUnsaved, type EditorState } from "../features/console/files/editor";
import type { OpenNote } from "../features/console/files/types";

/**
 * M10 (SUPA-343): what the editor knows about a note made on this screen.
 *
 * `isUnsaved` is whether the server has it, which decides whether there is a
 * live room to join; `madeHere` is whether it was made here, which outlasts the
 * first save and the rename its title gives it, so the page does not move
 * under somebody writing.
 *
 * SABOTAGE: dropping `madeHere` from `opened` or from `reloaded` fails "kept".
 */
const note = (path: string, etag: string, text = "# \n\n"): OpenNote => ({
  path, text, etag, visibility: "private", inherited: "private", exception: false, readOnly: false,
});
const made = (): EditorState => editorReducer(emptyEditor, { type: "opened", note: note("0-inbox/untitled.md", ""), unsent: true });

describe("a note made on this screen", () => {
  test("is on no server until its first save", () => {
    expect(isUnsaved(emptyEditor)).toBe(false);
    expect(isUnsaved(made())).toBe(true);
    expect(isUnsaved(editorReducer(made(), { type: "saveSucceeded", etag: "c2.a", conflictCheck: "conditional" }))).toBe(false);
    expect(isUnsaved(editorReducer(emptyEditor, { type: "opened", note: note("a.md", "c2.a") }))).toBe(false);
  });

  test("is kept as made here through its save, its rename and the reads after them", () => {
    let state = editorReducer(made(), { type: "saveSucceeded", etag: "c2.a", conflictCheck: "conditional" });
    expect(state.madeHere).toBe(true);
    state = editorReducer(state, { type: "renamed", from: "0-inbox/untitled.md", to: "0-inbox/Garden.md" });
    state = editorReducer(state, { type: "opened", note: note("0-inbox/Garden.md", "c2.b", "# Garden\n\n") });
    expect(state.madeHere).toBe(true);
    state = editorReducer(state, { type: "reloaded", note: note("0-inbox/Garden.md", "c2.c", "# Garden\n\n") });
    expect(state.madeHere).toBe(true);
  });

  test("and not once another note is open", () => {
    expect(editorReducer(made(), { type: "opened", note: note("b.md", "c2.b") }).madeHere).toBeUndefined();
    expect(editorReducer(made(), { type: "closed" }).madeHere).toBeUndefined();
  });
});
