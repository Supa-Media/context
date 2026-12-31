/**
 * @jest-environment jsdom
 */

/*
  One person with a note open on two devices sees the other one's caret while
  it moves (Dev2, 2026-12-31), and never one left behind (Dev2, 2026-10-27).
*/
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import * as Y from "yjs";
import { OWN_CARET_MS, remoteCarets, setCaretDocument, setRemoteCarets } from "../../features/console/presence/remoteCarets";
import type { PresenceMember } from "../../features/console/presence/protocol";
import { cursorPosition } from "../../features/console/presence/sync";
import { member } from "./fixtures";

let view: EditorView;
let doc: Y.Doc;
beforeEach(() => {
  jest.useFakeTimers();
  doc = new Y.Doc();
  doc.getText("note").insert(0, "one two three");
  view = new EditorView({ parent: document.body, state: EditorState.create({ doc: "one two three", extensions: [remoteCarets()] }) });
  view.dispatch({ effects: setCaretDocument.of(doc) });
});
afterEach(() => {
  view.destroy();
  jest.useRealTimers();
});

const at = (offset: number, over: Partial<PresenceMember> = {}) =>
  member({ id: "phone", name: "@ana", isYou: true, anchor: cursorPosition(doc.getText("note"), offset), head: cursorPosition(doc.getText("note"), offset), ...over });
const show = (...members: PresenceMember[]) => view.dispatch({ effects: setRemoteCarets.of(members) });
const drawn = () => [...view.dom.querySelectorAll(".cm-presence-caret")].map((caret) => caret.textContent);

test("your other device's caret shows once it moves, as You, and goes when it has been still", () => {
  show(at(3));
  expect(drawn()).toEqual([]);
  show(at(5));
  expect(drawn()).toEqual(["You"]);
  jest.advanceTimersByTime(OWN_CARET_MS - 1_000);
  expect(drawn()).toHaveLength(1);
  show(at(6));
  jest.advanceTimersByTime(OWN_CARET_MS - 1_000);
  expect(drawn()).toHaveLength(1);
  jest.advanceTimersByTime(2_000);
  expect(drawn()).toEqual([]);
});

test("somebody else's caret is there from the first and stays", () => {
  show(at(3, { id: "ben", name: "@ben", isYou: false }));
  expect(drawn()).toEqual(["@ben"]);
  jest.advanceTimersByTime(OWN_CARET_MS * 2);
  expect(drawn()).toHaveLength(1);
});
