/**
 * A live mock, full screen (Dev, 2026-12-03: "I don't see a way to full screen
 * the mocks"; the designer's "Live mocks, full screen" artboard).
 *
 * ## The same frame, never moved
 *
 * Moving an iframe in the DOM reloads it, which would throw away whatever the
 * reader had clicked through to and start the sandbox handshake again. So
 * nothing is moved: the mock's own box is restyled to a fixed layer over the
 * viewport (`.is-fullscreen`), and the frame, the pins and every check on the
 * frame's messages stay exactly where and what they were. The box's place in
 * the note is held at its height while it is out, so nothing below it moves
 * and the reader's scroll position is the one they come back to; it is put
 * back on close as well, in case the editor measured while the mock was out.
 *
 * Esc, Close and a click on the dimmed backdrop all close it. With Comment on,
 * the first Esc turns Comment off and the next closes, as inline. Focus stays
 * inside the box while it is out.
 *
 * ## The list follows Comment mode
 *
 * There is no panel toggle. With Comment off the mock is alone; with it on,
 * the pins' list sits in a panel (`panel`) beside the mock on a desktop
 * (300px) and as a bottom sheet on a phone, which a tap on its grab bar
 * lowers to a 64px peek. The list holds no frame, so moving it into the panel
 * and back reloads nothing.
 */

const SVG = "http://www.w3.org/2000/svg";

function glyph(paths: string[]): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

/** The design system's `expand`: one diagonal with a corner at each end. */
const EXPAND = ["M15 3h6v6", "M9 21H3v-6", "M21 3L3 21"];
const CLOSE = ["M18 6L6 18", "M6 6l12 12"];

