/**
 * @jest-environment jsdom
 */

/** A page that is an app of its own (Agent Mail; Seyi, 2026-12-22) keeps only the right rail and the bottom bar. */

import { expect, test } from "@jest/globals";
import { appRegionOf, installMacShell, mountFrame, removeShell } from "./fixtures";

test("no tab row and no tree beside a pointer, with the rail and the bottom bar still there", () => {
  const frame = mountFrame(1280, "the page", { explorer: false, wholePage: true });
  expect([frame.find("app-top-bar"), frame.find("explorer"), frame.find("frame-toggle-explorer")]).toEqual([null, null, null]);
  expect(frame.find("aside")).not.toBeNull();
  expect(frame.find("status")).not.toBeNull();
  frame.unmount();
  const usual = mountFrame(1280);
  expect(usual.find("app-top-bar")).not.toBeNull();
  usual.unmount();
});

test("a window whose buttons sit in that row keeps it to be dragged by, and a phone keeps its own top row", () => {
  installMacShell();
  const shell = mountFrame(1280, "the page", { explorer: false, wholePage: true });
  expect(appRegionOf(shell.find("app-top-bar")!)).toBe("drag");
  shell.unmount();
  removeShell();
  const phone = mountFrame(390, "the page", { wholePage: true });
  expect(phone.find("app-top-bar")).not.toBeNull();
  phone.unmount();
});
