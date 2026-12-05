/**
 * Pinned comments on a live mock (part 3b; `docs/decisions/app-and-console/live-mocks.md`).
 *
 * ## The overlay, and why the frame is never touched
 *
 * Comment mode lays a transparent layer over the frame, outside it: a click
 * there drops a pin and never reaches the mock, and nothing is sent into the
 * sandbox, so its rules stay exactly those of part 3a. With comment mode off
 * the layer is not drawn at all (pins hidden, the mock fully usable); the list
 * under the frame stays.
 *
 * ## Where a pin is written
 *
 * In the note's own `comments` block, through `mockPins.cjs` (the same format
 * the gateway writes for an agent), as a change dispatched to the editor, so a
 * pin merges with somebody else's typing like any comment and the pings that
 * follow a comment follow a pin. The pin records the hash of the page the
 * commenter is looking at; a pin whose page has changed since is drawn amber.
 *
 * ## The still
 *
 * A changed pin shows a thumbnail. It is a sketch of where on the frame the
 * pin was dropped, not a picture of the old page: a cross-origin frame cannot
 * be photographed from outside, and keeping a still per pin would need a file
 * per pin beside the note. Tapping it shows the pin on the page as it is now.
 */

import type { EditorView } from "@codemirror/view";
import { addPin } from "@context/shared/src/mockPins.cjs";
import { authorShown, avatar, composer, el } from "../comments/dom";
import { commentHost, commentSent } from "../comments/extension";
import { whenLabel } from "../comments/model";
import { bodyNodes } from "../comments/popoverDom";
import { pinShows, type MockMode } from "./device";
import { isStale, pinPoint, type PinView } from "./pinModel";

const SVG = "http://www.w3.org/2000/svg";

function pinGlyph(): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("aria-hidden", "true");
  const drop = document.createElementNS(SVG, "path");
  drop.setAttribute("d", "M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z");
  const dot = document.createElementNS(SVG, "circle");
  dot.setAttribute("cx", "12");
  dot.setAttribute("cy", "9.5");
  dot.setAttribute("r", "2.5");
  svg.append(drop, dot);
  return svg;
}

/** Whether a key press came from somewhere that types. */
function typing(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.tagName === "TEXTAREA" || target.tagName === "INPUT");
}

/** Write a pin on `embed` at (x, y) of the `viewport` device into the note, signed by this viewer. An error to show, or null. */
export function sendPin(view: EditorView, embed: string, point: { x: number; y: number }, hash: string | null, body: string, viewport: "desktop" | "mobile" = "desktop"): string | null {
  const author = view.state.facet(commentHost).author();
  if (author === null || view.state.readOnly) return "This note can't take comments here.";
  if (hash === null) return "Wait for the mock to load, then pin it.";
  const result = addPin(view.state.doc.toString(), { embed, x: point.x, y: point.y, hash, author, body, viewport });
  if (result.error !== undefined) return result.error;
  view.dispatch({ changes: result.changes, userEvent: "input.comment" });
  for (const listener of view.state.facet(commentSent)) listener(view, { thread: result.id, before: null, body });
  return null;
}

export class PinLayer {
  /** Over the frame, outside it: drawn only in comment mode. */
  readonly overlay: HTMLElement;
  /** The header's Comment button, or null when this viewer cannot comment here. */
  readonly toggle: HTMLButtonElement | null;
  /** One row per pin, under the frame. */
  readonly list: HTMLElement;
  private pins: readonly PinView[] = [];
  private on = false;
  private drawnOn = false;
  private selected: string | null = null;
  private draft: { x: number; y: number } | null = null;
  private current: string | null = null;
  private readonly onWindowKey = (event: KeyboardEvent): void => {
    if (this.on && event.key === "Escape" && !typing(event.target)) this.setMode(false);
  };