function el(tag: string, className: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className: string, icon: string[] | null, label: string | null): HTMLButtonElement {
  const node = el("button", className) as HTMLButtonElement;
  node.type = "button";
  if (icon !== null) node.append(glyph(icon));
  if (label !== null) node.append(el("span", "cm-lp-mock-label", label));
  // Pressing it must not take the editor's selection, or the caret lands on the fence and reveals its source.
  node.addEventListener("mousedown", (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  return node;
}

export class FullScreen {
  /** In the header, the last control: icon-only, right of Comment. */
  readonly expand: HTMLButtonElement;
  /** In the header while full screen: Close, with its Esc key. */
  readonly close: HTMLButtonElement;
  /** Behind the box while full screen: the note, dimmed. */
  readonly backdrop: HTMLElement;
  /** In the box, drawn only while full screen with Comment on: the pins' list, with a head and a foot (`hold`). */
  readonly panel: HTMLElement;
  private readonly slot: HTMLElement;
  private open = false;
  private scroll: { node: HTMLElement | null; top: number; windowY: number } = { node: null, top: 0, windowY: 0 };
  private readonly onKey = (event: KeyboardEvent): void => {
    if (!this.open) return;
    // With comment mode on, Esc stops commenting first ("Esc to stop"); the next one closes. Capture phase, so
    // this asks before the pins' own Esc listener has turned comment mode off.
    if (event.key === "Escape" && !this.commenting()) {
      event.preventDefault();
      this.exit();
    } else if (event.key === "Tab") {
      this.trap(event);
    }
  };

  constructor(
    private readonly block: HTMLElement,
    private readonly box: HTMLElement,
    private readonly onChange: (open: boolean) => void = () => undefined,
    private readonly commenting: () => boolean = () => false,
  ) {
    this.expand = button("cm-lp-mock-expand", EXPAND, null);
    this.expand.setAttribute("aria-label", "Full screen");
    this.expand.title = "Full screen";
    this.close = button("cm-lp-mock-close", CLOSE, "Close");
    this.close.append(el("kbd", "cm-lp-mock-kbd", "Esc"));
    this.close.setAttribute("aria-label", "Close full screen");
    this.close.hidden = true;
    this.backdrop = el("div", "cm-lp-mock-backdrop");
    this.backdrop.hidden = true;
    this.expand.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.enter();
    });
    this.close.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.exit();
    });
    this.backdrop.addEventListener("mousedown", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    this.backdrop.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.exit();
    });

    this.panel = el("div", "cm-lp-mock-panel");
    // The phone's sheet: its grab bar lowers it to a peek and raises it again, never hiding it.
    const grab = button("cm-lp-mock-grab", null, null);
    grab.setAttribute("aria-label", "Show or lower the comments");
    grab.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.panel.classList.toggle("is-peek");
    });
    const title = el("span", "cm-lp-mock-panel-title", "Comments");
    // The counts are kept by the pins' layer (`.cm-lp-pin-total`, `.cm-lp-pin-next`).
    title.append(el("span", "cm-lp-mock-panel-peek", " · "));
    title.lastElementChild?.append(el("span", "cm-lp-pin-total", "0"));
    const head = el("div", "cm-lp-mock-panel-head");
    head.append(title, el("span", "cm-lp-pin-total cm-lp-mock-panel-count", "0"), el("span", "cm-lp-mock-panel-tap", "Tap the mock to add one"));
    this.slot = el("div", "cm-lp-mock-panel-slot");
    const foot = el("div", "cm-lp-mock-panel-foot", "Click the mock to add pin ");
    foot.append(el("span", "cm-lp-pin-next", "1"), document.createTextNode("."));
    this.panel.append(grab, head, this.slot, foot);
  }

  get isOpen(): boolean {
    return this.open;
  }

  /** Where the pins' list goes while full screen. */
  hold(list: HTMLElement): void {
    this.slot.append(list);
  }

  enter(): void {
    if (this.open) return;
    const scroller = this.block.closest<HTMLElement>(".cm-scroller");
    this.scroll = { node: scroller, top: scroller?.scrollTop ?? 0, windowY: typeof window.scrollY === "number" ? window.scrollY : 0 };
    // Hold the mock's place in the note, so nothing below it moves while it is out.
    this.block.style.height = `${this.block.getBoundingClientRect().height}px`;
    // The frame's size in the note: the size pins are placed against (`layout`).
    const body = this.part("cm-lp-mock-body");
    const rect = body?.getBoundingClientRect();
    this.inline = rect !== undefined && rect.width > 0 && rect.height > 0 ? { width: rect.width, height: rect.height, styleHeight: body?.style.height ?? "" } : null;
    this.open = true;
    this.render();
    this.layout();
    window.addEventListener("keydown", this.onKey, true);
    window.addEventListener("resize", this.onResize);
    // Focus goes into the dialog itself, so no button wears a ring the reader did not ask for.
    this.box.tabIndex = -1;
    this.box.focus({ preventScroll: true });
  }

  exit(): void {
    if (!this.open) return;
    this.open = false;
    window.removeEventListener("keydown", this.onKey, true);
    window.removeEventListener("resize", this.onResize);
    this.unscale();
    this.render();
    this.block.style.height = "";
    if (this.scroll.node !== null) this.scroll.node.scrollTop = this.scroll.top;
    if (typeof window.scrollTo === "function" && window.scrollY !== this.scroll.windowY) {
      try {
        window.scrollTo(0, this.scroll.windowY);
      } catch {
        // jsdom and some web views do not scroll the window; the scroller above is the one that matters.
      }
    }
    this.box.removeAttribute("tabindex");
    this.expand.focus({ preventScroll: true });
  }

  destroy(): void {
    window.removeEventListener("keydown", this.onKey, true);
    window.removeEventListener("resize", this.onResize);
  }

  /**
   * Pins are fractions of the frame as it was drawn in the note. A page laid out again at full-screen width moves
   * what they point at, so while Comment is on the frame keeps its note size and is scaled up to fill the space
   * (a transform, which reloads nothing). The overlay is sized to the scaled frame, unscaled itself, so pins keep
   * their size and a click's fraction of the overlay (`pinPoint`) is the same fraction of the page. With Comment
   * off, the page lays itself out at full width again.
   */
  layout(): void {
    const body = this.part("cm-lp-mock-body");
    const overlay = this.part("cm-lp-mock-pins");
    const stage = body?.parentElement ?? null;
    if (!this.open || !this.commenting() || this.inline === null || body === null || overlay === null || stage === null) {
      this.unscale();
      return;
    }
    const space = stage.getBoundingClientRect();
    if (space.width <= 0 || space.height <= 0) return;
    const { width, height } = this.inline;
    const scale = Math.min(space.width / width, space.height / height);
    const left = `${Math.max(0, (space.width - width * scale) / 2)}px`;
    Object.assign(body.style, { position: "absolute", left, top: "0px", width: `${width}px`, height: `${height}px`, transform: `scale(${scale})`, transformOrigin: "0 0" });
    Object.assign(overlay.style, { left, top: "0px", right: "auto", bottom: "auto", width: `${width * scale}px`, height: `${height * scale}px` });
    this.box.classList.add("is-scaled");
  }

  private inline: { width: number; height: number; styleHeight: string } | null = null;
  private readonly onResize = (): void => this.layout();

  private part(className: string): HTMLElement | null {
    return this.box.querySelector<HTMLElement>(`.${className}`);
  }

  private unscale(): void {
    if (!this.box.classList.contains("is-scaled")) return;
    this.box.classList.remove("is-scaled");
    const body = this.part("cm-lp-mock-body");
    if (body !== null) {
      Object.assign(body.style, { position: "", left: "", top: "", width: "", transform: "", transformOrigin: "" });
      body.style.height = this.inline?.styleHeight ?? "";
    }
    const overlay = this.part("cm-lp-mock-pins");
    if (overlay !== null) Object.assign(overlay.style, { left: "", top: "", right: "", bottom: "", width: "", height: "" });
  }

  /** Tab and Shift+Tab stay inside the box while it is out. */
  private trap(event: KeyboardEvent): void {
    const focusable = [...this.box.querySelectorAll<HTMLElement>("button, textarea, input, iframe")].filter(
      (node) => node.closest("[hidden]") === null && node.offsetParent !== null,
    );
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    const inside = active instanceof Node && this.box.contains(active);
    if (event.shiftKey ? active === first || !inside : active === last || !inside) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus({ preventScroll: true });
    }
  }

  private render(): void {
    this.block.classList.toggle("is-fullscreen", this.open);
    this.box.classList.toggle("is-fullscreen", this.open);
    this.backdrop.hidden = !this.open;
    this.expand.hidden = this.open;
    this.close.hidden = !this.open;
    if (!this.open) this.panel.classList.remove("is-peek");
    this.box.setAttribute("role", this.open ? "dialog" : "group");
    if (this.open) this.box.setAttribute("aria-modal", "true");
    else this.box.removeAttribute("aria-modal");
    this.onChange(this.open);
  }
}
