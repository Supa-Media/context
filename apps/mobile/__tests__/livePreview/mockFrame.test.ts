/**
 * @jest-environment jsdom
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { EditorState } from "@codemirror/state";
import { ensureSyntaxTree } from "@codemirror/language";
import { decorationsFor, markdownLanguage } from "../../features/console/files/livePreview";
import { HtmlPreviewWidget, htmlPreviews } from "../../features/console/files/livePreview/htmlPreview";
import { imageRows } from "../../features/console/files/imageBlock";
import {
  DEFAULT_HEIGHT,
  HEARTBEAT_TIMEOUT_MS,
  MAX_HEIGHT,
  MIN_HEIGHT,
  readFrameMessage,
  renderMessage,
  sandboxOrigin,
  scrollCorrection,
} from "../../features/console/files/mockFrame/bridge";
import { mockHost, readMockFile, setMockReader, type MockHost } from "../../features/console/files/mockFrame/host";
import { MockFrameWidget, MockGapWidget } from "../../features/console/files/mockFrame/widget";

/**
 * LIVE MOCKS IN THE NOTE (`docs/decisions/app-and-console/live-mocks.md`).
 *
 * What jsdom can prove is here: which fences and embeds are drawn, the frame's
 * attributes, that the app believes nothing from the frame but its own window
 * with an opaque origin in the schema, that it posts the mock once and only
 * after the shell is ready, that a resize keeps the reader's place, and the
 * watchdog. That the Worker's CSP holds is `infra/embed-sandbox`'s tests; jsdom
 * loads no frames.
 *
 * Sabotage record (temporary local edits, reverted; the named cases failed):
 * 1. `readFrameMessage` without the `event.source` check: "only the frame's own window…" fails.
 * 2. `htmlPreviews` without the closed-fence check: "an unclosed fence is code…" fails.
 * 3. The `sandbox` attribute with `allow-same-origin` added: "the frame is sandboxed to scripts alone…" fails.
 */

const ORIGIN = "https://context-embed.example.workers.dev";

function hostWith(read: MockHost["read"] = async () => null, notePath = "projects/app.md"): MockHost {
  return { origin: ORIGIN, notePath: () => notePath, read };
}

function stateFor(doc: string, cursor: number, host: MockHost | null = hostWith()): EditorState {
  const state = EditorState.create({
    doc,
    selection: { anchor: Math.max(0, Math.min(cursor, doc.length)) },
    extensions: [markdownLanguage(), ...(host === null ? [] : [mockHost.of(host)])],
  });
  if (ensureSyntaxTree(state, state.doc.length, 10_000) === null) throw new Error("did not parse");
  return state.update({}).state;
}

function widgetsIn(state: EditorState): unknown[] {
  const found: unknown[] = [];
  decorationsFor(state).between(0, state.doc.length, (_from, _to, value) => {
    const widget = (value.spec as { widget?: unknown }).widget;
    if (widget instanceof MockFrameWidget || widget instanceof MockGapWidget || widget instanceof HtmlPreviewWidget) found.push(widget);
  });
  return found;
}

const MOCK = ["# App", "", "```html-preview", "<button onclick=\"this.textContent='hi'\">Go</button>", "```", "", "## After"].join("\n");

describe("which mocks are drawn", () => {
  test("an html-preview fence runs live where a host gives the sandbox, and is the still preview where none does", () => {
    expect(widgetsIn(stateFor(MOCK, 0)).map((w) => w?.constructor)).toEqual([MockFrameWidget]);
    expect(widgetsIn(stateFor(MOCK, 0, null)).map((w) => w?.constructor)).toEqual([HtmlPreviewWidget]);
  });

  test("a plain html fence is quoted code, never a mock", () => {
    const quoted = MOCK.replace("```html-preview", "```html");
    expect(widgetsIn(stateFor(quoted, 0))).toEqual([]);
  });

  test("an unclosed fence is code: it is not drawn, and the headings after it are still the note's", () => {
    const open = ["# Top", "", "```html-preview", "<h1>half typed</h1>", "", "## Still here", "", "### And here"].join("\n");
    const state = stateFor(open, 0);
    expect(htmlPreviews(state)).toEqual([]);
    expect(widgetsIn(state)).toEqual([]);
  });

  test("an inline mock over 50 KB stays code", () => {
    const big = ["```html-preview", `<p>${"y".repeat(51 * 1024)}</p>`, "```", "", "after"].join("\n");
    expect(htmlPreviews(stateFor(big, big.length))).toEqual([]);
  });

  test("a ![[name.html]] line is a live mock, never a broken picture, and a climbing name is a gap", () => {
    const doc = ["# App", "", "![[mock.html]]", "", "![[../secret.html]]", "", "end"].join("\n");
    const state = stateFor(doc, doc.length);
    expect(widgetsIn(state).map((w) => w?.constructor)).toEqual([MockFrameWidget, MockGapWidget]);
    expect(imageRows(state)).toEqual([]);
    // No host (the phone's web view): the line stays text, and still not a broken picture.
    expect(widgetsIn(stateFor(doc, doc.length, null))).toEqual([]);
  });

  test("the caret on the embed line gives the text back", () => {
    const doc = ["# App", "", "![[mock.html]]", "", "end"].join("\n");
    expect(widgetsIn(stateFor(doc, doc.indexOf("mock")))).toEqual([]);
  });
});

