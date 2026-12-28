/**
 * @jest-environment jsdom
 */

import { afterEach, expect, jest, test } from "@jest/globals";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Keyboard, Platform } from "react-native";
import type { LiveEditorProps } from "../../features/console/files/LiveEditor.web";
import { PROTOCOL_VERSION } from "../../features/console/files/webview/protocol";

const mockSent: string[] = [];
let mockSay: ((data: string) => void) | null = null;
jest.mock("react-native-webview", () => {
  const { forwardRef, useImperativeHandle } = require("react") as typeof import("react");
  return {
    WebView: forwardRef((props: { onMessage: (event: unknown) => void }, ref: unknown) => {
      mockSay = (data) => props.onMessage({ nativeEvent: { data } });
      useImperativeHandle(ref as never, () => ({ postMessage: (raw: string) => mockSent.push(raw), injectJavaScript: () => {}, reload: () => {} }));
      return null;
    }),
  };
});

/* The app's half by its path: this suite resolves `.web.tsx` first. */
const { LiveEditor } = require("../../features/console/files/LiveEditor.tsx") as { LiveEditor: (props: LiveEditorProps) => ReactNode };

const os = Platform.OS;
afterEach(() => {
  Platform.OS = os;
  jest.restoreAllMocks();
  mockSent.length = 0;
});

/** Whether the note was told to let go of the caret when the keys went away. */
function letGo(on: typeof Platform.OS): boolean {
  Platform.OS = on;
  const heard: Record<string, () => void> = {};
  jest.spyOn(Keyboard, "addListener").mockImplementation(((name: string, run: () => void) => {
    heard[name] = run;
    return { remove() {} };
  }) as never);
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  act(() => root.render(createElement(LiveEditor as never, { value: "Harbor refit\n", editable: true, onChangeText: () => {}, accessibilityLabel: "Harbor refit" })));
  act(() => mockSay?.(JSON.stringify({ v: PROTOCOL_VERSION, type: "ready" })));
  expect(mockSent.join("")).not.toContain('"blur"');
  act(() => (heard.keyboardDidHide ?? heard.keyboardWillHide)?.());
  const told = mockSent.join("").includes('"blur"');
  act(() => root.unmount());
  return told;
}

test("Android's Back takes the caret with the keys, so the note can be swiped again", () => {
  expect(letGo("android")).toBe(true);
});

test("an iPhone's Done does that itself", () => {
  expect(letGo("ios")).toBe(false);
});
