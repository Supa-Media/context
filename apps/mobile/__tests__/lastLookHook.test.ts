/**
 * @jest-environment jsdom
 */

/**
 * The page's yes and no to a picture of the window, as the desktop app sees
 * them. Sabotage record: without `forgetLastLook()` in the hook's cleanup, the
 * second test fails.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { OnScreen } from "../features/console/lastLook/lastLook";
import { ATTRIBUTE, useLastLook } from "../features/console/lastLook/useLastLook.web";

const mockForget = jest.fn();
jest.mock("../features/console/lastLook/forgetLastLook", () => ({ forgetLastLook: () => mockForget() }));
jest.mock("../features/offline/opensFromDevice", () => ({ opensFromDevice: () => true }));
jest.mock("../features/app/AppFrame", () => ({ useFrame: () => ({ state: {} }) }));
jest.mock("../features/app/appFrame/useFrameController", () => ({ asideUnfolded: () => false }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const saved: Omit<OnScreen, "aside"> = {
  selected: { kind: "file", path: "a.md" },
  opening: null,
  editor: { path: "a.md", encrypted: false, status: "saved" },
  comms: false,
};
let root: Root;
const mark = () => document.documentElement.getAttribute(ATTRIBUTE);
function Screen(screen: Omit<OnScreen, "aside">) {
  useLastLook(screen);
  return null;
}
const show = (screen: Omit<OnScreen, "aside">) => act(() => root.render(createElement(Screen, screen)));

beforeEach(() => {
  mockForget.mockClear();
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(() => root.unmount()));

test("a saved note is a yes, with a new number each time", () => {
  show(saved);
  const first = mark();
  expect(first).not.toBeNull();
  show({ ...saved, opening: "b.md" });
  expect(mark()).toBeNull();
  show(saved);
  expect(mark()).not.toBeNull();
  expect(mark()).not.toBe(first);
});

test("a yes that turns to no deletes the picture already kept", () => {
  show(saved);
  expect(mockForget).not.toHaveBeenCalled();
  show({ ...saved, editor: { ...saved.editor, encrypted: true } });
  expect(mark()).toBeNull();
  expect(mockForget).toHaveBeenCalled();
});
