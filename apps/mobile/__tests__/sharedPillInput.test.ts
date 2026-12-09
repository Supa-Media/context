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
import { INPUT_HEIGHT, TextField, type InputSize } from "../features/design/components/Input";
import { lightColors as colors, radii } from "../features/design/tokens";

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
/** The RGB channels of a hex token, and of whatever form the DOM reports it in. */
const hexChannels = (hex: string) => {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
};
const channels = (value: string) => (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
const px = (n: number) => `${n}px`;

describe("Pill", () => {
  test.each<PillTone>(["ok", "warn", "crit", "neutral", "accent"])("%s is a capsule with a hairline", (tone) => {
    mount(createElement(Pill, { tone, testID: "pill" , children: "Live" }));
    const pill = byTestId("pill");
    expect(css(pill).borderTopLeftRadius).toBe(px(radii.pill));
    expect(css(pill).borderTopWidth).toBe("1px");
    expect(pill.textContent).toBe("Live");
  });

  test("the accent tone is not the neutral one", () => {
    mount(createElement(Pill, { tone: "accent", testID: "a" , children: "Yours" }));
    mount(createElement(Pill, { tone: "neutral", testID: "n" , children: "Theirs" }));
    expect(css(byTestId("a")).backgroundColor).not.toBe(css(byTestId("n")).backgroundColor);
  });

  test("dot draws one pip before the words, and none without it", () => {
    mount(createElement(Pill, { tone: "ok", dot: true, testID: "with" , children: "Connected" }));
    mount(createElement(Pill, { tone: "ok", testID: "without" , children: "Connected" }));
    const pip = (id: string) => byTestId(id).querySelectorAll("[aria-hidden='true']").length;
    expect(pip("with")).toBe(1);
    expect(pip("without")).toBe(0);
  });

  test("a pill is only a button when it can be pressed", () => {
    let pressed = 0;
    mount(createElement(Pill, { tone: "warn", testID: "still" , children: "12.4 s" }));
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
    // Pressable or not, the same box.
    expect(css(button).borderTopLeftRadius).toBe(css(byTestId("still")).borderTopLeftRadius);
    expect(css(button).paddingLeft).toBe(css(byTestId("still")).paddingLeft);
  });
});

describe("TextField", () => {
  test.each<[InputSize, number]>([
    ["sm", 28],
    ["md", 36],
    ["lg", 44],
  ])("size %s is %ipt tall, with no corner", (size, height) => {
    mount(createElement(TextField, { label: "Name", size, testID: "field" }));
    const field = byTestId("field");
    expect(INPUT_HEIGHT[size]).toBe(height);
    expect(css(field).height).toBe(px(height));
    expect(css(field).borderTopLeftRadius).toBe("0px");
  });

  test("a field is a line to write on: no fill, no box, a bottom hairline", () => {
    mount(createElement(TextField, { label: "Name", testID: "field" }));
    const field = byTestId("field");
    expect(css(field).backgroundColor).toMatch(/^(transparent|rgba\(0,\s*0,\s*0,\s*0\))$/);
    expect(css(field).borderBottomWidth).toBe("1px");
    // lineStrong is an rgba() token, so only assert it is drawn.
    expect(css(field).borderBottomColor).not.toBe("transparent");
    expect(css(field).borderTopWidth).toBe("0px");
    expect(css(field).borderLeftWidth).toBe("0px");
    expect(css(field).borderRightWidth).toBe("0px");
    expect(css(field).paddingLeft).toBe("0px");
  });

  test("focus turns the line accent and thicker, with no ring", () => {
    mount(createElement(TextField, { label: "Name", testID: "field" }));
    const field = byTestId("field");
    act(() => field.focus());
    expect(channels(css(field).borderBottomColor)).toEqual(hexChannels(colors.accent));
    expect(css(field).borderBottomWidth).toBe("2px");
    expect(css(field).outlineStyle).toBe("none");
  });

  test("an error turns the line crit and the note under it critText", () => {
    mount(createElement(TextField, { label: "Address", error: "Not an address.", testID: "field" }));
    expect(channels(css(byTestId("field")).borderBottomColor)).toEqual(hexChannels(colors.crit));
    const note = document.getElementById("field-note");
    expect(note?.textContent).toBe("Not an address.");
    expect(channels(css(note as HTMLElement).color)).toEqual(hexChannels(colors.critText));
  });

  test("disabled is 0.45 opacity", () => {
    mount(createElement(TextField, { label: "Name", editable: false, testID: "field" }));
    expect(css(byTestId("field")).opacity).toBe("0.45");
  });

  test("on a phone md is drawn at 44, the height of a sheet's buttons", () => {
    widthIs(390);
    mount(createElement(TextField, { label: "Passphrase", size: "md", testID: "md" }));
    mount(createElement(TextField, { label: "Filter", size: "sm", testID: "sm" }));
    expect(css(byTestId("md")).height).toBe(px(44));
    expect(css(byTestId("md")).borderTopLeftRadius).toBe("0px");
    expect(css(byTestId("sm")).height).toBe(px(28));
  });

  test("a field with no size is the 44 one forms already used", () => {
    mount(createElement(TextField, { label: "Name", testID: "field" }));
    expect(css(byTestId("field")).height).toBe(px(44));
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
});
