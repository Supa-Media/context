/**
 * @jest-environment jsdom
 */

// The phone's editor draws everybody else's caret and says where its own is (Dev2, 2026-12-31).
import { expect, test } from "@jest/globals";
import type { PresenceMember } from "../../features/console/presence/protocol";
import { cursorPosition } from "../../features/console/presence/sync";
import { wireCarets } from "../../features/console/files/webview/carets";
import { PROTOCOL_VERSION, Y, connect } from "./fixtures";

function shared(text: string) {
  const doc = new Y.Doc();
  doc.getText("note").insert(0, text);
  const update = Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
  const ben = (offset: number): PresenceMember => {
    const at = cursorPosition(doc.getText("note"), offset);
    return { id: "ben", name: "@ben", color: "#ff0000", anchor: at, head: at, canWrite: true, isAgent: false, isYou: false };
  };
  return { update, ben };
}

test("another person's caret is drawn where they are, moves with them, and goes when they leave", async () => {
  const { update, ben } = shared("one two three");
  const w = connect({ doc: "", editable: true });
  const drawn = () => [...w.view.dom.querySelectorAll(".cm-presence-caret")].map((caret) => [caret.textContent, w.view.posAtDOM(caret)]);
  // The roster can be here before the note is.
  w.host.setCarets([ben(3)]);
  expect(drawn()).toEqual([]);
  w.host.setCrdtMode(true);
  w.host.setCrdtSnapshot({ documentId: "d1", update });
  expect(drawn()).toEqual([["@ben", 3]]);
  await Promise.resolve();
  expect(w.view.dom.querySelector(".cm-presence-label-compact")).not.toBeNull();
  w.host.setCarets([ben(7)]);
  expect(drawn()).toEqual([["@ben", 7]]);
  // A web view that starts over is told again.
  w.fromWebView(JSON.stringify({ v: PROTOCOL_VERSION, type: "ready" }));
  expect(drawn()).toEqual([["@ben", 7]]);
  w.host.setCarets([]);
  expect(drawn()).toEqual([]);
  w.destroy();
});

test("this person's own selection reaches the room", () => {
  const said: number[][] = [];
  const { update } = shared("one two three");
  const w = connect({ doc: "", editable: true }, { onSelection: (anchor, head) => said.push([anchor, head]) });
  w.host.setCrdtMode(true);
  w.host.setCrdtSnapshot({ documentId: "d1", update });
  w.view.dispatch({ selection: { anchor: 4, head: 7 } });
  expect(said.at(-1)).toEqual([4, 7]);
  const before = said.length;
  w.fromWebView(JSON.stringify({ v: PROTOCOL_VERSION, type: "selection", anchor: "4", head: null }));
  expect(said).toHaveLength(before);
  w.destroy();
});

test("a roster is checked before it is drawn", () => {
  expect(wireCarets("no")).toEqual([]);
  expect(wireCarets([null, { id: "a" }, { id: "b", name: "@b", color: 5, head: {} }])).toEqual([
    { id: "b", name: "@b", color: null, anchor: null, head: null, canWrite: false, isAgent: false, isYou: false },
  ]);
});
