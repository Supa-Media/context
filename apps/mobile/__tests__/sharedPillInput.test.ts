/**
 * @jest-environment jsdom
 */

/**
 * ONE PILL, ONE INPUT (Standardized UI step 3, Dec 6, 2026).
 *
 * Urkel's component audit found 38 local pills (11 on the shared one) and 18
 * local fields (1 on the shared one), with corners at 2, 4, 5 and 8. These
 * hold the fix. Since the UI/UX guide (Dec 9) Pill and the status Dot are retired:
 * a status is StatusWords, plain words with a pencil mark; TextField draws Button's three
 * heights with Button's corners, so a field and the button beside it line up.
 */

import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { StatusWords, statusMark, statusToneOf, type LegacyTone } from "../features/design/components/StatusWords";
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

describe("Status words replace Pill and Dot (no pills: the owner, 2026-12-08)", () => {
  test.each<LegacyTone>(["ok", "warn", "crit", "neutral", "accent"])("%s draws as words, never a capsule", (tone) => {
    mount(createElement(StatusWords, { tone: statusToneOf(tone), variant: "pill", testID: "status", children: "Live" }));
    const words = byTestId("status");
    expect(css(words).borderTopWidth).not.toBe("1px");
    expect(css(words).borderTopLeftRadius).not.toBe(px(radii.pill));
    expect(["", "rgba(0, 0, 0, 0)", "transparent"]).toContain(css(words).backgroundColor);
    expect(words.textContent).toBe("Live");
  });

  test("status words keep the mock's weights in every variant: marked 500, grey 400", () => {
    mount(createElement(StatusWords, { tone: "waiting", variant: "pill", testID: "marked", children: "Waiting on Lin" }));
    mount(createElement(StatusWords, { tone: "done", variant: "pill", testID: "grey", children: "Done" }));
    const words = (id: string) => Array.from(byTestId(id).querySelectorAll("*")).find((n) => n.textContent === (id === "marked" ? "Waiting on Lin" : "Done") && n.children.length === 0) as HTMLElement;
    expect(css(words("marked")).fontWeight).toBe("500");
    expect(css(words("grey")).fontWeight).toBe("400");
  });

  test("the old tones map onto the guide's marks", () => {
    expect(statusToneOf("ok")).toBe("ok");
    expect(statusToneOf("warn")).toBe("waiting");
    expect(statusToneOf("crit")).toBe("blocked");
    expect(statusToneOf("neutral")).toBe("quiet");
    expect(statusToneOf("accent")).toBe("yours");
  });

  test("each tone gets the owner's mark: underline on track and waiting, highlighter blocked, none otherwise", () => {
    expect(statusMark("ok")).toBe("underline");
    expect(statusMark("waiting")).toBe("underline");
    expect(statusMark("blocked")).toBe("marker");
    expect(statusMark("done")).toBeNull();
    expect(statusMark("quiet")).toBeNull();
    expect(statusMark("yours")).toBeNull();
  });

  test("Pill is gone, and no screen imports it back", () => {
    const root = join(__dirname, "..");
    expect(existsSync(join(root, "features/design/components/Pill.tsx"))).toBe(false);
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name.startsWith(".")) continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name) && /design\/components\/Pill"|\bPill\b[^\n]*from "[./]*\/?design"/.test(readFileSync(path, "utf8"))) hits.push(path);
      }
    };
    walk(join(root, "features"));
    walk(join(root, "app"));
    expect(hits).toEqual([]);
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
});
