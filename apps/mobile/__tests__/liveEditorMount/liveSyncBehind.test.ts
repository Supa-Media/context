/**
 * @jest-environment jsdom
 */
import { expect, test } from "@jest/globals";
import { Compartment, StateEffect } from "@codemirror/state";
import * as Y from "yjs";
import { mount, viewIn } from "./fixtures";
import { bindSharedDocument } from "../../features/console/files/liveEditorWeb/sharedBinding";

test("live sync attaches one letter behind the editor", () => {
  const room = "# Trip\namber0 birch1 ";
  const m = mount({ value: room, editable: true, notePath: "inbox/trip.md" });
  const view = viewIn(m.container);
  const collab = new Compartment();
  view.dispatch({ effects: StateEffect.appendConfig.of(collab.of([])) });
  view.dispatch({ selection: { anchor: room.length }, userEvent: "select.pointer" });
  view.dispatch({ changes: { from: room.length, insert: "c" }, selection: { anchor: room.length + 1 }, userEvent: "input.type" });
  const doc = new Y.Doc();
  const text = doc.getText("note");
  text.insert(0, room);
  bindSharedDocument({
    view: { current: view }, collab: { current: collab }, bound: { current: null }, bindIfWaiting: { current: null },
    latestValue: { current: room }, settledRef: { current: true },
    presence: { shared: { doc, text }, collaboration: { ready: true } } as never,
  });
  const at = view.state.selection.main.head;
  view.dispatch({ changes: { from: at, insert: "edar2" }, selection: { anchor: at + 5 }, userEvent: "input.type" });
  expect(view.state.doc.toString()).toBe("# Trip\namber0 birch1 cedar2");
  m.unmount();
});
