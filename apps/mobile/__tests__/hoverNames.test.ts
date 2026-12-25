/**
 * @jest-environment jsdom
 */

/**
 * AN ICON-ONLY BUTTON SAYS WHAT IT DOES ON HOVER.
 *
 * The app's icon buttons were named for a screen reader only, so somebody
 * resting the pointer on a check, a clock or an envelope learned nothing.
 */

import { afterEach, beforeAll, describe, expect, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { Pressable, Text } from "react-native";
import { createRoot } from "react-dom/client";
import { Button } from "../features/design/components/Button";
import { CloseButton } from "../features/design/components/CloseButton";
import { Icon, type IconName } from "../features/design/components/Icon";
import { listenForHoverNames } from "../features/design/hoverNames";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  listenForHoverNames();
  listenForHoverNames();
});

const teardown: (() => void)[] = [];
afterEach(() => {
  while (teardown.length > 0) teardown.pop()?.();
});

function mount(element: ReactElement): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  teardown.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  return container.querySelector('[role="button"], [role="switch"], button') as HTMLElement;
}

function over(node: Element, pointerType = "mouse") {
  const event = new MouseEvent("pointerover", { bubbles: true });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  act(() => void node.dispatchEvent(event));
}

const press = () => {};
const glyph = (name: IconName) => () => createElement(Icon, { name });
const keyed = (label: string, name: IconName, props: object = {}) =>
  createElement(Pressable, { role: "button", accessibilityLabel: label, onPress: press, ...props }, createElement(Icon, { name }));

describe("the name on hover", () => {
  test("an icon button shows its name while the pointer is on it, and only then", () => {
    const button = mount(createElement(Button, { kind: "icon", label: "Dictate", icon: glyph("mic"), onPress: press }));
    expect(button.getAttribute("title")).toBeNull();
    over(button.querySelector("svg")!);
    expect(button.getAttribute("title")).toBe("Dictate");
    over(document.body);
    expect(button.getAttribute("title")).toBeNull();
  });

  test("the shorter words win, and a screen reader keeps the whole name", () => {
    const button = mount(createElement(Button, { kind: "icon", label: "Mark done: Fix the export", tip: "Mark done", icon: glyph("check"), onPress: press }));
    over(button);
    expect(button.getAttribute("title")).toBe("Mark done");
    expect(button.getAttribute("aria-label")).toBe("Mark done: Fix the export");
  });

  test("a button built without the shared Button is covered too", () => {
    const button = mount(keyed("Map", "link"));
    over(button);
    expect(button.getAttribute("title")).toBe("Map");
  });

  test("a press that renames the button is heard with the pointer still", async () => {
    const button = mount(keyed("Pause", "mic"));
    over(button);
    button.setAttribute("aria-label", "Resume");
    await Promise.resolve();
    expect(button.getAttribute("title")).toBe("Resume");
  });

  test("an × that discards something still says so", () => {
    const button = mount(keyed("Discard what was dictated", "close"));
    over(button);
    expect(button.getAttribute("title")).toBe("Discard what was dictated");
  });

  test("the × of a tab with unsaved changes gives its warning", () => {
    const button = mount(keyed("Close Roadmap, unsaved changes", "close"));
    over(button);
    expect(button.getAttribute("title")).toBe("Close Roadmap, unsaved changes");
  });

  test("a switch drawn as an icon is named, and one in a settings row is not", () => {
    const icon = mount(keyed("File tree", "link", { role: "switch" }));
    over(icon);
    expect(icon.getAttribute("title")).toBe("File tree");
    const row = mount(createElement(Pressable, { role: "switch", accessibilityLabel: "Sounds" }));
    over(row);
    expect(row.getAttribute("title")).toBeNull();
  });

  test("an arrow that opens a menu says what is in it", () => {
    const button = mount(keyed("Sort", "chevronDown", { "aria-expanded": false, "aria-haspopup": "menu" }));
    over(button);
    expect(button.getAttribute("title")).toBe("Sort");
  });
});

describe("left alone", () => {
  const quiet = (button: HTMLElement) => {
    over(button);
    return button.getAttribute("title");
  };

  test("a button with words", () => {
    expect(quiet(mount(createElement(Button, { label: "Save", icon: glyph("check"), onPress: press })))).toBeNull();
    expect(quiet(mount(createElement(Pressable, { role: "button", accessibilityLabel: "Open Roadmap" }, createElement(Text, null, "Roadmap"))))).toBeNull();
  });

  test("a plain ×", () => {
    expect(quiet(mount(createElement(CloseButton, { onPress: press, label: "Close details" })))).toBeNull();
    expect(quiet(mount(keyed("Remove Dana", "close")))).toBeNull();
  });

  test("the arrow that opens a row in place", () => {
    expect(quiet(mount(keyed("Open Roadmap here", "chevronRight", { "aria-expanded": false })))).toBeNull();
  });

  test("a finger", () => {
    const button = mount(keyed("Map", "link"));
    over(button, "touch");
    expect(button.getAttribute("title")).toBeNull();
  });

  test("anything larger than a button", () => {
    const card = mount(keyed("Close menu", "link"));
    card.getBoundingClientRect = () => ({ width: 900, height: 600 }) as DOMRect;
    expect(quiet(card)).toBeNull();
  });

  test("a title of its own", () => {
    const button = mount(keyed("Send", "link"));
    button.setAttribute("title", "Write something first");
    over(button);
    over(document.body);
    expect(button.getAttribute("title")).toBe("Write something first");
  });
});
