/**
 * @jest-environment jsdom
 */

/**
 * A comment on a sheet's cell, asked for from Agent Mail (`files/comments/wantedThread.ts`), opens on its cell: once,
 * only in its own sheet, in place of another ask's comment already open there, and never over somebody who has gone on
 * to press, scroll or type. Where the grid scrolls to is a real browser's to show (`e2e/webkit/agentMailPage.spec.ts`).
 *
 * jsdom lays nothing out, so the grid is told a width here: it opens nothing before it knows its own.
 */

import { afterEach, beforeAll, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 900 });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 600 });
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    constructor(private readonly told: (entries: { target: Element }[]) => void) {}
    observe(target: Element) {
      setTimeout(() => this.told([{ target }]), 0);
    }
    unobserve() {}
    disconnect() {}
  };
});

import { wantThreadIn } from "../features/console/files/comments/wantedThread";
import { addCellThread } from "../features/console/files/sheet/cellNotes";
import { SheetView } from "../features/console/files/sheet/SheetView";

const written = (text: string, at: { row: number; column: string }, words: string) => {
  const added = addCellThread(text, at, "@ada", words);
  if ("error" in added) throw new Error(added.error);
  return added;
};
const A = written("name,amount:usd\nNetflix,$15\nGym,40\n", { row: 1, column: "amount" }, "Is this still right?");
const B = written(A.text, { row: 0, column: "name" }, "Do we need both?");
const TEXT = B.text;

let unmount = () => {};
afterEach(() => {
  unmount();
  document.body.innerHTML = "";
  // Nothing left waiting for the next test.
  wantThreadIn("none.csv", "none");
});

function mount(text = TEXT) {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const draw = (next: string) => act(() => root.render(createElement(SheetView, { path: "subs.csv", text: next, readOnly: false, onChangeText: () => {} })));
  draw(text);
  unmount = () => act(() => root.unmount());
  return { draw };
}
/** A few short waits: React draws what happened in one only as it ends. */
const settle = async () => {
  for (let i = 0; i < 6; i += 1) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 40))));
};
const shown = () => document.body.textContent ?? "";

describe("a comment asked for from Agent Mail", () => {
  test("opens on its cell, once, and only in its own sheet", async () => {
    wantThreadIn("other.csv", A.thread);
    mount();
    await settle();
    expect(shown()).not.toContain("Is this still right?");
    unmount();
    wantThreadIn("subs.csv", A.thread);
    mount();
    await settle();
    expect(shown()).toContain("Is this still right?");
    expect(shown()).toContain("amount · row 2");
    unmount();
    mount();
    await settle();
    expect(shown()).not.toContain("Is this still right?");
  });

  test("a second ask on the open sheet opens its own comment, and a later edit moves nothing", async () => {
    wantThreadIn("subs.csv", A.thread);
    const { draw } = mount();
    await settle();
    expect(shown()).toContain("Is this still right?");
    const scrolled = jest.fn();
    (HTMLElement.prototype as { scrollIntoView: unknown }).scrollIntoView = scrolled;
    act(() => wantThreadIn("subs.csv", B.thread));
    // The first ask's comment is gone at once: a reply can't land on it.
    expect(shown()).not.toContain("Is this still right?");
    await settle();
    expect(shown()).toContain("Do we need both?");
    expect(shown()).toContain("name · row 1");
    expect(scrolled).toHaveBeenCalledTimes(1);
    draw(TEXT.replace("Gym", "Pool"));
    await settle();
    expect(shown()).toContain("Do we need both?");
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  test.each(["pointerdown", "wheel", "keydown"])("%s while it is on its way ends the wait", async (event) => {
    wantThreadIn("subs.csv", A.thread);
    mount();
    act(() => void document.body.dispatchEvent(new Event(event, { bubbles: true })));
    await settle();
    expect(shown()).not.toContain("Is this still right?");
  });
});
