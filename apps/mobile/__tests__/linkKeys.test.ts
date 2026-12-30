/**
 * @jest-environment jsdom
 */

/**
 * ENTER OPENS A LINK (SUPA-344).
 *
 * react-native-web leaves Enter on `role="link"` to the browser, which does
 * nothing for a link with no address. When the folder and meeting rows became
 * links, they took the focus and could not be opened from the keyboard.
 */

import { afterEach, beforeAll, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { Pressable, Text } from "react-native";
import { createRoot } from "react-dom/client";
import { PressRow } from "../features/design/components/PressRow";
import { TextLink } from "../features/design/components/TextLink";
import { MeetingRow } from "../features/console/aside/MeetingRows";
import { listenForLinkKeys } from "../features/design/linkKeys";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  listenForLinkKeys();
  listenForLinkKeys();
});

const teardown: (() => void)[] = [];
afterEach(() => {
  while (teardown.length > 0) teardown.pop()?.();
});

function mount(element: ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  teardown.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  return (testID: string) => container.querySelector(`[data-testid="${testID}"]`) as HTMLElement;
}

const key = (node: HTMLElement, init: KeyboardEventInit) =>
  act(() => {
    node.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
    node.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, cancelable: true, ...init }));
  });

describe("Enter on a link", () => {
  test("opens a row once per press, and a button inside the row keeps its own Enter", () => {
    const open = jest.fn();
    const find = mount(
      createElement(PressRow, {
        role: "link",
        onPress: open,
        accessibilityLabel: "Harbor, folder",
        testID: "row",
        children: createElement(Pressable, { role: "button", testID: "inner", onPress: () => {} }, createElement(Text, null, "x")),
      }),
    );
    key(find("row"), { key: "Enter" });
    expect(open).toHaveBeenCalledTimes(1);
    key(find("row"), { key: "Enter" });
    expect(open).toHaveBeenCalledTimes(2);
    key(find("inner"), { key: "Enter" });
    key(find("row"), { key: "Tab" });
    key(find("row"), { key: "Enter", metaKey: true });
    key(find("row"), { key: "Enter", repeat: true });
    expect(open).toHaveBeenCalledTimes(2);
  });

  test("opens a meeting row and a word drawn as a link, once each", () => {
    const join = jest.fn();
    const row = mount(createElement(MeetingRow, { when: "Now", title: "Standup", onPress: join, accessibilityLabel: "Join: Standup", end: null, testID: "meeting" }));
    key(row("meeting"), { key: "Enter" });
    expect(join).toHaveBeenCalledTimes(1);

    const go = jest.fn();
    const link = mount(createElement(TextLink, { label: "Send a new code", onPress: go, testID: "word" }));
    key(link("word"), { key: "Enter" });
    expect(go).toHaveBeenCalledTimes(1);
  });

  test("does nothing on a disabled link, or while a menu has the keyboard", () => {
    const go = jest.fn();
    const off = mount(createElement(TextLink, { label: "Off", onPress: go, disabled: true, testID: "off" }));
    key(off("off"), { key: "Enter" });

    const on = mount(createElement(TextLink, { label: "On", onPress: go, testID: "on" }));
    const menu = (event: Event) => event.stopPropagation();
    document.addEventListener("keydown", menu, true);
    key(on("on"), { key: "Enter" });
    document.removeEventListener("keydown", menu, true);
    expect(go).not.toHaveBeenCalled();
    key(on("on"), { key: "Enter" });
    expect(go).toHaveBeenCalledTimes(1);
  });
});
