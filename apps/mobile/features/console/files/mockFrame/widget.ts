/**
 * A live mock in the note: a page of HTML, running in the sandbox Worker's
 * frame, clickable (`docs/decisions/app-and-console/live-mocks.md`).
 *
 * ## The frame
 *
 * `sandbox="allow-scripts"` and nothing else: never `allow-same-origin` (with
 * scripts, a frame could reach `parent.document` and take the attribute off),
 * never `allow-top-navigation` or `allow-popups`. Its `src` is the sandbox
 * Worker on `*.workers.dev`, never this app's site, and the Worker's own CSP
 * repeats the sandbox and refuses every request. The mock is posted to it once
 * it says it is ready; nothing else is ever sent, and no token or session is in
 * reach of the frame.
 *
 * ## Still until Run
 *
 * Every mock is drawn still first: the same page in a frame that allows
 * nothing (`sandbox=""`, `previewDocument`), under a bar with Run and what
 * running it allows. The sandbox Worker's frame is only made by that press, for
 * the page the reader was looking at, and nothing remembers it: a mock drawn
 * again, reloaded or changed starts still.
 *
 * ## The device, and the reader's place
 *
 * A mock is drawn on a device (`device.ts`, `stage.ts`): Desktop, a 1440 by
 * 900 viewport scaled to the note's column, or Mobile, a 390 by 844 phone; the
 * fence's info string or the embed's `|mobile` picks the first one and the
 * header's switch changes it. Its height in the note follows from the column's
 * width, so it is known before anything loads and a mock never resizes itself
 * under the reader.
 *
 * A fence with `height=` and no device word (a meeting summary's chart) is
 * `plain`, the frame it always was: the note's width at that height, on a
 * white ground. Neither kind follows the size the page reports (the shell
 * still sends it, and it still counts as a heartbeat): resizing to the page is
 * what moved the note under the reader, and a device's viewport is the
 * device's.
 *
 * ## The look
 *
 * Every mock is written into the sandbox with Context's look kit ahead of it
 * (`infra/embed-sandbox/kit`) and the viewer's theme on its `<html>`; a device
 * mock's page is painted in the app's colours. A theme change is told to a
 * running mock, which the kit applies; the frame is never reloaded for it.
 *
 * ## A mock that hangs, throws or leaves
 *
 * The page runs in its own frame (and, on a browser with site isolation, its
 * own process), so a throw stays there. A mock that stops beating for
 * `HEARTBEAT_TIMEOUT_MS` is swapped for a still: "This mock stopped
 * responding", with Reload. So is one that loads a second document (it
 * navigated itself away), and a sandbox that never says it is ready. Reload
 * draws it still again, with Run.
 *
 * The header is outside the frame, so a click there reaches the editor and
 * places the caret, which is what brings the fence's source back.
 */

import { EditorView, WidgetType } from "@codemirror/view";
import { MAX_HEIGHT, MIN_HEIGHT, DEFAULT_HEIGHT, FRAME_PATH, READY_TIMEOUT_MS, hasHung, newMockId, readFrameMessage, renderMessage, themeMessage } from "./bridge";
import { iconStrokes } from "../../../design/components/icons/strokes";
import { initialMode, type MockDevice } from "./device";
import { HtmlPreviewWidget, previewDocument } from "../livePreview/htmlPreview";
import { mockTheme, onMockTheme, type MockHost } from "./host";
import { pageHash, pinsKey, type PinView } from "./pinModel";
import { FullScreen } from "./fullscreen";
import { PinLayer } from "./pins";
import { DeviceStage, reservedDeviceHeight } from "./stage";

/** Each drawn mock's pins, by its DOM, so new pins are drawn in place (`updateDOM`). */
const layers = new WeakMap<HTMLElement, PinLayer>();

/** Keyed by the DOM, for the reason `diagram.ts` gives: CodeMirror may destroy a different instance than it drew. */
const teardowns = new WeakMap<HTMLElement, () => void>();

