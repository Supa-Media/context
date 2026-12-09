/**
 * @jest-environment jsdom
 */

/**
 * The folder's view switch (`folderPage/Head.tsx` `ViewSwitch`) is plain
 * words, 16 apart, with a pencil underline under the chosen one only.
 *
 * Owner, 2026-12-08: "the words, the current one underlined in pencil, plain ink,
 * replacing the grey slider."
 */

import { afterEach, beforeAll, describe, expect, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { PROJECT_VIEWS, ViewSwitch } from "../features/console/files/folderPage/Head";
import { ThemeProvider } from "../features/design/theme";
import type { FolderPageView } from "../features/console/files/folderPage/model";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/*
  jsdom lays nothing out, so react-native-web's `onLayout` never fires there.
  A ResizeObserver that reports at once and a box that measures as a word is
  enough for each word to size its underline as a browser would.
*/
beforeAll(() => {
  class Reporting {
    constructor(private readonly report: (entries: { target: Element }[]) => void) {}
    observe(target: Element) {
      queueMicrotask(() => this.report([{ target }]));
    }
    unobserve() {}
    disconnect() {}
  }
  (window as unknown as { ResizeObserver: unknown }).ResizeObserver = Reporting;
  for (const [property, value] of [["offsetWidth", 60], ["offsetHeight", 20]] as const) {
    Object.defineProperty(HTMLElement.prototype, property, { configurable: true, get: () => value });
  }
});

function widthIs(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  window.dispatchEvent(new Event("resize"));
}

const roots: (() => void)[] = [];
afterEach(() => {
  for (const unmount of roots.splice(0)) act(unmount);
  document.body.innerHTML = "";
});

function mount(element: ReactElement): HTMLElement {
  widthIs(1440);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  roots.push(() => root.unmount());
  return container;
}

const underlines = () => Array.from(document.querySelectorAll("[data-testid$='-word-mark-underline']")).map((node) => node.getAttribute("data-testid"));

/** Mounts, then lets the layout report land (the observer fires on a microtask, and the word sets its size after it). */
async function mountSwitch(view: FolderPageView) {
  const container = mount(
    createElement(ThemeProvider, {
      scheme: "light",
      children: createElement(ViewSwitch, { view, onChange: () => {}, compact: false, views: PROJECT_VIEWS }),
    }),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  return container;
}

describe("folder view switch", () => {
  test("the words are plain: List, Board and Lanes, each a tab", async () => {
    await mountSwitch("list");
    const tabs = Array.from(document.querySelectorAll("[role='tab']")).map((node) => node.textContent);
    expect(tabs).toEqual(["List", "Board", "Lanes"]);
  });

  test.each<[FolderPageView, string]>([
    ["list", "folder-view-list"],
    ["board", "folder-view-board"],
    ["lanes", "folder-view-lanes"],
  ])("with %s chosen, the pencil underline is under that word only", async (view, testID) => {
    await mountSwitch(view);
    expect(underlines()).toEqual([`${testID}-word-mark-underline`]);
  });

  test("the chosen word is tab-selected and the others are not", async () => {
    await mountSwitch("board");
    expect(document.querySelector("[data-testid='folder-view-board']")!.getAttribute("aria-selected")).toBe("true");
    expect(document.querySelector("[data-testid='folder-view-list']")!.getAttribute("aria-selected")).toBe("false");
  });
});
