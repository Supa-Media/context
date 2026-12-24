/**
 * @jest-environment jsdom
 *
 * The console's helpers that draw nothing (`features/app/QuietBoundary.tsx`): one that throws is dropped, and the
 * screen beside it stays. A failed Shared with me list took the whole app down on 2026-12-22 for want of this.
 */

import { expect, jest, test } from "@jest/globals";
import { act, createElement, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const mockReport = jest.fn();
jest.mock("../features/observability/client", () => ({ reportError: (...args: unknown[]) => mockReport(...args) }));

import { QuietBoundary } from "../features/app/QuietBoundary";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test("a helper that throws is reported and dropped, and the screen beside it stays", () => {
  const Broken = () => {
    throw new Error("Server Error");
  };
  const container = document.createElement("div");
  const root = createRoot(container, { onCaughtError: () => {} });
  act(() => root.render(createElement(Fragment, null, createElement(QuietBoundary, null, createElement(Broken)), "the console")));
  expect(container.textContent).toBe("the console");
  expect(mockReport).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
});

test("the console loads the Shared with me list only on @shared or with the account menu open, behind a boundary", () => {
  const frame = readFileSync(join(__dirname, "../features/console/ConsoleFrame.tsx"), "utf8");
  expect(frame).toContain("(sharedHere || accountMenuOpen) ? <QuietBoundary><SharedInboxHost");
  expect(frame).toContain("onMenu: setAccountMenuOpen");
});
