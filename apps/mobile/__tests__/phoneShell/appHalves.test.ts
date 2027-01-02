/**
 * @jest-environment jsdom
 */

/**
 * What the iPhone and Android apps need that a browser does not. The gesture thread and Android's touch dispatch are
 * not in a test run, so the layout they need is read from the source; what the editor's web view says is run.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "@jest/globals";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { sidewaysTouch } from "../../features/console/files/webview/sidewaysTouch";

const read = (path: string) => readFileSync(join(__dirname, "../../features/console", path), "utf8");

function note() {
  let held = 0;
  const parent = document.body.appendChild(document.createElement("div"));
  const view = new EditorView({ parent, state: EditorState.create({ doc: "Harbor refit\n", extensions: [sidewaysTouch(() => held++)] }) });
  const table = view.dom.appendChild(document.createElement("div"));
  Object.defineProperty(table, "clientWidth", { value: 300 });
  Object.defineProperty(table, "scrollWidth", { value: 900 });
  table.style.overflowX = "auto";
  const cell = table.appendChild(document.createElement("span"));
  const down = (on: Element) => on.dispatchEvent(new Event("touchstart", { bubbles: true }));
  return { view, cell, down, held: () => held };
}

describe("a sideways drag that is the note's own", () => {
  test("a finger on a wide table holds the page still, and one on the words does not", () => {
    const { view, cell, down, held } = note();
    down(view.dom);
    expect(held()).toBe(0);
    down(cell);
    expect(held()).toBe(1);
    view.destroy();
  });

  test("so does selecting some words, in the touch that selects them", () => {
    const { view, held } = note();
    window.getSelection()?.selectAllChildren(view.contentDOM);
    document.dispatchEvent(new Event("selectionchange"));
    expect(held()).toBeGreaterThan(0);
    window.getSelection()?.removeAllRanges();
    view.destroy();
  });

  test("an editor that has gone says nothing", () => {
    const { view, cell, down, held } = note();
    view.destroy();
    down(cell);
    expect(held()).toBe(0);
  });

  test("the app hears it, each new touch clears it, and both swipes ask", () => {
    expect(read("files/webview/host/bridge.ts")).toMatch(/case "sideways":\s*sink\.onSideways\?\.\(\);/);
    expect(read("files/LiveEditor.tsx")).toContain("onSideways: holdSwipe,");
    for (const half of ["phoneShell/DragTrack.tsx", "phoneShell/PushedPage.tsx"]) {
      expect(read(half)).toContain("swipeHold.value = false;");
      expect(read(half)).toMatch(/if \(claim === "scroll".*swipeHold\.value.*manager\.fail\(\);/);
    }
  });
});

describe("the drawers in the app", () => {
  test("are inside the moving track, because Android gives a view no touch that lands outside it", () => {
    const track = read("phoneShell/DragTrack.tsx");
    expect(track).toContain("{ left: -leftWidth, width: leftWidth + width + rightWidth }");
    expect(track).toContain("{ left: 0, width: leftWidth }");
    expect(track).toContain("{ left: leftWidth + width, width: rightWidth }");
  });

  test("Android's Back closes a drawer, Tex, You, a pick of notes and a chat before it leaves the app", () => {
    expect(read("phoneShell/PhoneShell.tsx")).toContain("useHardwareBack(drawer || over !== null || selecting,");
    expect(read("../../../../packages/mail/screens/app/MailApp.tsx")).toContain("useHardwareBack(inShell && ");
  });
});
