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
 * ## Height, and the reader's place
 *
 * The body is given its height before anything loads: the fence's `height=`
 * when it has one (and then it stays), else what this mock last measured, else
 * the default, capped at 80% of the window. A mock that reports its size is
 * resized to it, clamped; when the frame is above what the reader is looking
 * at, the scroller moves by the same amount, so the line they are reading does
 * not move.
 *
 * ## A mock that hangs, throws or leaves
 *
 * The page runs in its own frame (and, on a browser with site isolation, its
 * own process), so a throw stays there. A mock that stops beating for
 * `HEARTBEAT_TIMEOUT_MS` is swapped for a still: "This mock stopped
 * responding", with Reload. So is one that loads a second document (it
 * navigated itself away), and a sandbox that never says it is ready.
 *
 * The header is outside the frame, so a click there reaches the editor and
 * places the caret, which is what brings the fence's source back.
 */

import { EditorView, WidgetType } from "@codemirror/view";
import { MAX_HEIGHT, MIN_HEIGHT, DEFAULT_HEIGHT, FRAME_PATH, READY_TIMEOUT_MS, hasHung, newMockId, readFrameMessage, renderMessage, scrollCorrection } from "./bridge";
import type { MockHost } from "./host";
import { pageHash, pinsKey, type PinView } from "./pinModel";
import { FullScreen } from "./fullscreen";
import { PinLayer } from "./pins";

/** Each drawn mock's pins, by its DOM, so new pins are drawn in place (`updateDOM`). */
const layers = new WeakMap<HTMLElement, PinLayer>();

/** The height each mock last measured, by its source, so a redraw reserves it and nothing below jumps. */
const lastHeights = new Map<string, number>();
const LAST_HEIGHTS_MAX = 200;

/** Keyed by the DOM, for the reason `diagram.ts` gives: CodeMirror may destroy a different instance than it drew. */
const teardowns = new WeakMap<HTMLElement, () => void>();

/** A light ground for the author's page, which cannot inherit this console's palette; the page may override it. */
const PAGE_GROUND = "<style>html{color-scheme:light;background:white}</style>";

export type MockSource = { kind: "inline"; html: string } | { kind: "file"; path: string };

function rememberHeight(key: string, height: number): void {
  if (lastHeights.size >= LAST_HEIGHTS_MAX && !lastHeights.has(key)) {
    const oldest = lastHeights.keys().next().value;
    if (oldest !== undefined) lastHeights.delete(oldest);
  }
  lastHeights.set(key, height);
}

function reservedHeight(key: string, fixed: number | undefined): number {
  const cap = typeof window === "undefined" ? MAX_HEIGHT : Math.max(MIN_HEIGHT, Math.floor(window.innerHeight * 0.8));
  return Math.min(cap, fixed ?? lastHeights.get(key) ?? DEFAULT_HEIGHT);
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
    /** The fence's own `height=`, which fixes the frame; `undefined` lets the mock size it. */
    private readonly height?: number,
    private readonly pinned: MockPins = NO_PINS,
  ) {
    super();
  }

  private get key(): string {
    return this.source.kind === "inline" ? `inline:${this.source.html}` : `file:${this.source.path}`;
  }

  /** Everything that needs a new frame when it changes; pins do not. */
  private get frameKey(): string {
    return JSON.stringify([this.key, this.name, this.height ?? null, this.host.origin, this.pinned.embed, this.pinned.canPin]);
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

  get estimatedHeight(): number {
    return reservedHeight(this.key, this.height) + 36;
  }

  toDOM(): HTMLElement {
    const block = element("div", "cm-lp-mock-block");
    const box = element("div", "cm-lp-mock");
    const head = element("div", "cm-lp-mock-head");
    head.append(element("span", "cm-lp-mock-name", this.name));
    const state = element("span", "cm-lp-mock-state", "Live");
    state.dataset.state = "live";
    head.append(state);
    const body = element("div", "cm-lp-mock-body");
    body.style.height = `${reservedHeight(this.key, this.height)}px`;
    const stage = element("div", "cm-lp-mock-stage");
    stage.append(body);
    box.append(head, stage);
    block.append(box);
    block.dataset.frame = this.frameKey;
    let layer: PinLayer | null = null;
    // Full screen restyles this same box; the frame is never moved, so it never reloads (fullscreen.ts).
    let fullScreenOpen = false;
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
      },
      () => layer?.commenting ?? false,
    );
    block.prepend(full.backdrop);
    if (this.pinned.embed !== "") {
      layer = new PinLayer(block, box, this.pinned.embed, this.pinned.canPin, () => EditorView.findFromDOM(block), () => full.layout());
      stage.append(layer.overlay);
      if (layer.toggle !== null) head.append(layer.toggle);
      box.append(full.panel);
      block.append(layer.list);
      layer.update(this.pinned.pins);
      layers.set(block, layer);
    }
    head.append(full.expand, full.close);

    let stopped = false;
    let cleanup: (() => void) | null = null;
    const stop = (words: string): void => {
      cleanup?.();
      cleanup = null;
      body.replaceChildren();
      state.textContent = "Still";
      state.dataset.state = "still";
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

    const run = (html: string): void => {
      body.replaceChildren();
      layer?.setPage(pageHash(html));
      state.textContent = "Live";
      state.dataset.state = "live";
      const id = newMockId();
      const frame = element("iframe", "cm-lp-mock-frame");
      // The security model, set in the plainest way there is (see the file's header).
      frame.setAttribute("sandbox", "allow-scripts");
      frame.setAttribute("referrerpolicy", "no-referrer");
      frame.setAttribute("title", `Live mock: ${this.name}`);
      frame.setAttribute("src", `${this.host.origin}${FRAME_PATH}`);
      body.append(frame);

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
          frame.contentWindow?.postMessage(renderMessage(id, PAGE_GROUND + html), "*");
          return;
        }
        lastBeat = Date.now();
        // Full screen fills the viewport whatever the page measures; its height in the note is held for its return.
        if (message.type === "size" && this.height === undefined && !fullScreenOpen) resize(message.height);
      };
      const resize = (height: number): void => {
        const before = body.getBoundingClientRect();
        const previous = before.height;
        const next = reservedHeight("", height);
        if (Math.abs(next - previous) < 1) return;
        rememberHeight(this.key, height);
        const scroller = block.closest(".cm-scroller");
        const delta = next - previous;
        const shift = scroller === null ? 0 : scrollCorrection(before.bottom, scroller.getBoundingClientRect().top, delta);
        body.style.height = `${next}px`;
        if (scroller !== null && shift !== 0) scroller.scrollTop += shift;
        EditorView.findFromDOM(block)?.requestMeasure();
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
        clearInterval(watchdog);
        frame.removeEventListener("load", onLoad);
        window.removeEventListener("message", onMessage);
        document.removeEventListener("visibilitychange", onVisible);
      };
    };

    const start = (): void => {
      if (stopped) return;
      if (this.source.kind === "inline") {
        run(this.source.html);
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
        run(html);
      });
    };

    start();
    teardowns.set(block, () => {
      stopped = true;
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
    return event.target instanceof Element && event.target.closest(".cm-lp-mock-pins, .cm-lp-mock-toggle, .cm-lp-pin-list, .cm-lp-mock-expand, .cm-lp-mock-close, .cm-lp-mock-backdrop, .cm-lp-mock-block.is-fullscreen") !== null;
  }
}

function gapElement(path: string): HTMLElement {
  const gap = element("div", "cm-lp-mock-gap");
  gap.append(document.createTextNode("Embed not found: "), element("span", "cm-lp-mock-gap-name", path));
  return gap;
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
