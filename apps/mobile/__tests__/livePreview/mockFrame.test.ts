/**
 * @jest-environment jsdom
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { EditorState } from "@codemirror/state";
import { ensureSyntaxTree } from "@codemirror/language";
import { decorationsFor, markdownLanguage } from "../../features/console/files/livePreview";
import { HtmlPreviewWidget, htmlPreviews } from "../../features/console/files/livePreview/htmlPreview";
import { imageRows } from "../../features/console/files/imageBlock";
import { HEARTBEAT_TIMEOUT_MS, MAX_HEIGHT, MIN_HEIGHT, readFrameMessage, renderMessage, sandboxOrigin, themeMessage } from "../../features/console/files/mockFrame/bridge";
import { BEZEL, INLINE_PHONE_MAX, PHONE_MARGIN, PHONE_READER_MAX, deviceWord, fullLayout, initialMode, inlineLayout, inlinePhoneWidth, pinShows } from "../../features/console/files/mockFrame/device";
import { mockEmbedDevice } from "../../features/console/files/mockFrame/embedName";
import { htmlPreviewDevice } from "../../features/console/files/livePreview/htmlPreview";
import { forgetDeviceChoices } from "../../features/console/files/mockFrame/stage";
import { mockHost, readMockFile, setMockReader, setMockTheme, themeOfGround, type MockHost } from "../../features/console/files/mockFrame/host";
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

  test("the render message carries the mock, a safe id and the look, nothing else", () => {
    expect(renderMessage("m1", "<p>x</p>")).toEqual({ v: 1, type: "context-embed:render", id: "m1", html: "<p>x</p>" });
    expect(renderMessage("m1", "<p>x</p>", { theme: "light", ground: true })).toEqual({ v: 1, type: "context-embed:render", id: "m1", html: "<p>x</p>", theme: "light", ground: true });
    expect(themeMessage("dark")).toEqual({ v: 1, type: "context-embed:theme", theme: "dark" });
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

  test("a palette's theme is its ground's: the app's dark and light", () => {
    expect(themeOfGround("#100F0E")).toBe("dark");
    expect(themeOfGround("#FFFDF9")).toBe("light");
  });
});

describe("devices", () => {
  test("the info string and the embed's alias name the device; height= alone is the plain frame", () => {
    expect(htmlPreviewDevice("html-preview mobile")).toBe("mobile");
    expect(htmlPreviewDevice("html-preview height=300 desktop")).toBe("desktop");
    expect(htmlPreviewDevice("html-preview")).toBeUndefined();
    // The tag itself is never the word.
    expect(htmlPreviewDevice("mobile")).toBeUndefined();
    expect(mockEmbedDevice("![[checkout.html|mobile]]")).toBe("mobile");
    expect(mockEmbedDevice("![[checkout.html|Desktop]]")).toBe("desktop");
    expect(mockEmbedDevice("![[checkout.html|a caption]]")).toBeNull();
    expect(mockEmbedDevice("![[checkout.html]]")).toBeNull();
    expect(deviceWord("x | mobile")).toBe("mobile");
    expect(initialMode("mobile", 300)).toBe("mobile");
    expect(initialMode(null, undefined)).toBe("desktop");
    expect(initialMode(null, 202)).toBe("plain");
  });

  test("on a phone a Desktop mock opens on Mobile, so it is never a 1440 page drawn at a quarter size (N-B1)", () => {
    // 390 wide: the fence's own Desktop, and a fence with no word, both open on the phone.
    expect(initialMode("desktop", undefined, 390)).toBe("mobile");
    expect(initialMode(null, undefined, 390)).toBe("mobile");
    // The edge is a phone with its bezel and margin (446): one pixel wider keeps Desktop, as a tablet or laptop does.
    expect(PHONE_READER_MAX).toBe(390 + BEZEL * 2 + PHONE_MARGIN * 2);
    expect(initialMode("desktop", undefined, PHONE_READER_MAX)).toBe("mobile");
    expect(initialMode("desktop", undefined, PHONE_READER_MAX + 1)).toBe("desktop");
    expect(initialMode("desktop", undefined, 1440)).toBe("desktop");
    // Nothing else moves: a Mobile mock stays Mobile, a fixed-height chart stays plain, an unknown width changes nothing.
    expect(initialMode("mobile", undefined, 1440)).toBe("mobile");
    expect(initialMode(null, 202, 390)).toBe("plain");
    expect(initialMode("desktop", undefined, undefined)).toBe("desktop");
    expect(initialMode("desktop", undefined, 0)).toBe("desktop");
  });

  test("inline, Desktop is 1440 by 900 scaled to the column at 16:10, and Mobile a 390 by 844 phone centred", () => {
    expect(inlineLayout("desktop", 720, 2000)).toEqual({ scale: 0.5, width: 1440, height: 900, left: 0, top: 0, stageHeight: 450 });
    // A wide column under a short window: narrower, centred, never taller than the cap.
    const capped = inlineLayout("desktop", 1440, 450);
    expect([capped.scale, capped.stageHeight, capped.left]).toEqual([0.5, 450, 360]);
    const phone = inlineLayout("mobile", 720, 2000);
    expect([phone.width, phone.height]).toEqual([390, 844]);
    // As tall as fits in 720 less its margins, and centred in the column.
    expect(phone.stageHeight).toBeLessThanOrEqual(720);
    expect(phone.left + (390 * phone.scale) / 2).toBeCloseTo(360, 0);
  });

  test("inline, a phone is at most 640 tall and its stage only as wide as the phone, so the box hugs it", () => {
    expect(INLINE_PHONE_MAX).toBe(640);
    // A tall window: the stage stops at 640, the phone scaled to fit under it, and full screen is full size.
    const phone = inlineLayout("mobile", 800, 2000);
    expect(phone.stageHeight).toBeLessThanOrEqual(640);
    expect(fullLayout("mobile", 1440, 2000, false).scale).toBe(1);
    // The stage is the phone and its margin: no wide gutters in an 800 column.
    const width = inlinePhoneWidth(800, 2000);
    expect(width).toBe(Math.ceil((390 + BEZEL * 2) * phone.scale + PHONE_MARGIN * 2));
    expect(width).toBeLessThan(360);
    // Laid out in that stage, the phone sits at its margin, at the same scale.
    const hugged = inlineLayout("mobile", width, 2000);
    expect(hugged.scale).toBe(phone.scale);
    expect(hugged.left).toBeCloseTo(PHONE_MARGIN + BEZEL * phone.scale, 0);
    // A column narrower than the phone keeps the column's width.
    expect(inlinePhoneWidth(200, 2000)).toBeLessThanOrEqual(200);
  });

  test("full screen, Desktop fills the window edge to edge; pinning, it is exactly 1440 by 900; Mobile is the phone, never larger than life", () => {
    // 1920 by 1036 under the bar: 1440 wide at 4/3, as tall as the window allows, so nothing is blank below.
    const fill = fullLayout("desktop", 1920, 1036, false);
    expect([fill.scale, fill.width, fill.height, fill.left, fill.top]).toEqual([1.333, 1440, 777, 0, 0]);
    expect(fill.height * fill.scale).toBeGreaterThanOrEqual(1035);
    const exact = fullLayout("desktop", 1920, 1036, true);
    expect([exact.width, exact.height]).toEqual([1440, 900]);
    expect(exact.scale).toBeCloseTo(1036 / 900, 3);
    expect(exact.left).toBeGreaterThan(0);
    const phone = fullLayout("mobile", 1920, 1036, false);
    expect(phone.scale).toBeLessThanOrEqual(1);
    expect(phone.left + (390 * phone.scale) / 2).toBeCloseTo(960, 0);
  });

  test("a pin shows only on its own device, and a pin with none is Desktop's", () => {
    expect(pinShows(undefined, "desktop")).toBe(true);
    expect(pinShows("desktop", "plain")).toBe(true);
    expect(pinShows("mobile", "desktop")).toBe(false);
    expect(pinShows("mobile", "mobile")).toBe(true);
    expect(pinShows(undefined, "mobile")).toBe(false);
  });
});

describe("the frame", () => {
  afterEach(() => {
    jest.useRealTimers();
    document.body.replaceChildren();
    forgetDeviceChoices();
    setMockTheme("dark");
  });

  function mount(widget: MockFrameWidget): { block: HTMLElement; frame: () => HTMLIFrameElement | null } {
    const scroller = document.createElement("div");
    scroller.className = "cm-scroller";
    const block = widget.toDOM();
    scroller.append(block);
    document.body.append(scroller);
    // A mock is drawn still until Run (`mockRun.test.ts`); these are about the running one.
    block.querySelector<HTMLButtonElement>(".cm-lp-mock-run")?.click();
    return { block, frame: () => block.querySelector("iframe") };
  }

  function fromFrame(frame: HTMLIFrameElement, data: object): void {
    window.dispatchEvent(new MessageEvent("message", { data, origin: "null", source: frame.contentWindow }));
  }

  test("the frame is sandboxed to scripts alone, on the sandbox Worker, on a 1440 by 900 desktop scaled to the column", () => {
    const { block, frame } = mount(new MockFrameWidget("mock", { kind: "inline", html: "<p>x</p>" }, hostWith()));
    const iframe = frame()!;
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
    expect(iframe.getAttribute("src")).toBe(`${ORIGIN}/v1/frame`);
    expect(iframe.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(iframe.hasAttribute("srcdoc")).toBe(false);
    // jsdom measures nothing, so the column is the 720 the widget guesses: 1440 by 900 at a half, 450 tall in the note.
    const body = block.querySelector<HTMLElement>(".cm-lp-mock-body")!;
    const screen = block.querySelector<HTMLElement>(".cm-lp-mock-screen")!;
    expect(iframe.parentElement).toBe(screen);
    expect([screen.style.width, screen.style.height, screen.style.transform]).toEqual(["1440px", "900px", "scale(0.5)"]);
    expect(body.style.height).toBe("450px");
    expect(block.querySelector(".cm-lp-mock-name")!.textContent).toBe("mock");
    expect(block.querySelector(".cm-lp-mock-state")!.textContent).toBe("Live");
    // The switch, before Comment's place, with Desktop chosen.
    const devices = [...block.querySelectorAll<HTMLButtonElement>(".cm-lp-mock-device")];
    expect(devices.map((button) => [button.textContent, button.getAttribute("aria-selected")])).toEqual([["Desktop", "true"], ["Mobile", "false"]]);
  });

  test("Mobile is a 390 by 844 phone in its bezel; switching restyles the same frame and never reloads it", () => {
    const { block, frame } = mount(new MockFrameWidget("mock", { kind: "inline", html: "<p>x</p>" }, hostWith()));
    const iframe = frame()!;
    const src = iframe.getAttribute("src");
    block.querySelector<HTMLButtonElement>('.cm-lp-mock-device[data-device="mobile"]')!.click();
    const screen = block.querySelector<HTMLElement>(".cm-lp-mock-screen")!;
    expect([screen.style.width, screen.style.height]).toEqual(["390px", "844px"]);
    expect(block.querySelector(".cm-lp-mock-phone")).not.toBeNull();
    expect(block.querySelector(".cm-lp-mock")!.getAttribute("data-mode")).toBe("mobile");
    // Inline, the box hugs the phone: centred, its stage given the phone's width.
    expect(block.querySelector(".cm-lp-mock")!.classList.contains("is-phone-inline")).toBe(true);
    expect(block.querySelector<HTMLElement>(".cm-lp-mock-body")!.style.width).toMatch(/^\d+px$/);
    expect(frame()).toBe(iframe);
    expect(iframe.getAttribute("src")).toBe(src);
    // A redraw of the same mock (a keystroke elsewhere in the note) keeps the reader's choice.
    const again = mount(new MockFrameWidget("mock", { kind: "inline", html: "<p>x</p>" }, hostWith()));
    expect(again.block.querySelector(".cm-lp-mock")!.getAttribute("data-mode")).toBe("mobile");
    block.querySelector<HTMLButtonElement>('.cm-lp-mock-device[data-device="desktop"]')!.click();
    expect(block.querySelector(".cm-lp-mock-phone")).toBeNull();
    expect(screen.style.width).toBe("1440px");
    expect(block.querySelector(".cm-lp-mock")!.classList.contains("is-phone-inline")).toBe(false);
    expect(block.querySelector<HTMLElement>(".cm-lp-mock-body")!.style.width).toBe("");
  });

  test("the page is drawn in the viewer's theme on the app's ground, and told when the theme changes, without a reload", () => {
    setMockTheme("light");
    const { frame } = mount(new MockFrameWidget("mock", { kind: "inline", html: "<p>x</p>" }, hostWith()));
    const iframe = frame()!;
    const posted: unknown[] = [];
    jest.spyOn(iframe.contentWindow!, "postMessage").mockImplementation((message: unknown) => {
      posted.push(message);
    });
    fromFrame(iframe, { v: 1, type: "context-embed:ready" });
    expect(posted[0]).toMatchObject({ type: "context-embed:render", html: "<p>x</p>", theme: "light", ground: true });
    setMockTheme("dark");
    expect(posted[1]).toEqual({ v: 1, type: "context-embed:theme", theme: "dark" });
    expect(frame()).toBe(iframe);
  });

  test("a fence with height= and no device is the plain frame: its height, white ground, no switch", () => {
    const { block, frame } = mount(new MockFrameWidget("mock", { kind: "inline", html: "<p>chart</p>" }, hostWith(), 202));
    const iframe = frame()!;
    const posted: unknown[] = [];
    jest.spyOn(iframe.contentWindow!, "postMessage").mockImplementation((message: unknown) => {
      posted.push(message);
    });
    expect(block.querySelector(".cm-lp-mock-devices")).toBeNull();
    expect(block.querySelector<HTMLElement>(".cm-lp-mock-body")!.style.height).toBe("202px");
    fromFrame(iframe, { v: 1, type: "context-embed:ready" });
    const message = posted[0] as { html: string; ground: boolean };
    expect(message.ground).toBe(false);
    expect(message.html).toBe("<style>html{color-scheme:light;background:white}</style><p>chart</p>");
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

  test("the page's own size never moves the frame or the reader: a device's viewport is the device's", () => {
    const { block, frame } = mount(new MockFrameWidget("mock", { kind: "inline", html: "<p>x</p>" }, hostWith()));
    const iframe = frame()!;
    jest.spyOn(iframe.contentWindow!, "postMessage").mockImplementation(() => undefined);
    const scroller = block.closest(".cm-scroller") as HTMLElement;
    scroller.scrollTop = 1000;
    const body = block.querySelector<HTMLElement>(".cm-lp-mock-body")!;
    const before = body.style.height;
    fromFrame(iframe, { v: 1, type: "context-embed:ready" });
    const id = (iframe.contentWindow!.postMessage as jest.Mock).mock.calls[0]![0] as { id: string };
    fromFrame(iframe, { v: 1, type: "context-embed:size", id: id.id, height: 200 });
    expect(body.style.height).toBe(before);
    expect(scroller.scrollTop).toBe(1000);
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
    // Reload draws it still again: it runs only by Run.
    block.querySelector<HTMLButtonElement>(".cm-lp-mock-reload")!.click();
    expect(frame()!.getAttribute("sandbox")).toBe("");
    block.querySelector<HTMLButtonElement>(".cm-lp-mock-run")!.click();
    expect(frame()!.getAttribute("sandbox")).toBe("allow-scripts");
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