/** Beside Run: what a running mock can do that a still one cannot (Steve Jobs's words, 2026-12-24). */
export const RUN_WARNING = "Once it runs, this mock can send out what's in it and anything you type.";
/** After it, on every still mock: a page its own script draws has nothing to show yet. */
export const RUN_BLANK = "It may look blank until you run it.";
/** The Run bar's height, for the editor's first guess at the block's. */
const RUN_BAR = 40;

/** The drawn state marks (UI guide, section 7): the app's own clock and check icons, never a coloured dot. */
const STATE_MARK_SIZE = 14;
const stateMarkSvg = (name: "clock" | "checkCircle"): string => {
  const paths = iconStrokes(name)
    .map(({ d, weight }) => `<path d="${d}" stroke-width="${12 * weight}"/>`)
    .join("");
  return `<svg viewBox="0 0 100 100" width="${STATE_MARK_SIZE}" height="${STATE_MARK_SIZE}" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
};
const STATE_MARK = { still: stateMarkSvg("clock"), live: stateMarkSvg("checkCircle") } as const;

/** A `plain` mock's light ground (the summaries' charts were drawn on white); the page may override it. */
const PAGE_GROUND = "<style>html{color-scheme:light;background:white}</style>";

export type MockSource = { kind: "inline"; html: string } | { kind: "file"; path: string };

/** A `plain` mock's height in the note: its fence's `height=`, capped at 80% of the window. */
function reservedHeight(fixed: number | undefined): number {
  const cap = typeof window === "undefined" ? MAX_HEIGHT : Math.max(MIN_HEIGHT, Math.floor(window.innerHeight * 0.8));
  return Math.min(cap, fixed ?? DEFAULT_HEIGHT);
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** A mock's pinned comments, for a widget: the name pins call it by, its open pins, and whether this viewer may pin. */
export interface MockPins {
  readonly embed: string;
  readonly pins: readonly PinView[];
  readonly canPin: boolean;
}

const NO_PINS: MockPins = { embed: "", pins: [], canPin: false };

export class MockFrameWidget extends WidgetType {
  constructor(
    /** What the header names: the file, or `mock` for a fence. */
    private readonly name: string,
    private readonly source: MockSource,
    private readonly host: MockHost,
    /** The fence's own `height=`, which fixes the frame of a `plain` mock (one with no device word). */
    private readonly height?: number,
    private readonly pinned: MockPins = NO_PINS,
    /** The device the fence or embed names (`html-preview mobile`, `|mobile`); null leaves Desktop, or `plain` with a height. */
    private readonly device: MockDevice | null = null,
  ) {
    super();
  }

  private get key(): string {
    return this.source.kind === "inline" ? `inline:${this.source.html}` : `file:${this.source.path}`;
  }

  /** Everything that needs a new frame when it changes; pins do not. */
  private get frameKey(): string {
    return JSON.stringify([this.key, this.name, this.height ?? null, this.device, this.host.origin, this.pinned.embed, this.pinned.canPin]);
  }

  /* Compared on what is drawn: a widget new on every keystroke would reload the mock under the reader. */
  eq(other: MockFrameWidget): boolean {
    return other.frameKey === this.frameKey && pinsKey(other.pinned.pins) === pinsKey(this.pinned.pins);
  }

  /* New pins on the same frame are drawn in place: the frame, and the page running in it, stay. */
  updateDOM(dom: HTMLElement): boolean {
    const layer = layers.get(dom);
    if (layer === undefined || dom.dataset.frame !== this.frameKey) return false;
    layer.update(this.pinned.pins);
    return true;
  }

  private get plain(): boolean {
    return this.device === null && this.height !== undefined;
  }

  get estimatedHeight(): number {
    return (this.plain ? reservedHeight(this.height) : reservedDeviceHeight(initialMode(this.device, undefined, typeof window === "undefined" ? undefined : window.innerWidth))) + 36 + RUN_BAR;
  }

  toDOM(): HTMLElement {
    const block = element("div", "cm-lp-mock-block");
    const box = element("div", "cm-lp-mock");
    const head = element("div", "cm-lp-mock-head");
    head.append(element("span", "cm-lp-mock-name", this.name));
    const state = element("span", "cm-lp-mock-state");
    const stateMark = element("span", "cm-lp-mock-state-mark");
    stateMark.setAttribute("aria-hidden", "true");
    const stateWord = element("span", "cm-lp-mock-state-word");
    state.append(stateMark, stateWord);
    const setState = (next: "still" | "live"): void => {
      state.dataset.state = next;
      stateWord.textContent = next === "still" ? "Still" : "Live";
      stateMark.innerHTML = STATE_MARK[next];
    };
    setState("still");
    head.append(state);
    const bar = element("div", "cm-lp-mock-run-bar");
    const press = element("button", "cm-lp-mock-run", "Run");
    press.type = "button";
    const warning = element("span", "cm-lp-mock-run-text", `${RUN_WARNING} ${RUN_BLANK}`);
    warning.id = `warning-${newMockId()}`;
    // Heard with the button, as it is seen beside it.
    press.setAttribute("aria-describedby", warning.id);
    bar.append(press, warning);
    const body = element("div", "cm-lp-mock-body");
    const stage = element("div", "cm-lp-mock-stage");
    stage.append(body);
    box.append(head, stage);
    block.append(box);
    block.dataset.frame = this.frameKey;
    let layer: PinLayer | null = null;
    // Full screen lays this same box over the whole window; the frame is never moved, so it never reloads (fullscreen.ts).
    let fullScreenOpen = false;
    const device = new DeviceStage(this.key, this.device, this.height, (mode) => {
      layer?.setViewport(mode);
      relayout();
      // The block's height in the note changed with the device: the editor measures it again.
      EditorView.findFromDOM(block)?.requestMeasure();
    });
    box.dataset.mode = device.mode;
    const relayout = (): void => {
      box.dataset.mode = device.mode;
      if (device.mode === "plain") {
        if (!fullScreenOpen) body.style.height = `${reservedHeight(this.height)}px`;
        device.apply(body, layer?.overlay ?? null, fullScreenOpen, false);
        return;
      }
      device.apply(body, layer?.overlay ?? null, fullScreenOpen, layer?.commenting ?? false);
    };
    const full = new FullScreen(
      block,
      box,
      (open) => {
        fullScreenOpen = open;
        // The pins' list (and its composer) goes with the mock; it holds no frame, so moving it reloads nothing.
        if (layer !== null) {
          if (open) full.hold(layer.list);
          else block.append(layer.list);
        }
        relayout();
      },
      () => layer?.commenting ?? false,
    );
    block.prepend(full.backdrop);
    if (device.toggle !== null) head.append(device.toggle);
    if (this.pinned.embed !== "") {
      layer = new PinLayer(block, box, this.pinned.embed, this.pinned.canPin, () => EditorView.findFromDOM(block), () => relayout(), device.mode);
      stage.append(layer.overlay);
      if (layer.toggle !== null) head.append(layer.toggle);
      box.append(full.panel);
      block.append(layer.list);
      layer.update(this.pinned.pins);
      layers.set(block, layer);
    }
    head.append(full.expand, full.close);
    relayout();
    // The column's width decides the device's scale: lay it out again whenever the stage (or, full screen, the window) resizes.
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(() => relayout()) : null;
    observer?.observe(stage);
    const onWindowResize = (): void => relayout();
    window.addEventListener("resize", onWindowResize);

    let stopped = false;
    let cleanup: (() => void) | null = null;
    /** The page Run starts: the one drawn still now, or null while there is none. */
    let shown: string | null = null;
    /** The bar comes and goes with the still page; the block's height changes with it. */
    const setResting = (html: string | null): void => {
      shown = html;
      box.classList.toggle("is-resting", html !== null);
      if (html === null) bar.remove();
      else head.after(bar);
      EditorView.findFromDOM(block)?.requestMeasure();
    };
    const rest = (html: string): void => {
      layer?.setPage(pageHash(html));
      setState("still");
      const still = element("iframe", "cm-lp-mock-frame cm-lp-mock-still");
      // Allows nothing, scripts included, and takes no click or focus: a picture of the page.
      still.setAttribute("sandbox", "");
      still.setAttribute("referrerpolicy", "no-referrer");
      still.setAttribute("title", `Still mock: ${this.name}`);
      still.setAttribute("inert", "");
      still.setAttribute("tabindex", "-1");
      still.setAttribute("srcdoc", previewDocument(html));
      device.screen.replaceChildren(still);
      body.replaceChildren(device.screen);
      setResting(html);
      relayout();
    };
    // A press on a still mock or its bar must not move the caret, or it lands on the fence and the source takes the mock's place.
    const keepCaret = (event: Event): void => {
      if (shown === null) return;
      event.preventDefault();
      event.stopPropagation();
    };
    bar.addEventListener("mousedown", keepCaret);
    body.addEventListener("mousedown", keepCaret);
    press.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const html = shown;
      if (stopped || html === null) return;
      const keyboard = document.activeElement === press;
      setResting(null);
      run(html);
      // The button is gone: a keyboard goes on into the mock it started.
      if (keyboard) body.querySelector("iframe")?.focus({ preventScroll: true });
    });

    const stop = (words: string): void => {
      cleanup?.();
      cleanup = null;
      body.replaceChildren();
      setState("still");
      // The frame's place, held at its height, with a centred card on it (artboard-mocks, "Hung").
      const layer = element("div", "cm-lp-mock-stopped");
      const card = element("div", "cm-lp-mock-stopped-card");
      layer.append(card);
      card.append(element("span", "cm-lp-mock-stopped-text", words));
      const reload = element("button", "cm-lp-mock-reload");
      reload.type = "button";
      reload.append(reloadGlyph(), "Reload");
      reload.addEventListener("mousedown", (event) => event.stopPropagation());
      reload.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        start();
      });
      card.append(reload);
      body.append(layer);
    };

    let stopTheme: (() => void) | null = null;
    const run = (html: string): void => {
      body.replaceChildren();
      setState("live");
      const id = newMockId();
      const frame = element("iframe", "cm-lp-mock-frame");
      // The security model, set in the plainest way there is (see the file's header).
      frame.setAttribute("sandbox", "allow-scripts");
      frame.setAttribute("referrerpolicy", "no-referrer");
      frame.setAttribute("title", `Live mock: ${this.name}`);
      frame.setAttribute("src", `${this.host.origin}${FRAME_PATH}`);
      device.screen.replaceChildren(frame);
      body.append(device.screen);
      relayout();

      let rendered = false;
      let lastBeat = Date.now();
      let loads = 0;
      const onLoad = (): void => {
        loads += 1;
        // The shell loads once, and the page it writes (document.close) loads once more. Any
        // document after those is the mock leaving the page it was given.
        if (loads > (rendered ? 2 : 1)) stop("This mock stopped responding");
      };
      const onMessage = (event: MessageEvent): void => {
        const message = readFrameMessage(event, frame.contentWindow, id);
        if (message === null) return;
        if (message.type === "ready") {
          if (rendered) return;
          rendered = true;
          lastBeat = Date.now();
          // `*` because the frame's origin is opaque and matches no named target; the window is checked above.
          const plain = device.mode === "plain";
          frame.contentWindow?.postMessage(renderMessage(id, plain ? PAGE_GROUND + html : html, { theme: mockTheme(), ground: !plain }), "*");
          stopTheme?.();
          stopTheme = onMockTheme((theme) => frame.contentWindow?.postMessage(themeMessage(theme), "*"));
          return;
        }
        // A beat, or a size: the frame's size is the device's (or the fence's height=), never the page's word for it.
        lastBeat = Date.now();
      };
      const onVisible = (): void => {
        // A hidden tab's timers are throttled: it is not the mock that stopped.
        if (!document.hidden) lastBeat = Date.now();
      };
      const watchdog = setInterval(() => {
        if (document.hidden) return;
        const now = Date.now();
        if (!rendered && now - lastBeat > READY_TIMEOUT_MS) stop("This mock could not be loaded");
        else if (rendered && hasHung(lastBeat, now)) stop("This mock stopped responding");
      }, 1000);
      frame.addEventListener("load", onLoad);
      window.addEventListener("message", onMessage);
      document.addEventListener("visibilitychange", onVisible);
      cleanup = () => {
        stopTheme?.();
        stopTheme = null;
        clearInterval(watchdog);
        frame.removeEventListener("load", onLoad);
        window.removeEventListener("message", onMessage);
        document.removeEventListener("visibilitychange", onVisible);
      };
    };

    const start = (): void => {
      if (stopped) return;
      if (this.source.kind === "inline") {
        rest(this.source.html);
        return;
      }
      const path = this.source.path;
      body.replaceChildren(element("div", "cm-lp-mock-loading", "Loading…"));
      void this.host.read(path).then((html) => {
        if (stopped || !block.isConnected) return;
        if (html === null) {
          block.replaceChildren(gapElement(path));
          return;
        }
        rest(html);
      });
    };

    start();
    teardowns.set(block, () => {
      stopped = true;
      observer?.disconnect();
      window.removeEventListener("resize", onWindowResize);
      cleanup?.();
      cleanup = null;
      layer?.destroy();
      full.destroy();
    });
    return block;
  }

  destroy(dom: HTMLElement): void {
    teardowns.get(dom)?.();
    teardowns.delete(dom);
    layers.delete(dom);
  }

  /*
   * A click on the header places the caret, which reveals the source; the frame takes its own clicks. The pins,
   * the Comment button and the list under the frame are the widget's own: the editor ignores them.
   */
  ignoreEvent(event: Event): boolean {
    // Full screen is a layer of its own: nothing in it, header included, reaches the editor or reveals the source.
    return event.target instanceof Element && event.target.closest(".cm-lp-mock-run-bar, .is-resting .cm-lp-mock-body, .cm-lp-mock-pins, .cm-lp-mock-toggle, .cm-lp-mock-devices, .cm-lp-pin-list, .cm-lp-mock-expand, .cm-lp-mock-close, .cm-lp-mock-backdrop, .cm-lp-mock-block.is-fullscreen") !== null;
  }
}

function gapElement(path: string): HTMLElement {
  const gap = element("div", "cm-lp-mock-gap");
  gap.append(document.createTextNode("Embed not found: "), element("span", "cm-lp-mock-gap-name", path));
  return gap;
}

/** A `![[name.html]]` in a note whose mocks are drawn still (`received.ts`): the file, as the script-free preview. */
export class StillMockWidget extends WidgetType {
  constructor(
    private readonly path: string,
    private readonly host: MockHost,
  ) {
    super();
  }
  eq(other: StillMockWidget): boolean {
    return other.path === this.path && other.host.origin === this.host.origin;
  }
  toDOM(): HTMLElement {
    const block = element("div", "cm-lp-mock-block");
    block.append(element("div", "cm-lp-mock-loading", "Loading…"));
    void this.host.read(this.path).then((html) => {
      block.replaceChildren(html === null ? gapElement(this.path) : new HtmlPreviewWidget(html).toDOM());
      EditorView.findFromDOM(block)?.requestMeasure();
    });
    return block;
  }
  ignoreEvent(): boolean {
    return false;
  }
}

/** A `![[name.html]]` that cannot be drawn here: named, so the gap explains itself. */
export class MockGapWidget extends WidgetType {
  constructor(private readonly path: string) {
    super();
  }
  eq(other: MockGapWidget): boolean {
    return other.path === this.path;
  }
  toDOM(): HTMLElement {
    const block = element("div", "cm-lp-mock-block");
    block.append(gapElement(this.path));
    return block;
  }
  ignoreEvent(): boolean {
    return false;
  }
}

/** Reload's glyph: a circular arrow, a 24-unit stroke in `currentColor`. */
function reloadGlyph(): HTMLElement {
  const wrap = document.createElement("span");
  wrap.className = "cm-lp-mock-reload-icon";
  wrap.setAttribute("aria-hidden", "true");
  wrap.innerHTML =
    '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
  return wrap;
}
