/**
 * @jest-environment jsdom
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { EditorState } from "@codemirror/state";
import { inlineMockRefusal } from "@context/shared/src/htmlMocks.cjs";
import { decorationsFor, HtmlPreviewWidget, markdownLanguage } from "../../features/console/files/livePreview";
import { READY_TIMEOUT_MS } from "../../features/console/files/mockFrame/bridge";
import { mockHost } from "../../features/console/files/mockFrame/host";
import { configuredStillOrigin, HtmlBlockWidget, stillHost } from "../../features/console/files/mockFrame/still";
import { MockFrameWidget } from "../../features/console/files/mockFrame/widget";
import { parsed } from "./fixtures";

/**
 * AN AUTHOR'S HTML WITH ITS SCRIPTS OFF (`docs/decisions/app-and-console/html-blocks.md`).
 *
 * What the app builds and says. That nothing in it runs is a browser's to show:
 * `e2e/webkit/htmlBlockFrame.spec.ts`, since jsdom enforces no sandbox.
 *
 * Sabotage record (applied, seen failing, reverted):
 * 1. a still `srcdoc` frame drawn when no address is named → "with no separate address…" fails;
 * 2. the window check dropped → "hands the HTML over only when its own frame is ready" fails.
 */

const ORIGIN = "https://context-embed.example.workers.dev";
const BLOCK = ["# Note", "", "```html-block height=200", "<b onclick=\"PWNED=1\">hi</b>", "```", "", "after"].join("\n");
const MOCK = BLOCK.replace("html-block", "html-preview");

function widgets(doc: string, { still = ORIGIN as string | null, mocks = false, cursor = doc.length } = {}): unknown[] {
  const state = parsed(EditorState.create({
    doc,
    selection: { anchor: cursor },
    extensions: [
      markdownLanguage(),
      ...(still === null ? [] : [stillHost.of(still)]),
      ...(mocks ? [mockHost.of({ origin: ORIGIN, notePath: () => "a.md", read: async () => null })] : []),
    ],
  }));
  const found: unknown[] = [];
  decorationsFor(state).between(0, doc.length, (_from, _to, value) => {
    const widget = (value.spec as { widget?: unknown }).widget;
    if ([HtmlBlockWidget, HtmlPreviewWidget, MockFrameWidget].some((kind) => widget instanceof kind)) found.push(widget);
  });
  return found;
}

function mounted(): { block: HTMLElement; frame: HTMLIFrameElement; posted: unknown[]; widget: HtmlBlockWidget } {
  const widget = widgets(BLOCK)[0] as HtmlBlockWidget;
  const block = widget.toDOM();
  document.body.append(block);
  const frame = block.querySelector("iframe")!;
  const posted: unknown[] = [];
  jest.spyOn(frame.contentWindow!, "postMessage").mockImplementation(((data: unknown) => void posted.push(data)) as never);
  return { block, frame, posted, widget };
}

const say = (source: unknown, origin = "null", type = "context-embed:ready") =>
  window.dispatchEvent(new MessageEvent("message", { data: { v: 1, type }, origin, source: source as Window }));

afterEach(() => {
  document.body.replaceChildren();
  jest.useRealTimers();
});

describe("html-block fences", () => {
  test("are framed on the separate address, with no more than our page needs", () => {
    const { block, frame } = mounted();
    expect(frame.getAttribute("src")).toBe(`${ORIGIN}/v1/still`);
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.hasAttribute("srcdoc")).toBe(false);
    // The author's markup is nowhere in the app's own document.
    expect(block.innerHTML).not.toContain("PWNED");
    expect(block.textContent).toBe("HTMLScripts off");
  });

  test("hands the HTML over only when its own frame is ready, and to a reloaded frame again", () => {
    const { frame, posted, widget, block } = mounted();
    say(window);
    say(frame.contentWindow, "https://evil.test");
    say(frame.contentWindow, "null", "context-embed:beat");
    expect(posted).toEqual([]);
    say(frame.contentWindow);
    expect(posted).toEqual([{ v: 1, type: "context-embed:still", html: '<b onclick="PWNED=1">hi</b>' }]);
    say(frame.contentWindow);
    expect(posted).toHaveLength(2);
    widget.destroy(block);
    say(frame.contentWindow);
    expect(posted).toHaveLength(2);
  });

  test("with no separate address, stay code: never a frame on the app's own address", () => {
    expect(widgets(BLOCK, { still: null })).toEqual([]);
    // Nor when only the live mocks have a host.
    expect(widgets(BLOCK, { still: null, mocks: true })).toEqual([]);
  });

  test("say so when the address does not answer", () => {
    jest.useFakeTimers();
    const { block } = mounted();
    jest.advanceTimersByTime(READY_TIMEOUT_MS + 1);
    expect(block.querySelector("iframe")).toBeNull();
    expect(block.textContent).toContain("could not be loaded");
  });

  test("give their source back under the caret, and a plain html fence is still a quote", () => {
    expect(widgets(BLOCK, { cursor: BLOCK.indexOf("onclick") })).toEqual([]);
    expect(widgets(BLOCK.replace("html-block", "html"))).toEqual([]);
  });

  test("leave html-preview exactly as it was, live and still", () => {
    expect(widgets(MOCK, { mocks: true })).toEqual([expect.any(MockFrameWidget)]);
    expect(widgets(MOCK)).toEqual([expect.any(HtmlPreviewWidget)]);
    // And neither is ever drawn as the other.
    expect(widgets(BLOCK, { mocks: true })).toEqual([expect.any(HtmlBlockWidget)]);
  });

  test("a build's address is never the app's own", () => {
    const before = { ...process.env };
    try {
      delete process.env.EXPO_PUBLIC_EMBED_SANDBOX_ORIGIN;
      process.env.EXPO_PUBLIC_HTML_BLOCK_ORIGIN = "https://context.lc";
      expect(configuredStillOrigin()).toBeNull();
      process.env.EXPO_PUBLIC_EMBED_SANDBOX_ORIGIN = ORIGIN;
      expect(configuredStillOrigin()).toBe(ORIGIN);
    } finally {
      process.env = before;
    }
  });

  test("one over 50 KB is refused at save, and never sent to a file that would run it", () => {
    const refusal = inlineMockRefusal(`\`\`\`html-block\n${"x".repeat(51 * 1024)}\n\`\`\`\n`);
    expect(refusal).toContain("html-block at line 1 is 51 KB");
    expect(refusal).not.toContain(".html");
    expect(inlineMockRefusal(BLOCK)).toBeNull();
  });
});
