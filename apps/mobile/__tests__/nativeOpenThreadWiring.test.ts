/**
 * @jest-environment jsdom
 */

/**
 * That the iPhone's editor component is joined to both halves of opening at a comment. `webviewBridge/openThread.test.ts`
 * proves the halves and builds the bridge itself, so it would pass with the component joined to neither.
 */

import { afterEach, expect, jest, test } from "@jest/globals";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { wantThreadIn } from "../features/console/files/comments/wantedThread";
import type { LiveEditorProps } from "../features/console/files/LiveEditor.web";
import { PROTOCOL_VERSION } from "../features/console/files/webview/protocol";

/** The web view, stubbed as `nativePluginSuggestWiring.test.ts` does: what the host posts, and a way to post back. */
// eslint-disable-next-line no-var
var mockWire: { sent: string[]; deliver: (raw: string) => void } = {
  sent: [],
  deliver: () => {},
};

jest.mock("react-native-webview", () => {
  const { createElement: h, forwardRef: fwd, useImperativeHandle: handle } =
    require("react") as typeof import("react");
  const { View: RNView } = require("react-native") as typeof import("react-native");
  return {
    WebView: fwd((props: { onMessage?: (event: unknown) => void }, ref: unknown) => {
      handle(ref as never, () => ({
        injectJavaScript: () => {},
        reload: () => {},
        postMessage: (raw: string) => mockWire.sent.push(raw),
      }));
      const { onMessage } = props;
      mockWire.deliver = (raw: string) => onMessage?.({ nativeEvent: { data: raw } });
      return h(RNView, { testID: "webview-stub" });
    }),
  };
});

const wire = mockWire;

/*
  By its explicit path: this suite resolves `.web.tsx` first, and a bare
  `./LiveEditor` would mount the browser's editor and go green while the half
  under test was never loaded.
*/
const { LiveEditor } = require("../features/console/files/LiveEditor.tsx") as {
  LiveEditor: (props: LiveEditorProps) => ReactNode;
};

const roots: (() => void)[] = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
  wire.sent.length = 0;
  wire.deliver = () => {};
});

test("a link's comment is asked for on the wire, and the page scrolls to where the editor says it is", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(() => act(() => root.unmount()));
  const onScrollBy = jest.fn();
  act(() => {
    root.render(
      createElement(LiveEditor, {
        value: "# Pricing\n",
        editable: true,
        onChange: () => {},
        onSave: () => {},
        accessibilityLabel: "Pricing, note",
        notePath: "pricing.md",
        onScrollBy,
      } as LiveEditorProps),
    );
  });
  act(() => wire.deliver(JSON.stringify({ v: PROTOCOL_VERSION, type: "ready" })));
  act(() => wantThreadIn("pricing.md", "k7f2"));
  expect(wire.sent.map((raw) => JSON.parse(raw))).toContainEqual({ v: PROTOCOL_VERSION, type: "thread", thread: "k7f2" });

  const say = (top: number | null) =>
    act(async () => {
      wire.deliver(JSON.stringify({ v: PROTOCOL_VERSION, type: "thread-at", top }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  await say(null);
  expect(onScrollBy).not.toHaveBeenCalled();
  await say(5000);
  expect(onScrollBy).toHaveBeenCalledTimes(1);
  expect(onScrollBy.mock.calls[0]![0]).toBeGreaterThan(4000);
});