describe("what the app believes from a frame", () => {
  const frame = {};
  const event = (data: unknown, source: unknown = frame, origin = "null") => ({ data, source, origin });

  test("only the frame's own window, with the sandbox's opaque origin", () => {
    const ready = { v: 1, type: "context-embed:ready" };
    expect(readFrameMessage(event(ready), frame, "m1")).toEqual({ type: "ready" });
    expect(readFrameMessage(event(ready, {}), frame, "m1")).toBeNull();
    expect(readFrameMessage(event(ready, frame, "https://context.lc"), frame, "m1")).toBeNull();
    expect(readFrameMessage(event(ready, frame, ORIGIN), frame, "m1")).toBeNull();
    expect(readFrameMessage(event(ready), null, "m1")).toBeNull();
  });

  test("only listed types, versioned, for this mock's id; a height is finite and clamped", () => {
    const size = (height: unknown, id = "m1") => event({ v: 1, type: "context-embed:size", id, height });
    expect(readFrameMessage(size(300.4), frame, "m1")).toEqual({ type: "size", id: "m1", height: 300 });
    expect(readFrameMessage(size(1e9), frame, "m1")).toEqual({ type: "size", id: "m1", height: MAX_HEIGHT });
    expect(readFrameMessage(size(-1), frame, "m1")).toEqual({ type: "size", id: "m1", height: MIN_HEIGHT });
    expect(readFrameMessage(size("300px"), frame, "m1")).toBeNull();
    expect(readFrameMessage(size(Number.NaN), frame, "m1")).toBeNull();
    expect(readFrameMessage(size(300, "m2"), frame, "m1")).toBeNull();
    expect(readFrameMessage(event({ v: 2, type: "context-embed:beat", id: "m1" }), frame, "m1")).toBeNull();
    expect(readFrameMessage(event({ v: 1, type: "context-embed:navigate", id: "m1", to: "https://evil.test" }), frame, "m1")).toBeNull();
    expect(readFrameMessage(event("context-embed:beat"), frame, "m1")).toBeNull();
  });

  test("the render message carries the mock and a safe id, nothing else", () => {
    expect(renderMessage("m1", "<p>x</p>")).toEqual({ v: 1, type: "context-embed:render", id: "m1", html: "<p>x</p>" });
    expect(() => renderMessage("../x", "")).toThrow();
  });

  test("a sandbox origin is https (or local), and never the app's own site", () => {
    expect(sandboxOrigin(`${ORIGIN}/path`)).toBe(ORIGIN);
    expect(sandboxOrigin("http://localhost:8787")).toBe("http://localhost:8787");
    expect(sandboxOrigin("https://context.lc")).toBeNull();
    expect(sandboxOrigin("https://embed.staging.context.lc")).toBeNull();
    expect(sandboxOrigin("http://embed.example.test")).toBeNull();
    expect(sandboxOrigin("javascript:alert(1)")).toBeNull();
    expect(sandboxOrigin(undefined)).toBeNull();
  });

  test("a resize above the reader moves the scroller by the same amount; on screen or below, nothing moves", () => {
    expect(scrollCorrection(100, 400, 250)).toBe(250);
    expect(scrollCorrection(500, 400, 250)).toBe(0);
    expect(scrollCorrection(100, 400, -50)).toBe(-50);
  });
});

