/**
 * @jest-environment jsdom
 *
 * A SIDE PANEL MAKES ROOM, AND A PRESS ANSWERS AT ONCE (UI guide, section 6).
 *
 *  1. Opening, the panel's room grows from nothing to its width, and what is in it is never squeezed on the way.
 *  2. Closing, what is in it stays until the room has gone; then only the rail is left, or nothing.
 *  3. A width being dragged does not ease, and one open as the page loads is simply there.
 *  4. Under reduced motion it is at once.
 *  5. The tabs over the page go with its edge, and turned round on the way they carry on from where they were seen.
 *  6. A page drawn without the panel takes it away and brings it back at once, whatever was moving, and a panel its page
 *     folds as it opens is never seen; the keyboard goes on to the page (SUPA-430).
 *  7. A main button shows its press as the finger lands, and Copy draws a tick only once it has copied.
 *
 * SABOTAGE: drop `moving` from the null return and 2 fails; put MOVING on always and 3 fails; drop `reduced` and 4
 * fails; measure in `CardTop` without cancelling and 5 fails; ignore `inPage` and 6 fails;
 * take `delayPressIn` off the button and 7 fails.
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Text } from "react-native";
import { CardTop, SideRoom, useSideClosing } from "../features/app/appFrame/SideRoom";
import { Button } from "../features/design/components/Button";
import { CopiedTick } from "../features/design/components/CopiedTick";
import { ThemeProvider } from "../features/design/theme";
import { motion } from "../features/design/tokens/motion";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mockReduced = false;
jest.mock("../features/design/components/Reveal", () => ({
  ...(jest.requireActual("../features/design/components/Reveal") as object),
  useSharedReducedMotion: () => mockReduced,
}));

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  mockReduced = false;
  jest.useFakeTimers();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.useRealTimers();
});

const Inside = () => createElement(Text, null, useSideClosing() ? "closing" : "panel");
const draw = (open: boolean, width = 300, closedWidth = 0) =>
  act(() => root.render(createElement(SideRoom, { open, width, closedWidth, ...(closedWidth === 0 ? { closed: null } : {}), edge: "right", testID: "room", children: createElement(Inside) })));
const room = () => host.querySelector<HTMLElement>('[data-testid="room"]');
const settle = () => act(() => void jest.advanceTimersByTime(motion.layoutMs));

describe("a side panel", () => {
  test("eases open with its content at full width, and rests with nothing left over", () => {
    draw(false);
    expect(room()).toBeNull();
    draw(true);
    expect(room()!.style.width).toBe("300px");
    expect(room()!.style.transition).toContain(`${motion.layoutMs}ms`);
    expect((room()!.firstElementChild as HTMLElement).style.width).toBe("300px");
    settle();
    expect(room()!.style.transition).toBe("");
  });

  test("keeps what is in it until its room has gone", () => {
    draw(true);
    draw(false);
    expect(room()!.style.width).toBe("0px");
    expect(host.textContent).toBe("closing");
    settle();
    expect(room()).toBeNull();
  });

  test("closes to its rail", () => {
    draw(true, 348, 48);
    draw(false, 348, 48);
    settle();
    expect(room()!.style.width).toBe("48px");
    expect(host.textContent).toBe("panel");
  });

  test("does not ease as the page loads or while it is dragged", () => {
    draw(true);
    expect(room()!.style.transition).toBe("");
    draw(true, 340);
    expect(room()!.style.width).toBe("340px");
    expect(room()!.style.transition).toBe("");
  });

  test("is at once under reduced motion", () => {
    mockReduced = true;
    draw(true);
    draw(false);
    expect(room()).toBeNull();
  });
});

describe("a page drawn without the panel", () => {
  const left = jest.fn();
  const page = (open: boolean, inPage: boolean) =>
    act(() => root.render(createElement(SideRoom, { open, inPage, width: 300, closed: null, edge: "left", testID: "room", onLeftFocused: left, children: createElement("button", { id: "row" }, "row") })));
  const drawn = () => settle();
  beforeEach(() => {
    left.mockClear();
  });

  test("takes it away and brings it back at once", () => {
    page(true, true);
    drawn();
    page(false, false);
    expect(room()).toBeNull();
    page(true, true);
    expect(room()!.style.width).toBe("300px");
    expect(room()!.style.transition).toBe("");
  });

  test("ends a slide started by hand", () => {
    page(true, true);
    drawn();
    page(false, true);
    expect(room()!.style.transition).not.toBe("");
    page(false, false);
    expect(room()).toBeNull();
    page(false, true);
    expect(room()).toBeNull();
  });

  test("a panel the page folds as it opens goes with no slide; one hidden by hand after that slides", () => {
    page(false, false);
    drawn();
    page(true, true);
    page(false, true);
    expect(room()).toBeNull();
    drawn();
    page(true, true);
    expect(room()!.style.transition).not.toBe("");
  });

  test("hands on the keyboard only when it was in the panel", () => {
    page(true, true);
    drawn();
    page(false, false);
    expect(left).not.toHaveBeenCalled();
    page(true, true);
    drawn();
    host.querySelector<HTMLElement>("#row")!.focus();
    page(false, false);
    expect(left).toHaveBeenCalledTimes(1);
  });
});

test("the tabs carry on from where they are seen when the tree is turned round on its way", () => {
  // Resting at 250 beside the tree and 60 alone, with whatever the running animation adds.
  let rests = 250;
  let adds = 0;
  const played: string[] = [];
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  const kept = [proto.getBoundingClientRect, proto.animate];
  proto.getBoundingClientRect = () => ({ left: rests + adds });
  proto.animate = (frames: { marginLeft: string }[]) => {
    played.push(frames[0]!.marginLeft);
    return { cancel: () => void (adds = 0) };
  };
  const top = (open: boolean) => {
    rests = open ? 250 : 60;
    act(() => root.render(createElement(CardTop, { open, sideWidth: 250 })));
  };
  top(true);
  top(false);
  adds = 100; // part way: seen at 160
  top(true);
  adds = 0;
  top(false);
  [proto.getBoundingClientRect, proto.animate] = kept;
  // 160 is 90 short of 250; and the next close starts from the resting place, not from where it was turned.
  expect(played).toEqual(["190px", "-90px", "190px"]);
});

describe("an answer under the finger", () => {
  test("a press shows as it lands", () => {
    act(() => root.render(createElement(ThemeProvider, null, createElement(Button, { label: "Save", kind: "primary", onPress: () => {} }))));
    const button = host.querySelector<HTMLElement>('[role="button"]')!;
    const before = button.outerHTML;
    act(() => void button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, buttons: 1 })));
    expect(button.outerHTML).not.toBe(before);
  });

  test("Copy draws its tick only once it has copied", () => {
    const tick = (on: boolean) => act(() => root.render(createElement(ThemeProvider, null, createElement(CopiedTick, { on }))));
    tick(false);
    expect(host.querySelector('[data-testid="copied-tick"]')).toBeNull();
    tick(true);
    expect(host.querySelector('[data-testid="copied-tick"]')).not.toBeNull();
  });
});
