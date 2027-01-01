/**
 * @jest-environment jsdom
 */

/**
 * On a computer, a second press on the button a menu opened from closes the menu and does not open it again
 * (SUPA-337). The shared menu knows that press by its button's rect, so a caller has to hand it the whole button.
 *
 * SABOTAGE: handing the menu a point under the button (`{ x, y: y + height }`) in `DelegateBar.tsx`, `RowMenu.tsx`
 * or `CalcMenu.tsx` leaves that menu open here.
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { DelegateBar, type SeatIO } from "../features/console/files/folderPage/organization/DelegateBar";
import { SheetView } from "../features/console/files/sheet/SheetView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BUTTON = { left: 300, top: 200, width: 100, height: 28 };
const IN_BUTTON = { clientX: 350, clientY: 214 };

let unmount = () => {};

beforeEach(() => {
  Object.defineProperty(document.documentElement, "clientWidth", { value: 1280, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: 900, configurable: true });
  window.innerWidth = 1280;
  window.innerHeight = 900;
  window.dispatchEvent(new Event("resize"));
  const rect = { ...BUTTON, x: BUTTON.left, y: BUTTON.top, right: BUTTON.left + BUTTON.width, bottom: BUTTON.top + BUTTON.height, toJSON: () => ({}) };
  jest.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(rect as DOMRect);
});

afterEach(() => {
  unmount();
  document.body.innerHTML = "";
  jest.restoreAllMocks();
});

async function mount(node: ReactElement) {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(node));
  unmount = () => act(() => root.unmount());
}

/** One press of a mouse, as a browser sends it, and what the page does about it a moment later. */
async function press(node: Element) {
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
    await act(async () => void node.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...IN_BUTTON })));
  }
  await act(async () => void (await new Promise((later) => setTimeout(later, 20))));
}

const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);

const io: SeatIO = {
  load: async () => ({ on: true, seat: "Ada bot", dead_letter: "", bots: [{ name: "Ada bot", mail: "ada-bot" }] }),
  set: async () => ({ on: true }),
};
const sheet = () => createElement(SheetView, { path: "subs.csv", text: "name,amount:usd\nNetflix,15\n", readOnly: false, onChangeText: () => {} });

describe("a second press on the button closes its menu", () => {
  test.each<[string, () => ReactElement, () => Element | null]>([
    ["the executive assistant", () => createElement(DelegateBar, { io, faceOf: () => ({ kind: "bot", name: "Ada bot" }) as never }), () => byId("delegate-bar-seat")],
    ["missed asks", () => createElement(DelegateBar, { io, faceOf: () => ({ kind: "bot", name: "Ada bot" }) as never }), () => byId("delegate-bar-dead_letter")],
    ["a sheet's row number", sheet, () => document.querySelector('[aria-label="Row 1 menu"]')],
    ["a column's total", sheet, () => byId("sheet-calc")],
  ])("%s", async (_name, draw, button) => {
    await mount(draw());
    await press(button()!);
    expect(byId("menu-root")).not.toBeNull();
    await press(button()!);
    expect(byId("menu-root")).toBeNull();
    await press(button()!);
    expect(byId("menu-root")).not.toBeNull();
  });
});