  constructor(
    private readonly block: HTMLElement,
    private readonly box: HTMLElement,
    private readonly embed: string,
    canPin: boolean,
    private readonly view: () => EditorView | null,
    /** Told when comment mode turns on or off, after the box says so (full screen lays the frame out again). */
    private readonly onMode: (on: boolean) => void = () => undefined,
    /** The device the mock is drawn on: only the pins made there are drawn and listed, and a new pin records it. */
    private viewport: MockMode = "desktop",
  ) {
    this.overlay = el("div", "cm-lp-mock-pins");
    this.overlay.hidden = true;
    const hint = el("div", "cm-lp-mock-hint");
    hint.append(el("span", "cm-lp-mock-hint-wide", "Click to pin a comment · Esc to stop"), el("span", "cm-lp-mock-hint-narrow", "Tap to pin a comment"));
    this.overlay.append(hint);
    this.overlay.addEventListener("mousedown", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    this.overlay.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const pin = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-pin]") : null;
      if (pin !== null) {
        this.select(pin.dataset.pin ?? null, false);
        return;
      }
      if (this.toggle === null) return;
      this.draft = pinPoint(event.clientX, event.clientY, this.overlay.getBoundingClientRect());
      this.selected = null;
      this.render();
      this.list.querySelector<HTMLTextAreaElement>(".cm-lp-pin-draft textarea")?.focus({ preventScroll: true });
    });

    this.toggle = canPin ? el("button", "cm-lp-mock-toggle") : null;
    if (this.toggle !== null) {
      const button = this.toggle;
      button.type = "button";
      button.setAttribute("aria-pressed", "false");
      // The count is drawn full screen only, where Comment is the one way to the list ("Comment 3").
      button.append(pinGlyph(), el("span", undefined, "Comment"), el("span", "cm-lp-pin-total cm-lp-mock-count", "0"), el("kbd", "cm-lp-mock-kbd", "C"));
      button.addEventListener("mousedown", (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.setMode(!this.on);
      });
    }

    this.list = el("div", "cm-lp-pin-list");
    this.list.addEventListener("mousedown", (event) => {
      if (!typing(event.target)) event.preventDefault();
      event.stopPropagation();
    });
    block.addEventListener("keydown", (event) => {
      if (typing(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      if ((event.key === "c" || event.key === "C") && this.toggle !== null) {
        event.preventDefault();
        this.setMode(!this.on);
      } else if (event.key === "Escape" && this.on) {
        event.preventDefault();
        this.setMode(false);
      }
    });
    window.addEventListener("keydown", this.onWindowKey);
  }

  /** The device the mock is drawn on now; a draft made on the other one is dropped, since it pointed at that page. */
  setViewport(viewport: MockMode): void {
    if (viewport === this.viewport) return;
    this.viewport = viewport;
    this.draft = null;
    this.render();
  }

  /** The pins on the device the mock is drawn on. */
  private get shown(): readonly PinView[] {
    return this.pins.filter((pin) => pinShows(pin.viewport, this.viewport));
  }

  /** The pins in the note now. */
  update(pins: readonly PinView[]): void {
    this.pins = pins;
    if (this.selected !== null && !pins.some((pin) => pin.id === this.selected)) this.selected = null;
    this.render();
  }

  /** The hash of the page the frame is showing, once it is known; null while there is none. */
  setPage(hash: string | null): void {
    this.current = hash;
    this.render();
  }

  get commenting(): boolean {
    return this.on;
  }

  setMode(on: boolean): void {
    this.on = on;
    if (!on) this.draft = null;
    this.render();
  }

  /** Highlight a pin and its row; from the list, comment mode comes on and the pin is brought into view. */
  select(id: string | null, fromList: boolean): void {
    this.selected = id;
    if (fromList && id !== null) this.on = true;
    this.render();
    if (id === null) return;
    const target = fromList ? this.overlay.querySelector(`[data-pin="${id}"]`) : this.list.querySelector(`[data-row="${id}"]`);
    target?.scrollIntoView?.({ block: "nearest" });
  }

  destroy(): void {
    window.removeEventListener("keydown", this.onWindowKey);
  }

  private render(): void {
    this.box.classList.toggle("is-commenting", this.on);
    if (this.on !== this.drawnOn) {
      this.drawnOn = this.on;
      this.onMode(this.on);
    }
    this.overlay.hidden = !this.on;
    this.toggle?.setAttribute("aria-pressed", String(this.on));
    this.toggle?.classList.toggle("is-on", this.on);
    this.overlay.querySelectorAll(".cm-lp-pin").forEach((node) => node.remove());
    for (const pin of this.shown) this.overlay.append(this.pinNode(pin.id, pin.number, pin.x, pin.y, isStale(pin, this.current)));
    if (this.draft !== null) this.overlay.append(this.pinNode(null, this.nextNumber(), this.draft.x, this.draft.y, false));
    this.renderList();
  }

  private nextNumber(): number {
    return this.pins.reduce((max, pin) => Math.max(max, pin.number), 0) + 1;
  }

  private pinNode(id: string | null, number: number, x: number, y: number, stale: boolean): HTMLElement {
    const node = el("button", "cm-lp-pin", String(number));
    node.type = "button";
    node.style.left = `${x * 100}%`;
    node.style.top = `${y * 100}%`;
    if (id !== null) node.dataset.pin = id;
    node.classList.toggle("is-stale", stale);
    node.classList.toggle("is-selected", id !== null && id === this.selected);
    node.classList.toggle("is-draft", id === null);
    node.setAttribute("aria-label", `Pin ${number}${stale ? ", mock changed" : ""}`);
    return node;
  }

  private renderList(): void {
    const focused = this.list.querySelector<HTMLTextAreaElement>(".cm-lp-pin-draft textarea");
    const typed = focused?.value ?? "";
    const hadFocus = focused !== null && document.activeElement === focused;
    this.list.replaceChildren();
    const shown = this.shown;
    for (const pin of shown) this.list.append(this.row(pin));
    if (this.draft !== null) this.list.append(this.draftRow(typed));
    this.list.hidden = this.list.childElementCount === 0;
    // The counts the header and the full-screen panel show: this device's pins.
    for (const node of this.block.querySelectorAll(".cm-lp-pin-total")) node.textContent = String(shown.length);
    for (const node of this.block.querySelectorAll(".cm-lp-pin-next")) node.textContent = String(this.nextNumber());
    if (hadFocus) this.list.querySelector<HTMLTextAreaElement>(".cm-lp-pin-draft textarea")?.focus({ preventScroll: true });
  }

  private row(pin: PinView): HTMLElement {
    const stale = isStale(pin, this.current);
    const row = el("div", "cm-lp-pin-row");
    row.dataset.row = pin.id;
    row.classList.toggle("is-selected", pin.id === this.selected);
    row.setAttribute("role", "button");
    row.tabIndex = 0;
    const badge = el("span", "cm-lp-pin-badge", String(pin.number));
    badge.classList.toggle("is-stale", stale);
    const message = el("div", "cm-cmsg cm-lp-pin-msg");
    const main = el("div", "cm-cmsg-main");
    const who = el("div", "cm-cwho");
    who.append(el("b", undefined, authorShown(pin.author)), el("span", "cm-lp-pin-when", whenLabel(pin.at)));
    const words = el("div", "cm-cbody");
    words.append(...bodyNodes(pin.text));
    main.append(who, words);
    if (stale) main.append(this.changed(pin));
    message.append(avatar(pin.author), main);
    row.append(badge, message);
    row.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.select(pin.id, true);
    });
    row.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      this.select(pin.id, true);
    });
    return row;
  }

  private changed(pin: PinView): HTMLElement {
    const line = el("div", "cm-lp-pin-changed");
    const sketch = el("button", "cm-lp-pin-still");
    sketch.type = "button";
    sketch.setAttribute("aria-label", `Where pin ${pin.number} was dropped`);
    const dot = el("span", "cm-lp-pin-still-dot");
    dot.style.left = `${pin.x * 100}%`;
    dot.style.top = `${pin.y * 100}%`;
    sketch.append(dot);
    line.append(el("span", "cm-lp-pin-pill", "Mock changed"), sketch, el("span", "cm-lp-pin-help", "Tap to see where it was pinned."));
    return line;
  }

  private draftRow(typed: string): HTMLElement {
    const row = el("div", "cm-lp-pin-row cm-lp-pin-draft is-selected");
    const badge = el("span", "cm-lp-pin-badge", String(this.nextNumber()));
    const { root, input } = composer(
      "Add a comment…",
      (text) => {
        const view = this.view();
        const draft = this.draft;
        if (view === null || draft === null) return "This note can't take comments here.";
        const error = sendPin(view, this.embed, draft, this.current, text, this.viewport === "mobile" ? "mobile" : "desktop");
        if (error === null) {
          this.draft = null;
          this.render();
        }
        return error;
      },
      () => {
        this.draft = null;
        this.render();
      },
    );
    input.value = typed;
    row.append(badge, root);
    return row;
  }
}
