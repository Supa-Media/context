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
import { CARET_LABEL_MS, OWN_CARET_MS, remoteCarets, setCaretDocument, setRemoteCarets } from "../../features/console/presence/remoteCarets";
import type { PresenceMember } from "../../features/console/presence/protocol";
import { cursorPosition } from "../../features/console/presence/sync";
import { initialPresenceState, presenceReducer } from "../../features/console/presence/session";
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

test("a parked device that reconnects is not one you are typing on", () => {
  show(at(5, { id: "again", anchor: null, head: null }));
  show(at(5, { id: "again" }));
  expect(drawn()).toEqual([]);
  show(at(6, { id: "again" }));
  expect(drawn()).toEqual(["You"]);
});

test("each of your devices goes in its own time", () => {
  show(at(3), at(4, { id: "tablet" }));
  show(at(5), at(4, { id: "tablet" }));
  jest.advanceTimersByTime(OWN_CARET_MS - 2_000);
  show(at(5), at(7, { id: "tablet" }));
  expect(drawn()).toHaveLength(2);
  jest.advanceTimersByTime(3_000);
  expect(drawn()).toHaveLength(1);
  jest.advanceTimersByTime(OWN_CARET_MS);
  expect(drawn()).toEqual([]);
});

test("a name fades on a note where nothing else happens", () => {
  show(at(3, { id: "ben", name: "@ben", isYou: false }));
  jest.advanceTimersByTime(CARET_LABEL_MS + 1_000);
  expect(drawn()).toEqual([""]);
});

/** What the room says when a member's caret is heard from again, in the same place or not. */
const heard = (who: PresenceMember, place: Pick<PresenceMember, "anchor" | "head">) =>
  presenceReducer({ ...initialPresenceState, phase: "live", you: "me", members: [who], notePath: "a.md" }, { type: "frame", notePath: "a.md", frame: { t: "cursor", id: who.id, ...place } }).members[0]!;

// A place names the letter after the caret, and typing goes in before it: the same place, key after key.
test.each([["in the middle", 8], ["at the end", 13]])("typing on %s is moving, though the place stays the same", (_where, offset) => {
  let you = at(offset);
  let ben = at(offset, { id: "ben", name: "@ben", isYou: false });
  show(you, ben);
  jest.advanceTimersByTime(CARET_LABEL_MS + 1_000);
  expect(drawn()).toEqual([""]);
  for (let key = 0; key < 20; key += 1) {
    you = heard(you, you);
    ben = heard(ben, ben);
    show(you, ben);
    jest.advanceTimersByTime(1_000);
    expect(drawn().sort()).toEqual(["@ben", "You"]);
  }
  jest.advanceTimersByTime(OWN_CARET_MS);
  expect(drawn()).toEqual([""]);
});
