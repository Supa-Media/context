/**
 * @jest-environment jsdom
 *
 * The keyboard on a page pushed over a list: it comes along, stays when the page draws other buttons in place of the
 * one it was on, never leaves a field, and goes back to the row that opened it.
 *
 * SABOTAGE: drop the `MutationObserver` from `PushedPage.web.tsx` and the second fails; drop the restoring `focus` and the
 * first does.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { PushedPage } from "../../features/console/phoneShell/PushedPage";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../../features/console/phoneShell/PushedPage", () => jest.requireActual("../../features/console/phoneShell/PushedPage.web") as object);

let host: HTMLElement;
let root: Root;
const button = (id: string) => createElement("button", { id, key: id });
const draw = (over: ReactNode) => act(async () => root.render(createElement(PushedPage, { over, onBack: () => {}, children: button("row") })));
const at = () => document.activeElement!.id;

beforeEach(async () => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await draw(null);
  document.getElementById("row")!.focus();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

test("it goes to the page's first button, and back to the row", async () => {
  await draw([button("back"), button("more")]);
  expect(at()).toBe("back");
  await draw(null);
  expect(at()).toBe("row");
});

test("a page that draws other buttons once it has loaded keeps it", async () => {
  await draw(button("back-loading"));
  await draw([button("back"), button("more")]);
  expect(at()).toBe("back");
});

test("with the row gone too, it goes to the list's first button", async () => {
  await draw(button("back"));
  await act(async () => root.render(createElement(PushedPage, { over: null, onBack: () => {}, children: [button("first"), button("second")] })));
  await act(async () => void (await new Promise((done) => setTimeout(done, 250))));
  expect(at()).toBe("first");
});

test("a field keeps it", async () => {
  await draw([button("back-loading"), createElement("input", { id: "words", key: "words" })]);
  document.getElementById("words")!.focus();
  await draw([button("back"), createElement("input", { id: "words", key: "words" })]);
  expect(at()).toBe("words");
});
