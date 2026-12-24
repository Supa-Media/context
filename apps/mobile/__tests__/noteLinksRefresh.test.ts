/**
 * @jest-environment jsdom
 */

/**
 * A note list that lands after the note redraws the note's links.
 *
 * The list is not in the document. Before `refreshNoteLinks`, a `[[name]]`
 * drawn before the list arrived stayed dimmed as a note that does not exist
 * until somebody scrolled or typed, and the empty transaction the phone's
 * editor sent as a nudge changed nothing.
 *
 * Sabotage: dropping the effect from the plugin's `update` fails "the list
 * landing draws the link".
 */
import { afterEach, describe, expect, test } from "@jest/globals";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { noteLinks, refreshNoteLinks, type NoteLinkRef } from "../features/console/files/noteLinks";

let view: EditorView | null = null;
afterEach(() => {
  view?.destroy();
  view = null;
});

function mount(ref: NoteLinkRef): EditorView {
  const parent = document.createElement("div");
  document.body.append(parent);
  view = new EditorView({
    parent,
    state: EditorState.create({ doc: "See [[weekly-review]] for more.", extensions: [noteLinks(ref)] }),
  });
  return view;
}

const drawn = (editor: EditorView) => ({
  link: editor.dom.querySelectorAll(".cm-note-link").length,
  missing: editor.dom.querySelectorAll(".cm-note-link-unresolved").length,
});

describe("links and a note list that arrives late", () => {
  test("the list landing draws the link", () => {
    const ref: NoteLinkRef = { current: { path: "home.md", paths: [], onOpen: () => {} } };
    const editor = mount(ref);
    expect(drawn(editor)).toEqual({ link: 0, missing: 1 });

    ref.current = { ...ref.current, paths: ["areas/weekly-review.md"] };
    editor.dispatch({ effects: refreshNoteLinks.of(null) });
    expect(drawn(editor)).toEqual({ link: 1, missing: 0 });
  });

  test("a transaction that says nothing about the list leaves the links as drawn", () => {
    const ref: NoteLinkRef = { current: { path: "home.md", paths: [], onOpen: () => {} } };
    const editor = mount(ref);
    ref.current = { ...ref.current, paths: ["areas/weekly-review.md"] };
    editor.dispatch({});
    expect(drawn(editor)).toEqual({ link: 0, missing: 1 });
  });
});
