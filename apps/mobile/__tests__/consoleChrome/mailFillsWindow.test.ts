/**
 * @jest-environment jsdom
 */

/**
 * Agent Mail takes over the app (Seyi, 2026-12-22): the console hands its frame no file tree, no tabs and nothing said
 * about the note behind it. Off the flag, the older page keeps the tree beside it.
 */

import { afterEach, expect, jest, test } from "@jest/globals";
import { mockConsoleState, mountConsole } from "./fixtures";

let mockOn = true;
jest.mock("../../features/flags/useFlag", () => ({
  ...(jest.requireActual("../../features/flags/useFlag") as object),
  useFlagWhereConnected: (flag: string) => flag === "mail.agent-mail-app" && mockOn,
}));
afterEach(() => {
  mockConsoleState.query = {};
  mockOn = true;
});

const has = (id: string) => document.body.querySelector(`[data-testid="${id}"]`) !== null;
const shown = () => ({ tree: has("status-toggle-explorer"), bar: has("app-top-bar"), rail: has("aside-strip-search"), status: has("console-status") });

test("open, only the right rail and the bottom bar are left", () => {
  mockConsoleState.query = { mail: "1" };
  const app = mountConsole();
  expect(shown()).toEqual({ tree: false, bar: false, rail: true, status: true });
  app.unmount();
});

test("shut, or with the older page, the tree is there", () => {
  const shut = mountConsole();
  expect(shown()).toMatchObject({ tree: true, bar: true });
  shut.unmount();
  mockOn = false;
  mockConsoleState.query = { mail: "1" };
  const older = mountConsole();
  expect(shown()).toMatchObject({ tree: true, bar: true });
  older.unmount();
});

test("on a phone, the app's own header and search bar go too", () => {
  const usual = mountConsole(390);
  expect([has("app-top-bar"), has("notes-bar")]).toEqual([true, true]);
  usual.unmount();
  mockConsoleState.query = { mail: "1" };
  const app = mountConsole(390);
  expect([has("app-top-bar"), has("notes-bar")]).toEqual([false, false]);
  app.unmount();
});
