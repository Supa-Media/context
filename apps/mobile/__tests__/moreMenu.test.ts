/**
 * @jest-environment jsdom
 */

/**
 * The ••• menu, which says when it closed unanswered.
 *
 * SABOTAGE: calling `onDismiss` whether or not something was chosen fails the second test.
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { MoreMenu } from "../features/design/components/MoreMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let unmount = () => {};
beforeEach(() => {
  jest.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ x: 300, y: 200, left: 300, top: 200, width: 28, height: 28, right: 328, bottom: 228, toJSON: () => ({}) } as DOMRect);
});
afterEach(() => {
  unmount();
  document.body.innerHTML = "";
  jest.restoreAllMocks();
});

const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const later = () => act(() => new Promise<void>((done) => setTimeout(done, 30)));

async function menu() {
  const heard: string[] = [];
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  unmount = () => act(() => root.unmount());
  act(() => root.render(createElement(MoreMenu<"discard">, { items: [{ id: "discard", label: "Discard it" }], onSelect: (id) => heard.push(id), onDismiss: () => heard.push("closed"), testID: "more" })));
  await later();
  expect(byId("menu-root")).toBeNull();
  act(() => (byId("more")!.matches("button, [role=button]") ? byId("more")! : byId("more")!.querySelector<HTMLElement>("button, [role=button]")!).click());
  await later();
  return heard;
}

test("choosing says what was chosen, and only that", async () => {
  const heard = await menu();
  act(() => byId("menu-item-discard")!.click());
  await later();
  expect(heard).toEqual(["discard"]);
  expect(byId("menu-root")).toBeNull();
});

test("closing with nothing chosen says so, once", async () => {
  const heard = await menu();
  act(() => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await later();
  expect(heard).toEqual(["closed"]);
});
