/**
 * @jest-environment jsdom
 */
/**
 * A live room this page filled, then changed by somebody else, already holds the words typed here since the last
 * save: binding does not put them in again (Bug Basher's review of context#2059, SUPA-455).
 */
import { expect, test } from "@jest/globals";
import { Compartment, StateEffect } from "@codemirror/state";
import * as Y from "yjs";
import { mount, viewIn } from "./fixtures";
import { bindSharedDocument } from "../../features/console/files/liveEditorWeb/sharedBinding";

function bind(roomText: string, mine: string, saved: string) {
  const m = mount({ value: mine, editable: true, notePath: "a.md" });
  const view = viewIn(m.container);
  const collab = new Compartment();
  view.dispatch({ effects: StateEffect.appendConfig.of(collab.of([])) });
  const doc = new Y.Doc();
  const text = doc.getText("note");
  text.insert(0, roomText);
  bindSharedDocument({
    view: { current: view }, collab: { current: collab }, bound: { current: null }, bindIfWaiting: { current: null },
    latestValue: { current: mine }, settledRef: { current: true }, reported: { current: [mine] }, savedText: { current: saved },
    presence: { shared: { doc, text } } as never,
  });
  const after = { room: text.toString(), screen: view.state.doc.toString() };
  m.unmount();
  return after;
}

test.each([
  ["a peer changed one word", "alpha gamma\n\nmy sentence here"],
  ["a peer deleted one word", "alpha\n\nmy sentence here"],
  ["a peer added a line above", "intro\nalpha beta\n\nmy sentence here"],
  ["a peer added a word at the very start", "PEER alpha beta\n\nmy sentence here"],
])("room already has my unsaved words and %s", (_name, roomText) => {
  expect(bind(roomText, "alpha beta\n\nmy sentence here", "alpha beta\n\n")).toEqual({ room: roomText, screen: roomText });
});

test("a letter typed into a line the room has without it is still put in", () => {
  const after = bind("alpha gamma\n\nmy sentence here", "alpha beta\n\nmy sentence herec", "alpha beta\n\n");
  expect(after.room).toBe("alpha gamma\n\nmy sentence herec");
});

test("a line typed here that the room doesn't have is put in once, beside somebody else's change", () => {
  const after = bind("alpha gamma\n\n", "alpha beta\n\nmy sentence here", "alpha beta\n\n");
  expect(after.room).toBe("alpha gamma\n\nmy sentence here");
});

test("a word typed here that only shows up in somebody else's new line is still put in (Torvalds's review)", () => {
  const after = bind("# Trip\none two\nbread and butter", "# Trip\none two and", "# Trip\none two");
  expect(after.room).toBe("# Trip\none two and\nbread and butter");
  expect(after.screen).toBe(after.room);
});

test.each([
  ["two lines", "title\nx\n\none\ntwo", "title!\nx\n\none\ntwo"],
  ["three lines", "title\nx\n\none\ntwo\nthree", "title!\nx\n\none\ntwo\nthree"],
])("words typed over %s that the room already has go in once (Bug Basher's round 2)", (_name, mine, roomText) => {
  expect(bind(roomText, mine, "title\nx\n\n")).toEqual({ room: roomText, screen: roomText });
});

test("the room has the first of two typed lines, under a line somebody else changed: the second goes in once", () => {
  expect(bind("a!\none", "a\none\ntwo", "a\n").room).toBe("a!\none\ntwo");
});

test("the room already has my words with somebody else's word after them: they are not put in twice", () => {
  expect(bind("# Trip\ncall Sam now", "# Trip\ncall Sam ", "# Trip\ncall ")).toEqual({
    room: "# Trip\ncall Sam now",
    screen: "# Trip\ncall Sam now",
  });
});

test("the room already has my words and a peer changed an earlier word on their line (failures/data-integrity review of e5c247ba1)", () => {
  expect(bind("# Trip\nalpha gamma Sam\n", "# Trip\nalpha beta Sam\n", "# Trip\nalpha beta\n")).toEqual({
    room: "# Trip\nalpha gamma Sam\n",
    screen: "# Trip\nalpha gamma Sam\n",
  });
});
