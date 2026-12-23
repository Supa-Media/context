/**
 * @jest-environment jsdom
 */

/** A page that is an app of its own (Agent Mail; Seyi, 2026-12-22) keeps only the right rail and the bottom bar, and on a phone nothing. */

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

test("a window whose buttons sit in that row keeps it to be dragged by", () => {
  installMacShell();
  const shell = mountFrame(1280, "the page", { explorer: false, wholePage: true });
  expect(appRegionOf(shell.find("app-top-bar")!)).toBe("drag");
  shell.unmount();
  removeShell();
});

test("on a phone the page has the whole screen: no bar over it and none under it", () => {
  const phone = mountFrame(390, "the page", { wholePage: true });
  expect([phone.find("app-top-bar"), phone.find("bottom")]).toEqual([null, null]);
  phone.unmount();
  const usual = mountFrame(390);
  expect([usual.find("app-top-bar"), usual.find("bottom")]).not.toContain(null);
  usual.unmount();
});
