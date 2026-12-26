/**
 * @jest-environment jsdom
 */

/**
 * The caret is back in the note once the Link dialog is answered or closed
 * (SUPA-344), with the real editor and the real dialog. The dialog's focus
 * trap is what used to keep it, and jsdom does not run that trap as a browser
 * does, so each case also holds the cause: the dialog is off the page before
 * the editor hears the answer.
 *
 * SABOTAGE: calling `give` in `close` of `useLinkAsk.ts` instead of in the
 * effect fails both cases.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement, Fragment, useRef } from "react";
import { createRoot } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { EditorView } from "@codemirror/view";
import { LinkSheet } from "../features/console/files/LinkSheet";
import { LiveEditor } from "../features/console/files/LiveEditor.web";
import type { EditorControls } from "../features/console/files/liveEditorWeb/contract";
import { useLinkAsk } from "../features/console/files/noteEditor/useLinkAsk";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

const dialog = () => document.querySelector<HTMLInputElement>('[data-testid="link-sheet-field"]');
/** Whether the dialog was still up as the editor heard each answer. */
let heardUnderDialog: boolean[] = [];
/** The editor's controls, noting that at each answer. */
const listening = (api: EditorControls): EditorControls => ({
  ...api,
  applyLink: (link) => (heardUnderDialog.push(dialog() !== null), api.applyLink(link)),
  cancelLink: () => (heardUnderDialog.push(dialog() !== null), api.cancelLink()),
});

/** Presses the Link key of the bar: the editor saves the words and asks for the sheet. */
let ask: () => void;
function Note() {
  const controls = useRef<EditorControls | null>(null);
  const link = useLinkAsk(controls, "a.md");
  ask = () => controls.current!.insertLink(link.ask);
  return createElement(
    Fragment,
    null,
    createElement(LiveEditor, { value: "some words", editable: true, onChange: () => {}, onSave: () => {}, controls: (api: EditorControls | null) => void (controls.current = api && listening(api)) } as never),
    link.words === null ? null : createElement(LinkSheet, { words: link.words, paths: [], self: "a.md", onPick: link.pick, onCancel: link.cancel }),
  );
}

async function open() {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  cleanups.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  const initialMetrics = { frame: { x: 0, y: 0, width: 1440, height: 900 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
  await act(async () => root.render(createElement(SafeAreaProvider, { initialMetrics }, createElement(Note))));
  const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
  view.focus();
  view.dispatch({ selection: { anchor: 0, head: 4 } });
  await act(async () => ask());
  heardUnderDialog = [];
  const field = dialog()!;
  await act(async () => field.focus());
  expect(document.activeElement).toBe(field);
  return { view, field };
}
const press = (field: HTMLElement, key: string) =>
  act(async () => void field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));

describe("the caret after the Link dialog", () => {
  test("Escape puts it back in the note, on the same words", async () => {
    const { view, field } = await open();
    await press(field, "Escape");
    expect(heardUnderDialog).toEqual([false]);
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(view.contentDOM);
    expect([view.state.selection.main.from, view.state.selection.main.to]).toEqual([0, 4]);
    expect(view.state.doc.toString()).toBe("some words");
  });

  test("a link is written over the words, with the caret after it", async () => {
    const { view, field } = await open();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "https://example.com");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press(field, "Enter");
    expect(heardUnderDialog).toEqual([false]);
    expect(view.state.doc.toString()).toBe("[some](https://example.com) words");
    expect(document.activeElement).toBe(view.contentDOM);
    expect(view.state.selection.main.head).toBe("[some](https://example.com)".length);
  });
});
