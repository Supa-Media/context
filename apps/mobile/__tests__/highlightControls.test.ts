/**
 * @jest-environment jsdom
 */

/**
 * Highlight as a control (SUPA-341): `==words==` from the phone's bar, the
 * right-click menu and ⌘⇧H, on and off again, and none of it where the
 * new controls are off (`noteUx.ts`).
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

import { describeBinding } from "../features/design/keymap";
import { editorExtensions } from "../features/console/files/editorSetup";
import { editorMenuItems } from "../features/console/files/editorMenu";
import { MARKERS, toggleWrap } from "../features/console/files/markdownFormat";
import { NoteAccessory } from "../features/console/files/NoteAccessory";
import type { EditorControls } from "../features/console/files/LiveEditor";
import { noteUxOn, setNoteUx } from "../features/console/files/noteUx";
import { hostExtras } from "../features/console/files/webview/host/extras";
import type { ToGuest } from "../features/console/files/webview/protocol";
import { connect } from "./webviewBridge/fixtures";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
  setNoteUx(false);
  document.body.replaceChildren();
});

function mount(doc: string, from: number, to = from, editable = true): EditorView {
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: { anchor: from, head: to },
      extensions: editorExtensions({
        editable,
        editableCompartment: new Compartment(),
        handlers: { current: { onChange: () => {}, onSave: () => {} } },
      }),
    }),
    parent: document.body,
  });
  cleanups.push(() => view.destroy());
  return view;
}

const MAC = /Mac|iP(hone|[oa]d)/.test((navigator as { platform?: string }).platform ?? "");

/** ⌘⇧H; whether the editor took it from the browser. */
function chord(view: EditorView): boolean {
  const event = new KeyboardEvent("keydown", {
    key: "H",
    // CodeMirror reads a shifted letter through its key code, which every browser sends.
    keyCode: 72,
    shiftKey: true,
    metaKey: MAC,
    ctrlKey: !MAC,
    bubbles: true,
    cancelable: true,
  });
  view.contentDOM.dispatchEvent(event);
  return event.defaultPrevented;
}

const toggle = (view: EditorView) => toggleWrap(view, MARKERS.highlight.before, MARKERS.highlight.after);

describe("the toggle", () => {
  test("wraps the words, and a second press takes the marks off", () => {
    const view = mount("some words here", 5, 10);
    toggle(view);
    expect(view.state.doc.toString()).toBe("some ==words== here");
    toggle(view);
    expect(view.state.doc.toString()).toBe("some words here");
  });

  test("a caret anywhere in a highlight takes the whole highlight off", () => {
    const view = mount("some ==two words== here", 13);
    toggle(view);
    expect(view.state.doc.toString()).toBe("some two words here");
  });
});

describe("the chord", () => {
  test("off, the key is the browser's and the note is untouched", () => {
    const view = mount("some words here", 5, 10);
    expect(chord(view)).toBe(false);
    expect(view.state.doc.toString()).toBe("some words here");
  });

  test("on, it highlights and takes it back", () => {
    setNoteUx(true);
    const view = mount("some words here", 5, 10);
    expect(chord(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("some ==words== here");
    chord(view);
    expect(view.state.doc.toString()).toBe("some words here");
  });

  test("on, a read-only note writes nothing and does not leave the page", () => {
    setNoteUx(true);
    const view = mount("some words here", 5, 10, false);
    expect(chord(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("some words here");
  });
});

describe("the right-click menu", () => {
  const row = (canHighlight: boolean, canEdit = true) =>
    editorMenuItems({ canEdit, hasSelection: true, apple: true, canHighlight }).find((item) => item.id === "highlight");

  test("offers it with the chord the keymap has, only while it is on and the note can be written", () => {
    expect(row(true)?.shortcut).toBe(describeBinding("highlight", true));
    expect(row(true)?.shortcut).toBe("⌘⇧H");
    expect(row(false)).toBeUndefined();
    expect(row(true, false)).toBeUndefined();
  });
});

describe("the phone's bar", () => {
  function bar(highlight: boolean, selected: boolean) {
    const wrap = jest.fn();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    cleanups.push(() => act(() => root.unmount()));
    act(() =>
      root.render(
        createElement(NoteAccessory, {
          controls: () => ({ wrap }) as unknown as EditorControls,
          active: { style: "body", list: null, selected },
          highlight,
        }),
      ),
    );
    const find = (id: string) => container.querySelector<HTMLElement>(`[data-testid="note-accessory-${id}"]`);
    return { wrap, find };
  }

  test("over a selection, it joins bold, italic and underline and pushes none of them off", () => {
    const { wrap, find } = bar(true, true);
    for (const id of ["bold", "italic", "underline", "format", "dismiss"]) expect(find(id)).not.toBeNull();
    act(() => find("highlight")!.click());
    expect(wrap).toHaveBeenCalledWith("==", "==");
  });

  test("with nothing selected it is behind Aa, and off it is nowhere", () => {
    const on = bar(true, false);
    expect(on.find("highlight")).toBeNull();
    act(() => on.find("format")!.click());
    expect(on.find("highlight")).not.toBeNull();

    const off = bar(false, true);
    act(() => off.find("format")!.click());
    expect(off.find("highlight")).toBeNull();
  });
});

describe("the iOS editor hears the flag over the bridge", () => {
  test("the host says it when it changes, and again to a page that starts over", () => {
    const sent: ToGuest[] = [];
    const extras = hostExtras((message) => sent.push(message), {});
    const said = () => sent.filter((message) => message.type === "note-ux").map((message) => (message as { on: boolean }).on);
    extras.setNoteUx(false);
    extras.resend((message) => sent.push(message));
    expect(said()).toEqual([]);
    extras.setNoteUx(true);
    extras.resend((message) => sent.push(message));
    extras.setNoteUx(false);
    expect(said()).toEqual([true, true, false]);
  });

  test("the guest turns it on and off", () => {
    const wired = connect({ doc: "some words here", editable: true });
    cleanups.push(() => wired.destroy());
    wired.host.setNoteUx(true);
    expect(noteUxOn()).toBe(true);
    wired.host.setNoteUx(false);
    expect(noteUxOn()).toBe(false);
  });
});
