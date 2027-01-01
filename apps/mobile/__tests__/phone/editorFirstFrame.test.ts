/**
 * @jest-environment jsdom
 */
/** A dark phone opens a note dark from the first frame: the page had no colour until its editor started, and flashed white. */
import { afterEach, describe, expect, jest, test } from "@jest/globals";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { LiveEditorProps } from "../../features/console/files/LiveEditor.web";
import { firstFrameScript } from "../../features/console/files/webview/host";

const mockSeen: Record<string, unknown>[] = [];
jest.mock("react-native-webview", () => {
  const { createElement: h, forwardRef: fwd, useImperativeHandle: handle } = require("react") as typeof import("react");
  const { View } = require("react-native") as typeof import("react-native");
  return {
    WebView: fwd((props: Record<string, unknown>, ref: unknown) => {
      mockSeen.push(props);
      handle(ref as never, () => ({ injectJavaScript: () => {}, postMessage: () => {}, reload: () => {} }));
      return h(View, { testID: "webview-stub" });
    }),
  };
});
const { LiveEditor } = require("../../features/console/files/LiveEditor.tsx") as { LiveEditor: (props: LiveEditorProps) => ReactNode };

const run = (script: string) => void new Function(script)();
const page = document.documentElement;
afterEach(() => {
  page.removeAttribute("style");
  mockSeen.length = 0;
});

describe("the script that runs ahead of the page", () => {
  test("gives it the note's ground and ink", () => {
    run(firstFrameScript({ "--lp-bg": "#101010", "--lp-content": "#fafafa" }));
    expect([page.style.getPropertyValue("--lp-bg"), page.style.getPropertyValue("--lp-content")]).toEqual(["#101010", "#fafafa"]);
    // jsdom drops a `var()` it is given, so the script itself is read.
    expect(firstFrameScript({ "--lp-bg": "#101010" })).toMatch(/background[^;]*var\(--lp-bg\)/);
  });

  // Sabotage: write the colour itself and the page stays dark after the phone turns light.
  test("names no colour of its own, so a later change of theme is followed", () => {
    expect(firstFrameScript({ "--lp-bg": "#101010" }).match(/#101010/g)).toHaveLength(1);
  });

  test("sets only the editor's own names, and no value can end the script", () => {
    (globalThis as { broken?: boolean }).broken = undefined;
    run(firstFrameScript({ "--lp-mono": "\"Menlo\", </script> \u2028 ';globalThis.broken=true;'", color: "red", "--other": "red" }));
    expect((globalThis as { broken?: boolean }).broken).toBeUndefined();
    expect([page.style.color, page.style.getPropertyValue("--other")]).toEqual(["", ""]);
    expect(firstFrameScript({ "--lp-mono": "</script>" })).not.toContain("</script");
  });
});

test("the note's web view runs it, and typing neither changes it nor loads the page again", () => {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  const draw = (value: string) => act(() => root.render(createElement(LiveEditor, { value, editable: true, onChange: () => {}, onSave: () => {}, accessibilityLabel: "note" })));
  draw("one");
  draw("one two");
  const before = mockSeen.map((props) => props.injectedJavaScriptBeforeContentLoaded);
  expect(before.length).toBeGreaterThan(1);
  expect(new Set(before).size).toBe(1);
  expect(String(before[0])).toContain("--lp-bg");
  expect(new Set(mockSeen.map((props) => props.source)).size).toBe(1);
  act(() => root.unmount());
  container.remove();
});
