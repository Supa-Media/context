/**
 * @jest-environment jsdom
 *
 * ONE NOTE ARCHIVED IS CROSSED OUT, THEN THE LIST CLOSES UP (UI guide, section 6).
 *
 * The row that leaves is drawn with a line through its name and waits for it before it closes; a row that leaves any
 * other way (moved, deleted, archived with others) closes with no line.
 *
 * SABOTAGE: drop `crossingMs` from `FolderView`'s `useDepartures` and the first test fails; mark every leaving row and
 * the second fails.
 */
import { afterEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AccessibilityInfo } from "react-native";
import { crossOut } from "../features/console/files/crossedOut";
import { FolderView } from "../features/console/files/FolderView";
import type { FileEntry } from "../features/console/files/types";
import { motion } from "../features/design/tokens/motion";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The answer the whole app shares is read once, from the browser: motion is on.
Object.defineProperty(window, "matchMedia", {
  configurable: true,
  value: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
});

const row = (name: string): FileEntry => ({ kind: "file", path: `harbor/${name}.md`, name: `${name}.md`, visibility: "team", inherited: "team", exception: false, readOnly: false });
let root: Root;
const show = (...names: string[]) =>
  act(() =>
    root.render(
      createElement(FolderView, {
        entry: { ...row("harbor"), kind: "folder", path: "harbor", name: "harbor" },
        listing: { path: "harbor", folderDefault: "team", entries: names.map(row), truncated: false, manifestUsable: true },
        canSetVisibility: false,
        contextLabel: "@nora",
        onSelect: () => {},
      }),
    ),
  );
const line = () => document.querySelector("[data-testid='folder-row-crossed']");
const start = () => {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
  jest.useFakeTimers();
  root = createRoot(document.body.appendChild(document.createElement("div")));
};
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  jest.useRealTimers();
});

test("an archived note is crossed out, stands for the line, then goes", () => {
  start();
  show("Quotes", "Survey");
  crossOut("harbor/Quotes.md");
  show("Survey");
  expect(line()).not.toBeNull();
  // Without the wait the row would be gone by now.
  act(() => jest.advanceTimersByTime(motion.layoutMs + motion.quickMs / 2));
  expect(document.body.textContent).toContain("Quotes");
  act(() => jest.advanceTimersByTime(motion.quickMs + motion.layoutMs));
  expect(document.body.textContent).not.toContain("Quotes");
});

test("a note that left another way closes with no line", () => {
  start();
  show("Moved", "Survey");
  show("Survey");
  expect(document.body.textContent).toContain("Moved");
  expect(line()).toBeNull();
});