describe("the frame", () => {
  afterEach(() => {
    jest.useRealTimers();
    document.body.replaceChildren();
  });

  function mount(widget: MockFrameWidget): { block: HTMLElement; frame: () => HTMLIFrameElement | null } {
    const scroller = document.createElement("div");
    scroller.className = "cm-scroller";
    const block = widget.toDOM();
    scroller.append(block);
    document.body.append(scroller);
    return { block, frame: () => block.querySelector("iframe") };
  }

  function fromFrame(frame: HTMLIFrameElement, data: object): void {
    window.dispatchEvent(new MessageEvent("message", { data, origin: "null", source: frame.contentWindow }));
  }

  test("the frame is sandboxed to scripts alone, on the sandbox Worker, at a reserved height", () => {
    const { block, frame } = mount(new MockFrameWidget("mock", { kind: "inline", html: "<p>x</p>" }, hostWith()));
    const iframe = frame()!;
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
    expect(iframe.getAttribute("src")).toBe(`${ORIGIN}/v1/frame`);
    expect(iframe.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(iframe.hasAttribute("srcdoc")).toBe(false);
    expect(block.querySelector<HTMLElement>(".cm-lp-mock-body")!.style.height).toBe(`${Math.min(DEFAULT_HEIGHT, Math.floor(window.innerHeight * 0.8))}px`);
    expect(block.querySelector(".cm-lp-mock-name")!.textContent).toBe("mock");
    expect(block.querySelector(".cm-lp-mock-state")!.textContent).toBe("Live");
  });

  test("the mock is posted once, after the frame's own ready, and to nobody else", () => {
    const { frame } = mount(new MockFrameWidget("mock", { kind: "inline", html: "<p>secret mock</p>" }, hostWith()));
    const iframe = frame()!;
    const posted: unknown[] = [];
    jest.spyOn(iframe.contentWindow!, "postMessage").mockImplementation((message: unknown) => {
      posted.push(message);
    });
    // A ready from some other window, or from a real origin, is not this frame's.
    window.dispatchEvent(new MessageEvent("message", { data: { v: 1, type: "context-embed:ready" }, origin: "null", source: window }));
    window.dispatchEvent(new MessageEvent("message", { data: { v: 1, type: "context-embed:ready" }, origin: ORIGIN, source: iframe.contentWindow }));
    expect(posted).toEqual([]);
    fromFrame(iframe, { v: 1, type: "context-embed:ready" });
    fromFrame(iframe, { v: 1, type: "context-embed:ready" });
    expect(posted).toHaveLength(1);
    const message = posted[0] as { type: string; html: string; id: string };
    expect(message.type).toBe("context-embed:render");
    expect(message.html.endsWith("<p>secret mock</p>")).toBe(true);
  });

  test("a resize above the reader keeps their place", () => {
    const { block, frame } = mount(new MockFrameWidget("mock", { kind: "inline", html: "<p>x</p>" }, hostWith()));
    const iframe = frame()!;
    jest.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(() => undefined);
    const scroller = block.closest(".cm-scroller") as HTMLElement;
    scroller.scrollTop = 1000;
    const body = block.querySelector<HTMLElement>(".cm-lp-mock-body")!;
    // The frame is wholly above the scroller's top edge.
    jest.spyOn(body, "getBoundingClientRect").mockReturnValue({ top: -700, bottom: -80, height: 620 } as DOMRect);
    jest.spyOn(scroller, "getBoundingClientRect").mockReturnValue({ top: 0 } as DOMRect);
    fromFrame(iframe, { v: 1, type: "context-embed:ready" });
    const id = (iframe.contentWindow!.postMessage as jest.Mock).mock.calls[0]![0] as { id: string };
    fromFrame(iframe, { v: 1, type: "context-embed:size", id: id.id, height: 200 });
    expect(body.style.height).toBe("200px");
    expect(scroller.scrollTop).toBe(1000 - 420);
  });

  test("a fence's own height= is kept: a size message does not change it", () => {
    const { block, frame } = mount(new MockFrameWidget("mock", { kind: "inline", html: "<p>x</p>" }, hostWith(), 300));
    const iframe = frame()!;
    jest.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(() => undefined);
    fromFrame(iframe, { v: 1, type: "context-embed:ready" });
    const id = (iframe.contentWindow!.postMessage as jest.Mock).mock.calls[0]![0] as { id: string };
    fromFrame(iframe, { v: 1, type: "context-embed:size", id: id.id, height: 900 });
    expect(block.querySelector<HTMLElement>(".cm-lp-mock-body")!.style.height).toBe("300px");
  });

  test("a mock that stops beating is swapped for a still that says so, at the same height, with Reload", () => {
    jest.useFakeTimers();
    const { block, frame } = mount(new MockFrameWidget("mock", { kind: "inline", html: "<p>x</p>" }, hostWith()));
    const iframe = frame()!;
    jest.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(() => undefined);
    fromFrame(iframe, { v: 1, type: "context-embed:ready" });
    const height = block.querySelector<HTMLElement>(".cm-lp-mock-body")!.style.height;
    jest.advanceTimersByTime(HEARTBEAT_TIMEOUT_MS + 1500);
    expect(frame()).toBeNull();
    expect(block.textContent).toContain("This mock stopped responding");
    expect(block.querySelector(".cm-lp-mock-state")!.textContent).toBe("Still");
    expect(block.querySelector<HTMLElement>(".cm-lp-mock-body")!.style.height).toBe(height);
    // The words and Reload sit together in one centred card, Reload with its glyph (artboard-mocks, "Hung").
    const card = block.querySelector(".cm-lp-mock-stopped > .cm-lp-mock-stopped-card")!;
    expect(card.textContent).toBe("This mock stopped respondingReload");
    expect(card.querySelector(".cm-lp-mock-reload svg")).not.toBeNull();
    block.querySelector<HTMLButtonElement>(".cm-lp-mock-reload")!.click();
    expect(frame()).not.toBeNull();
  });

  test("a mock that keeps beating is left alone", () => {
    jest.useFakeTimers();
    const { frame } = mount(new MockFrameWidget("mock", { kind: "inline", html: "<p>x</p>" }, hostWith()));
    const iframe = frame()!;
    jest.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(() => undefined);
    fromFrame(iframe, { v: 1, type: "context-embed:ready" });
    const { id } = (iframe.contentWindow!.postMessage as jest.Mock).mock.calls[0]![0] as { id: string };
    for (let i = 0; i < 10; i += 1) {
      jest.advanceTimersByTime(1000);
      fromFrame(iframe, { v: 1, type: "context-embed:beat", id });
    }
    expect(frame()).toBe(iframe);
  });

  test("the page the shell writes loads once more and is kept; a document after that has left its page, and is stopped", () => {
    const { block, frame } = mount(new MockFrameWidget("mock", { kind: "inline", html: "<p>x</p>" }, hostWith()));
    const iframe = frame()!;
    jest.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(() => undefined);
    // What a browser does: the shell loads, says ready, writes the mock (document.close fires load again).
    iframe.dispatchEvent(new Event("load"));
    fromFrame(iframe, { v: 1, type: "context-embed:ready" });
    iframe.dispatchEvent(new Event("load"));
    expect(frame()).toBe(iframe);
    iframe.dispatchEvent(new Event("load"));
    expect(frame()).toBeNull();
    expect(block.textContent).toContain("This mock stopped responding");
  });

  test("ready can come before the shell's own load; the written page's load is still the last one allowed", () => {
    const { frame } = mount(new MockFrameWidget("mock", { kind: "inline", html: "<p>x</p>" }, hostWith()));
    const iframe = frame()!;
    jest.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(() => undefined);
    fromFrame(iframe, { v: 1, type: "context-embed:ready" });
    iframe.dispatchEvent(new Event("load"));
    iframe.dispatchEvent(new Event("load"));
    expect(frame()).toBe(iframe);
    iframe.dispatchEvent(new Event("load"));
    expect(frame()).toBeNull();
  });

  test("a frame that loads a second document before it was handed its page is stopped", () => {
    const { frame } = mount(new MockFrameWidget("mock", { kind: "inline", html: "<p>x</p>" }, hostWith()));
    const iframe = frame()!;
    iframe.dispatchEvent(new Event("load"));
    iframe.dispatchEvent(new Event("load"));
    expect(frame()).toBeNull();
  });

  test("a missing (or held back) file is a named gap, and the session never reaches the frame", async () => {
    const asked: string[] = [];
    const { block, frame } = mount(new MockFrameWidget("x.html", { kind: "file", path: "mocks/x.html" }, hostWith(async (path) => (asked.push(path), null))));
    await Promise.resolve();
    await Promise.resolve();
    expect(asked).toEqual(["mocks/x.html"]);
    expect(frame()).toBeNull();
    expect(block.textContent).toBe("Embed not found: mocks/x.html");
  });

  test("the reader file embeds go through is the file browser's while it is set, and nobody's after", async () => {
    const clear = setMockReader(async (path) => `<p>${path}</p>`);
    expect(await readMockFile("a.html")).toBe("<p>a.html</p>");
    clear();
    expect(await readMockFile("a.html")).toBeNull();
    setMockReader(async () => {
      throw new Error("offline");
    })();
    expect(await readMockFile("a.html")).toBeNull();
  });
});
