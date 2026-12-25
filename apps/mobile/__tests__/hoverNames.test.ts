/**
 * @jest-environment jsdom
 */

/**
 * AN ICON-ONLY BUTTON SAYS WHAT IT DOES ON HOVER.
 *
 * The app's icon buttons were named for a screen reader only, so somebody
 * resting the pointer on a check, a clock or an envelope learned nothing.
 *
 * Sabotage, each confirmed to fail a case here:
 *  1. `hide` not heard on a press → "a press takes it away";
 *  2. the wait dropped → "passing over shows nothing";
 *  3. `isConnected` not asked → "a button that went";
 *  4. the label not checked while it shows → "keeps up with its button";
 *  5. always under the button → "drawn inside the window".
 */

import { afterEach, beforeAll, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { Pressable, Text } from "react-native";
import { createRoot } from "react-dom/client";
import { Button } from "../features/design/components/Button";
import { HoverLabel } from "../features/design/components/HoverLabel.web";
import { CloseButton } from "../features/design/components/CloseButton";
import { Icon, type IconName } from "../features/design/components/Icon";
import { HOVER_LABEL_MS, hoverLabelNow, listenForHoverNames } from "../features/design/hoverNames";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  listenForHoverNames();
  listenForHoverNames();
});

let clock = Date.now();
beforeEach(() => {
  jest.useFakeTimers();
  // Past what the last test left warm.
  jest.setSystemTime((clock += 60_000));
});
afterEach(() => {
  over(document.body);
  jest.useRealTimers();
});
/** What is said once the pointer has rested. */
const said = () => {
  jest.advanceTimersByTime(HOVER_LABEL_MS);
  return hoverLabelNow()?.words ?? null;
};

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
    over(button.querySelector("svg")!);
    expect(hoverLabelNow()).toBeNull();
    expect(said()).toBe("Dictate");
    over(document.body);
    expect(hoverLabelNow()).toBeNull();
  });

  test("the shorter words win, and a screen reader keeps the whole name", () => {
    const button = mount(createElement(Button, { kind: "icon", label: "Mark done: Fix the export", tip: "Mark done", icon: glyph("check"), onPress: press }));
    over(button);
    expect(said()).toBe("Mark done");
    expect(button.getAttribute("aria-label")).toBe("Mark done: Fix the export");
  });

  test("a button built without the shared Button is covered too", () => {
    const button = mount(keyed("Map", "link"));
    over(button);
    expect(said()).toBe("Map");
  });

  test("a press takes it away, before it came or after, until the pointer comes back", () => {
    const button = mount(keyed("Pause", "mic"));
    const down = () => act(() => void button.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
    over(button);
    down();
    expect(said()).toBeNull();
    over(document.body);
    over(button);
    expect(said()).toBe("Pause");
    down();
    expect(said()).toBeNull();
    button.setAttribute("aria-label", "Resume");
    over(document.body);
    over(button);
    expect(said()).toBe("Resume");
  });

  test("passing over shows nothing, and once one has shown the next comes at once", () => {
    const [first, second] = [mount(keyed("Bold", "link")), mount(keyed("Italic", "link"))];
    over(first);
    jest.advanceTimersByTime(HOVER_LABEL_MS - 1);
    over(second);
    expect(hoverLabelNow()).toBeNull();
    expect(said()).toBe("Italic");
    over(first);
    expect(hoverLabelNow()?.words).toBe("Bold");
  });

  test("a button that went while the pointer rested says nothing", () => {
    const button = mount(keyed("Map", "link"));
    over(button);
    button.parentElement!.remove();
    expect(said()).toBeNull();
  });

  test("a label that shows keeps up with its button, and goes with it", () => {
    const button = mount(keyed("Mute", "link"));
    over(button);
    expect(said()).toBe("Mute");
    button.setAttribute("aria-label", "Unmute");
    expect(said()).toBe("Unmute");
    button.getBoundingClientRect = () => ({ top: 48, left: 0, width: 20, height: 20 }) as DOMRect;
    said();
    expect(hoverLabelNow()?.rect.top).toBe(48);
    button.parentElement!.remove();
    expect(said()).toBeNull();
  });

  test("a key or a scroll takes it away", () => {
    const button = mount(keyed("Map", "link"));
    for (const past of ["keydown", "scroll"]) {
      over(button);
      expect(said()).toBe("Map");
      button.dispatchEvent(new Event(past, { bubbles: true }));
      expect(said()).toBeNull();
      over(document.body);
    }
  });

  test("it is drawn inside the window, over the button where there is no room under it", () => {
    const button = mount(keyed("Map", "link"));
    const label = mount(createElement("div", null, createElement("button", null, "x"), createElement(HoverLabel)));
    expect(label).not.toBeNull();
    button.getBoundingClientRect = () => ({ left: window.innerWidth - 20, right: window.innerWidth, top: window.innerHeight - 30, bottom: window.innerHeight - 2, width: 20, height: 28 }) as DOMRect;
    over(button);
    act(() => void jest.advanceTimersByTime(HOVER_LABEL_MS));
    const drawn = document.querySelector<HTMLElement>('[data-testid="hover-label"]')!;
    expect(drawn.textContent).toBe("Map");
    expect(drawn.getAttribute("aria-hidden")).toBe("true");
    expect(parseFloat(drawn.style.top)).toBeLessThan(window.innerHeight - 30);
    expect(parseFloat(drawn.style.left)).toBeLessThan(window.innerWidth);
  });

  test("an × that discards something still says so", () => {
    const button = mount(keyed("Discard what was dictated", "close"));
    over(button);
    expect(said()).toBe("Discard what was dictated");
  });

  test("the × of a tab with unsaved changes gives its warning", () => {
    const button = mount(keyed("Close Roadmap, unsaved changes", "close"));
    over(button);
    expect(said()).toBe("Close Roadmap, unsaved changes");
  });

  test("a switch drawn as an icon is named, and one in a settings row is not", () => {
    const icon = mount(keyed("File tree", "link", { role: "switch" }));
    over(icon);
    expect(said()).toBe("File tree");
    const row = mount(createElement(Pressable, { role: "switch", accessibilityLabel: "Sounds" }));
    over(row);
    expect(said()).toBeNull();
  });

  test("an arrow that opens a menu says what is in it", () => {
    const button = mount(keyed("Sort", "chevronDown", { "aria-expanded": false, "aria-haspopup": "menu" }));
    over(button);
    expect(said()).toBe("Sort");
  });
});

describe("left alone", () => {
  const quiet = (button: HTMLElement) => {
    over(button);
    return said();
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
    expect(said()).toBeNull();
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
    expect(said()).toBeNull();
    expect(button.getAttribute("title")).toBe("Write something first");
  });
});
