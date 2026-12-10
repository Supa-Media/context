/**
 * @jest-environment jsdom
 */

/**
 * ONE PILL, ONE INPUT (Standardized UI step 3, Dec 6, 2026).
 *
 * Urkel's component audit found 38 local pills (11 on the shared one) and 18
 * local fields (1 on the shared one), with corners at 2, 4, 5 and 8. These
 * hold the fix: Pill draws every tone as a capsule, can carry its tone's dot
 * and can be pressed without becoming a button; TextField draws Button's three
 * heights with Button's corners, so a field and the button beside it line up.
 */

import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { Pill, type PillTone } from "../features/design/components/Pill";
import { statusMark } from "../features/design/components/StatusWords";
import { INPUT_HEIGHT, TextField, type InputSize } from "../features/design/components/Input";
import { radii } from "../features/design/tokens";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function widthIs(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  window.dispatchEvent(new Event("resize"));
}

const roots: (() => void)[] = [];
beforeEach(() => widthIs(1440));
afterEach(() => {
  for (const unmount of roots.splice(0)) act(unmount);
  document.body.innerHTML = "";
});

function mount(element: ReactElement): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  roots.push(() => root.unmount());
  return container;
}

const byTestId = (id: string) => {
  const node = document.querySelector(`[data-testid='${id}']`) as HTMLElement | null;
  if (node === null) throw new Error(`no ${id}`);
  return node;
};
const css = (node: HTMLElement) => getComputedStyle(node);
const px = (n: number) => `${n}px`;

describe("Pill (no pills: the owner, 2026-12-08)", () => {
  test.each<PillTone>(["ok", "warn", "crit", "neutral", "accent"])("%s draws as words, never a capsule", (tone) => {
    mount(createElement(Pill, { tone, testID: "pill", children: "Live" }));
    const pill = byTestId("pill");
    expect(css(pill).borderTopWidth).not.toBe("1px");
    expect(css(pill).borderTopLeftRadius).not.toBe(px(radii.pill));
    expect(["", "rgba(0, 0, 0, 0)", "transparent"]).toContain(css(pill).backgroundColor);
    expect(pill.textContent).toBe("Live");
  });

  test("dot no longer draws a pip", () => {
    mount(createElement(Pill, { tone: "ok", dot: true, testID: "with", children: "Connected" }));
    expect(byTestId("with").querySelectorAll("[aria-hidden='true']").length).toBe(0);
  });

  test("each tone gets the owner's mark: underline on track and waiting, highlighter blocked, none otherwise", () => {
    expect(statusMark("ok")).toBe("underline");
    expect(statusMark("waiting")).toBe("underline");
    expect(statusMark("blocked")).toBe("marker");
    expect(statusMark("done")).toBeNull();
    expect(statusMark("quiet")).toBeNull();
    expect(statusMark("yours")).toBeNull();
  });

  test("a pill is only a button when it can be pressed", () => {
    let pressed = 0;
    mount(createElement(Pill, { tone: "warn", testID: "still", children: "12.4 s" }));
    mount(
      createElement(Pill, {
        tone: "warn",
        testID: "press",
        onPress: () => (pressed += 1),
        accessibilityLabel: "Where the time went",
        expanded: false,
        children: "12.4 s",
      }),
    );
    expect(byTestId("still").getAttribute("role")).toBeNull();
    const button = byTestId("press");
    expect(button.getAttribute("role")).toBe("button");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    act(() => button.click());
    expect(pressed).toBe(1);
    expect(css(button).borderTopWidth).not.toBe("1px");
  });
});

describe("TextField", () => {
  test.each<[InputSize, number, number]>([
    ["sm", 28, radii.control],
    ["md", 36, radii.control],
    ["lg", 48, radii.control],
  ])("size %s is %ipt tall with the %ipt corner (the owner, 2026-12-08)", (size, height, radius) => {
    mount(createElement(TextField, { label: "Name", size, testID: "field" }));
    const field = byTestId("field");
    expect(INPUT_HEIGHT[size]).toBe(height);
    expect(css(field).height).toBe(px(height));
    expect(css(field).borderTopLeftRadius).toBe(px(radius));
  });

  test("on a phone md is drawn as the 48 form field", () => {
    widthIs(390);
    mount(createElement(TextField, { label: "Passphrase", size: "md", testID: "md" }));
    mount(createElement(TextField, { label: "Filter", size: "sm", testID: "sm" }));
    expect(css(byTestId("md")).height).toBe(px(48));
    expect(css(byTestId("md")).borderTopLeftRadius).toBe(px(radii.control));
    expect(css(byTestId("sm")).height).toBe(px(28));
  });

  test("a field with no size is the 48 box every form uses, with no fill", () => {
    mount(createElement(TextField, { label: "Name", testID: "field" }));
    expect(css(byTestId("field")).height).toBe(px(48));
    expect(["rgba(0, 0, 0, 0)", "transparent"]).toContain(css(byTestId("field")).backgroundColor);
    expect(css(byTestId("field")).borderTopWidth).toBe("1px");
  });

  test("a multiline field takes the height as its least and grows", () => {
    mount(createElement(TextField, { label: "Notes", size: "md", multiline: true, testID: "field" }));
    const field = byTestId("field");
    expect(css(field).minHeight).toBe(px(36));
    expect(css(field).height).not.toBe(px(36));
  });

  test("a leading glyph sits inside the box and pushes the words over", () => {
    mount(
      createElement(TextField, {
        label: "Search",
        labelHidden: true,
        size: "md",
        leading: createElement("span", { "data-testid": "glyph" }),
        testID: "field",
      }),
    );
    expect(byTestId("glyph")).toBeTruthy();
    expect(css(byTestId("field")).paddingLeft).toBe(px(30));
    expect(byTestId("field").getAttribute("aria-label")).toBe("Search");
  });

  test("a trailing answer sits inside the box, after the words", () => {
    mount(
      createElement(TextField, {
        label: "Your handle",
        labelHidden: true,
        trailing: createElement("span", { "data-testid": "answer" }, "✓ Available"),
        testID: "field",
      }),
    );
    const answer = byTestId("answer");
    const field = byTestId("field");
    expect(field.parentElement?.contains(answer)).toBe(true);
    expect(parseFloat(css(field).paddingRight)).toBeGreaterThanOrEqual(8);
  });

  test("the label sits above in sentence case, not the uppercase eyebrow (the guide, 3-components)", () => {
    const box = mount(createElement(TextField, { label: "Workspace name", testID: "field" }));
    const label = box.querySelector("[id='field-label']") as HTMLElement;
    expect(label.textContent).toBe("Workspace name");
    expect(css(label).textTransform).not.toBe("uppercase");
  });

  // jsdom and React Native Web spell one colour two ways: rgb(1, 2, 3) and rgba(1,2,3,1.00).
  const rgb = (value: string) => (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number).join(",");

  test("focus darkens the edge to ink, an error turns it the red of its fix line", () => {
    mount(createElement(TextField, { label: "Handle", testID: "field" }));
    const field = byTestId("field");
    act(() => field.focus());
    expect(rgb(css(field).borderTopColor)).toBe(rgb(css(field).color));
    mount(createElement(TextField, { label: "Handle", error: "A handle can't have spaces.", testID: "bad" }));
    const note = document.querySelector("[id='bad-note']") as HTMLElement;
    expect(rgb(css(byTestId("bad")).borderTopColor)).toBe(rgb(css(note).color));
  });
});
