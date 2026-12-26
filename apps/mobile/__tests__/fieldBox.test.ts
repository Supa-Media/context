/**
 * @jest-environment jsdom
 */

/** The box with more in it than words (`FieldBox`): `TextField`'s heights and edge, and one target all over (SUPA-337). */
import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { FieldBox, type FieldBoxProps } from "../features/design/components/FieldBox";
import { TextField, type InputSize } from "../features/design/components/Input";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const undo of cleanups.splice(0)) undo();
  document.body.innerHTML = "";
});

function mount(width: number, props: Partial<FieldBoxProps> = {}) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: width });
  window.dispatchEvent(new Event("resize"));
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const before = [createElement("span", { key: "words", id: "words" }, "context.lc/"), createElement("button", { key: "press", id: "press" }, "x")];
  act(() =>
    root.render(
      createElement(
        "div",
        null,
        createElement(FieldBox, { label: "Name", before, testID: "field", ...props }),
        createElement(TextField, { label: "Plain", size: props.size ?? "md", testID: "plain" }),
      ),
    ),
  );
  cleanups.push(() => act(() => root.unmount()));
  const box = document.getElementById("words")!.parentElement!;
  return { box, field: () => document.querySelector<HTMLInputElement>("[data-testid='field']"), plain: document.querySelector("[data-testid='plain']")! };
}

describe("FieldBox", () => {
  test.each<[number, InputSize, string]>([
    [390, "md", "48px"],
    [1440, "sm", "28px"],
    [1440, "md", "36px"],
    [1440, "lg", "48px"],
  ])("at %i wide the %s box is TextField's: %s tall, the same edge and corner", (width, size, tall) => {
    const { box, field, plain } = mount(width, { size });
    const [own, kit] = [getComputedStyle(box), getComputedStyle(plain)];
    expect(own.height).toBe(tall);
    for (const part of ["height", "borderTopWidth", "borderTopColor", "borderTopLeftRadius"] as const) expect(own[part]).toBe(kit[part]);
    expect(getComputedStyle(field()!).fontSize).toBe(kit.fontSize);
    expect(field()!.getAttribute("aria-label")).toBe("Name");
  });

  test("a box that wraps starts at the same height and grows", () => {
    const { box } = mount(1440, { wraps: true });
    expect(getComputedStyle(box).minHeight).toBe("36px");
    expect(getComputedStyle(box).flexWrap).toBe("wrap");
  });

  test("a press on the words in the box types in it; a press on a button in it does not", () => {
    const { field } = mount(1440);
    act(() => document.getElementById("press")!.click());
    expect(document.activeElement).not.toBe(field());
    act(() => document.getElementById("words")!.click());
    expect(document.activeElement).toBe(field());
  });

  test("an answered box has nothing to type in", () => {
    expect(mount(1440, { answered: true }).field()).toBeNull();
  });
});
