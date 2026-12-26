/**
 * @jest-environment jsdom
 *
 * A VIEW WHOSE CHUNK IS ALREADY HERE IS DRAWN IN THE FRAME IT OPENS IN (SUPA-430).
 *
 *  1. Here already: its own content in the first frame, with no placeholder and nothing loaded.
 *  2. Not here yet: the placeholder, then the content.
 *  3. A chunk that lands while the view is loading never swaps the one on screen for another copy.
 *
 * SABOTAGE: drop the `now` answer in `lazyView` and 1 fails; ask `now` on every render and 3 fails.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement, useEffect, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { Text } from "react-native";
import { lazyView } from "../features/app/lazyView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
let mounts = 0;
const Page = ({ word }: { word: string }) => {
  useEffect(() => void (mounts += 1), []);
  return createElement(Text, null, word);
};
beforeEach(() => {
  mounts = 0;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const waiting = () => host.querySelector('[data-testid="lazy-view-placeholder"]') !== null;

test("a chunk already here: the page itself, at once", () => {
  const load = jest.fn(async () => Page);
  const View = lazyView(load, undefined, () => Page);
  act(() => flushSync(() => root.render(createElement(View, { word: "mail" }))));
  expect(host.textContent).toBe("mail");
  expect(waiting()).toBe(false);
  expect(load).not.toHaveBeenCalled();
});

test("a chunk still on its way: the placeholder, then one page that stays", async () => {
  let land: (page: ComponentType<{ word: string }>) => void = () => {};
  let here: ComponentType<{ word: string }> | null = null;
  const View = lazyView(() => new Promise<ComponentType<{ word: string }>>((done) => (land = done)), undefined, () => here);
  await act(async () => root.render(createElement(View, { word: "mail" })));
  expect(waiting()).toBe(true);
  await act(async () => land(Page));
  expect(host.textContent).toBe("mail");
  here = Page;
  await act(async () => root.render(createElement(View, { word: "asks" })));
  expect(host.textContent).toBe("asks");
  expect(mounts).toBe(1);
});
