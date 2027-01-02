/**
 * The widget: a row of images, drawn, with the selected one wearing its
 * controls.
 *
 * Split out of `imageBlock.ts` — see that file's header for the whole
 * picture, in particular the reveal rule and why the handles report
 * `ignoreEvent()`.
 */

import type { TransactionSpec } from "@codemirror/state";
import { EditorView, WidgetType } from "@codemirror/view";

import { parseImageLine, type ImageAlign } from "../imageLine";
import { MIN_IMAGE_WIDTH, WIDTH_STEPS, imageRows, selectImage, type ImageHostRef, type ImageRow } from "./model";
import { planAlign, planAlt, planDrop, planRemove, planReplace, planResize, widthFromDrag } from "./planning";
import { isComposing } from "../../../engine/composing";

/* -------------------------------------------------------------------------- */
/*                                 the widget                                 */
/* -------------------------------------------------------------------------- */

const ALIGN_STYLE: Record<ImageAlign, string> = {
  left: "flex-start",
  center: "center",
  right: "flex-end",
};

/* -------------------------------------------------------------------------- */
/*                                 the widget                                 */
/* -------------------------------------------------------------------------- */

/** What an image with no picture says, by why it has none (`drawMissing`). */
const MISSING_TITLE = {
  missing: "Image not found",
  failed: "Couldn't load this image",
  unhosted: "Image not shown here",
} as const;

/** A picture frame with a slash through it: an image that is not there. */
function imageOffIcon(): SVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "cm-lp-image-gone-icon");
  svg.setAttribute("viewBox", "0 0 1 1");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "0.075");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const shape = (tag: string, attributes: Record<string, string>): void => {
    const element = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    svg.append(element);
  };
  shape("rect", { x: "0.12", y: "0.2", width: "0.76", height: "0.6", rx: "0.11" });
  shape("path", { d: "M0.24 0.68 L0.42 0.5 L0.55 0.61 L0.64 0.54 L0.76 0.66" });
  shape("circle", { cx: "0.66", cy: "0.36", r: "0.05" });
  // The slash, with a knockout in the card's ground so it reads over the frame.
  shape("path", { d: "M0.1 0.1 L0.9 0.9", stroke: "var(--lp-raised)", "stroke-width": "0.2" });
  shape("path", { d: "M0.1 0.1 L0.9 0.9" });
  return svg;
}

/** An icon, drawn rather than named: three lines, aligned. */
function alignIcon(align: ImageAlign): SVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 12");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "12");
  svg.setAttribute("aria-hidden", "true");
  const widths = [16, 10, 16];
  widths.forEach((width, row) => {
    const line = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    const x = align === "left" ? 0 : align === "right" ? 16 - width : (16 - width) / 2;
    line.setAttribute("x", String(x));
    line.setAttribute("y", String(row * 4.5));
    line.setAttribute("width", String(width));
    line.setAttribute("height", "2");
    line.setAttribute("rx", "1");
    line.setAttribute("fill", "currentColor");
    svg.append(line);
  });
  return svg;
}

/**
 * A row of images, drawn, with the selected one wearing its controls.
 *
 * `eq` compares the line's text **and which image is selected**, which is
 * load-bearing rather than an optimisation for the reason `HtmlPreviewWidget.eq`
 * gives: the decoration set is rebuilt on every keystroke and cursor move, and a
 * widget that called itself new each time would tear down its `<img>` elements
 * and reload the bytes under the reader.
 */
export class ImageRowWidget extends WidgetType {
  /*
    `canEdit`, not `editable`, and the name is load-bearing: `WidgetType`
    already owns `editable` — an internal getter with no setter, which
    `WidgetTile.of` reads to decide whether to put `contenteditable="false"` on
    the widget's DOM. A field of that name is an assignment to it, so the
    constructor threw `Cannot set property editable of #<WidgetType> which has
    only a getter` and took the whole note screen down with it.
  */
  constructor(
    private readonly row: ImageRow,
    private readonly host: ImageHostRef | null,
    private readonly canEdit: boolean,
    private readonly selected: number | null,
  ) {
    super();
  }

  eq(other: ImageRowWidget): boolean {
    return (
      other.row.text === this.row.text &&
      other.canEdit === this.canEdit &&
      other.selected === this.selected
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-lp-images";
    this.fill(view, wrap, []);
    return wrap;
  }

  /**
   * The same pictures with something else changed: a width, an alignment, the
   * selection. The row stays in the document and its decoded `<img>` elements
   * are carried over. Drawing it afresh left the row empty until the host
   * answered, so selecting a picture blinked and resizing one flickered all
   * the way through the drag.
   */
  override updateDOM(dom: HTMLElement, view: EditorView, from: ImageRowWidget): boolean {
    const now = this.row.line.images;
    const before = from.row.line.images;
    if (now.length !== before.length || now.some((image, index) => image.target !== before[index].target)) {
      return false;
    }
    // An open alt field blurs as it leaves, and a blur commits: not from inside this update.
    for (const panel of dom.querySelectorAll<HTMLElement>(".cm-lp-image-alt")) panel.dataset.done = "true";
    const controls = (): HTMLElement[] => [...dom.querySelectorAll<HTMLElement>(".cm-lp-image-handle")];
    const held = controls().find((handle) => handle === document.activeElement);
    const heldAt = held === undefined ? -1 : [...dom.children].indexOf(held.parentElement!);
    this.fill(view, dom, [...dom.querySelectorAll<HTMLImageElement>(".cm-lp-image-img")]);
    // Arrow keys resize from a handle, so the handle keeps the focus between two presses.
    if (held !== undefined) {
      controls()
        .find((handle) => handle.className === held.className && [...dom.children].indexOf(handle.parentElement!) === heldAt)
        ?.focus({ preventScroll: true });
    }
    return true;
  }

  private fill(view: EditorView, wrap: HTMLElement, drawn: readonly HTMLImageElement[]): void {
    wrap.style.justifyContent = ALIGN_STYLE[this.row.line.align];
    wrap.replaceChildren(
      ...this.row.line.images.map((image, index) =>
        this.drawImage(view, wrap, drawn[index], image.target, image.alt, image.width, index),
      ),
    );
  }

  private drawImage(
    view: EditorView,
    wrap: HTMLElement,
    drawn: HTMLImageElement | undefined,
    target: string,
    alt: string,
    width: number | null,
    index: number,
  ): HTMLElement {
    const chosen = this.selected === index;
    const figure = document.createElement("figure");
    /*
      `cm-lp-image-live` is what the cursor and the hover handles hang off: a
      reader gets a picture, a writer gets a picture they can grab. Saying it in
      a class rather than in inline style keeps the whole affordance in the
      stylesheet, where the `--lp-*` contract already lives.
    */
    figure.className = [
      "cm-lp-image",
      this.canEdit ? "cm-lp-image-live" : "",
      chosen ? "cm-lp-image-on" : "",
    ]
      .filter((name) => name !== "")
      .join(" ");
    if (width !== null) figure.style.width = `${width}px`;

    // One that never got its bytes is asked for again instead.
    const kept = drawn?.hasAttribute("src") === true ? drawn : null;
    const img = kept ?? document.createElement("img");
    img.className = "cm-lp-image-img";
    /*
      The alt text is the note's own, and an image with none says so rather than
      being announced as an unlabelled graphic: a screen reader reading "image"
      is worse than one reading the file's name, which is at least what the
      writer chose to call it.
    */
    img.alt = alt === "" ? target : alt;
    img.draggable = false;
    figure.append(img);

    const host = this.host?.current ?? null;
    if (kept !== null) {
      // Already on screen.
    } else if (host === null) {
      this.drawMissing(figure, "unhosted", target, view, wrap, index);
    } else {
      const load = (): Promise<void> =>
        host
          .load(target)
          .then((src) => {
            if (src === null) {
              this.drawMissing(figure, "missing", target, view, wrap, index, load);
              return;
            }
            figure.classList.remove("cm-lp-image-unloaded");
            figure.querySelector(".cm-lp-image-gone")?.remove();
            img.src = src;
          })
          .catch(() => {
            this.drawMissing(figure, "failed", target, view, wrap, index, load);
          });
      void load();
    }

    /*
      THE WHOLE INTERACTION, AND WHY IT IS THIS ONE.

      An image in a note is a thing you point at, so the pointer decides between
      the two verbs by what it does rather than by which tiny target it found:

        - press and release without moving  → SELECT it (ring, handles, toolbar)
        - press and drag past a few pixels  → MOVE it (insertion caret, drop)

      That is Notion's and Craft's behaviour and it is the reason the separate
      grip button is gone: a 26px square with six dots in it is a second target
      to find for a gesture the image itself can carry. Resizing needs no
      selection at all — the side handles appear on hover — so the fast path is
      one drag, and the toolbar is there for everything a drag cannot say.

      `preventDefault` keeps CodeMirror from putting a caret under the press,
      which is what used to turn the picture back into `![[paste-….png]]`.
    */
    if (this.canEdit) {
      figure.addEventListener("pointerdown", (event) => {
        if ((event.target as HTMLElement).closest(".cm-lp-image-bar") !== null) return;
        if ((event.target as HTMLElement).closest(".cm-lp-image-handle") !== null) return;
        if ((event.target as HTMLElement).closest(".cm-lp-image-alt") !== null) return;
        event.preventDefault();
        event.stopPropagation();
        this.beginPress(view, wrap, figure, index, event);
      });
    }

    if (this.canEdit) {
      /*
        The side handles are on every image, hidden until the pointer is over it
        — resizing is the commonest thing anybody does to a picture and it should
        not need a click first. The corners, the badge and the bar belong to the
        selected one, because a picture wearing all of that permanently reads as
        a form control rather than as a picture.
      */
      figure.append(this.drawHandle(view, wrap, index, width, "w"));
      figure.append(this.drawHandle(view, wrap, index, width, "e"));
      if (chosen) {
        figure.append(this.drawBar(view, wrap, index, width));
        for (const corner of ["nw", "ne", "sw", "se"] as const) {
          figure.append(this.drawHandle(view, wrap, index, width, corner));
        }
        figure.append(this.drawBadge(figure, img));
      }
    }
    return figure;
  }

  /**
   * One press on the image: a click if it stays still, a move if it travels.
   *
   * The threshold is what makes both gestures live on one target without either
   * getting in the other's way — a hand on a trackpad never presses perfectly
   * still, and four pixels is under what anybody means by "I moved it".
   */
  private beginPress(
    view: EditorView,
    wrap: HTMLElement,
    figure: HTMLElement,
    index: number,
    event: PointerEvent | MouseEvent,
  ): void {
    const startX = event.clientX;
    const startY = event.clientY;
    let dragging = false;
    let at: number | null = null;
    const caret = document.createElement("div");
    caret.className = "cm-lp-image-caret";

    const move = (moveEvent: PointerEvent | MouseEvent) => {
      const travelled =
        Math.abs(moveEvent.clientX - startX) + Math.abs(moveEvent.clientY - startY);
      if (!dragging && travelled < 4) return;
      if (!dragging) {
        dragging = true;
        figure.classList.add("cm-lp-image-moving");
      }
      at = view.posAtCoords({ x: moveEvent.clientX, y: moveEvent.clientY });
      if (at === null) {
        caret.remove();
        return;
      }
      // Drawn at the foot of the line under the pointer, which is where the
      // line would land — a caret anywhere else is a promise the drop breaks.
      const line = view.state.doc.lineAt(at);
      const box = view.coordsAtPos(line.from);
      if (box === null) return;
      const scroller = view.scrollDOM.getBoundingClientRect();
      caret.style.top = `${box.bottom - scroller.top + view.scrollDOM.scrollTop}px`;
      view.scrollDOM.append(caret);
    };

    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", end);
      caret.remove();
      figure.classList.remove("cm-lp-image-moving");
      if (!dragging) {
        const row = this.rowNow(view, wrap);
        if (row !== null) view.dispatch({ effects: selectImage.of({ from: row.from, index }) });
        return;
      }
      if (at === null) return;
      const drop = at;
      this.edit(view, wrap, (row) => planDrop(view.state, row, index, drop));
      view.dispatch({ effects: selectImage.of(null) });
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    /*
      And the mouse pair as well: a `WebView` on an older iOS delivers mouse
      events for a trackpad and no pointer events at all, and a drag that only
      listens for one of the two is a drag that never ends on that device.
    */
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", end);
  }

  /**
   * An image that has no picture to show, drawn as a small image-sized card in
   * its place rather than the browser's broken-image glyph over a line of
   * storage words (Dev, 2026-11-03). The note keeps its shape, the file's name
   * says which image it was, and the card offers the one thing worth doing:
   * Replace for a writer when there is nothing there, Try again for anyone
   * when the read failed. Selecting, moving and removing still work on the
   * figure around it.
   */
  private drawMissing(
    figure: HTMLElement,
    kind: "missing" | "failed" | "unhosted",
    target: string,
    view: EditorView,
    wrap: HTMLElement,
    index: number,
    retry?: () => Promise<void>,
  ): void {
    figure.querySelector(".cm-lp-image-gone")?.remove();
    figure.classList.add("cm-lp-image-unloaded");
    const title = MISSING_TITLE[kind];
    const name = target.slice(target.lastIndexOf("/") + 1);
    const card = document.createElement("div");
    card.className = "cm-lp-image-gone";
    card.setAttribute("role", "img");
    card.setAttribute("aria-label", `${title}: ${name}`);
    card.append(imageOffIcon());
    const heading = document.createElement("span");
    heading.className = "cm-lp-image-gone-title";
    heading.textContent = title;
    const file = document.createElement("span");
    file.className = "cm-lp-image-gone-name";
    file.textContent = name;
    file.title = target;
    card.append(heading, file);
    const action =
      kind === "failed" && retry !== undefined
        ? { label: "Try again", run: (button: HTMLButtonElement) => {
            button.disabled = true;
            button.textContent = "Loading";
            void retry();
          } }
        : kind === "missing" && this.canEdit
          ? { label: "Replace", run: () => this.askReplacement(view, wrap, index) }
          : null;
    if (action !== null) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "cm-lp-image-gone-action";
      button.textContent = action.label;
      // Its own press: the figure's pointerdown would otherwise take it as a select or a drag.
      button.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        event.stopPropagation();
        action.run(button);
      });
      button.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        action.run(button);
      });
      card.append(button);
    }
    figure.append(card);
  }

  /** The size, as the file will hold it, and as a drag is about to write it. */
  private drawBadge(figure: HTMLElement, img: HTMLImageElement): HTMLElement {
    const badge = document.createElement("span");
    badge.className = "cm-lp-image-badge";
    const say = (): void => {
      const shown = Number.parseInt(figure.style.width, 10) || Math.round(img.getBoundingClientRect().width);
      const ratio = img.naturalWidth > 0 ? img.naturalHeight / img.naturalWidth : 0;
      badge.textContent =
        ratio > 0 ? `${shown} × ${Math.round(shown * ratio)}` : `${shown}px`;
    };
    say();
    // The figure has no size until it is in the document, and a new one at
    // every step of a drag. jsdom has no observer.
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(say).observe(figure);
    // The natural size is unknown until the bytes are decoded.
    img.addEventListener("load", say, { once: true });
    return badge;
  }

  /**
   * The bar: every edit the line can carry, on the image it belongs to.
   *
   * This is what replaced the reveal rule. The width chips are fractions of the
   * reading measure — the fast path — and the handles are the exact one; the
   * three alignment buttons are drawn icons rather than letters, because the
   * first version shipped three empty squares; and Remove takes the image out
   * of the note while leaving the object in the bucket, which is what its own
   * decision says.
   */
  private drawBar(
    view: EditorView,
    wrap: HTMLElement,
    index: number,
    width: number | null,
  ): HTMLElement {
    const bar = document.createElement("div");
    bar.className = "cm-lp-image-bar";
    const measure = this.measureOf(view);

    const press = (element: HTMLElement, run: () => void): void => {
      element.addEventListener("pointerdown", (event) => {
        // Never a caret, and never a lost selection: the bar belongs to the
        // image it is on, and a press on it must not put the cursor in the note.
        event.preventDefault();
        event.stopPropagation();
        // Words typed in an open alt field are written before anything redraws it.
        const field = wrap.querySelector<HTMLElement>(".cm-lp-image-alt-field");
        field?.blur();
        if (field !== null && element === altButton) return;
        run();
      });
    };
    const altButton = document.createElement("button");

    const chip = (label: string, fraction: number): HTMLButtonElement => {
      const target = Math.round(measure * fraction);
      const button = document.createElement("button");
      button.type = "button";
      // Wider than the note is drawn at the note's width, which is Full.
      const on = width !== null && Math.abs(Math.min(width, measure) - target) <= 2;
      button.className = on ? "cm-lp-image-chip cm-lp-image-chip-on" : "cm-lp-image-chip";
      button.textContent = label;
      button.setAttribute("aria-pressed", String(on));
      button.setAttribute("aria-label", `${label} — ${target} pixels wide`);
      press(button, () =>
        this.edit(view, wrap, (row) => planResize(view.state, row, index, target)),
      );
      return button;
    };

    bar.append(chip("S", WIDTH_STEPS[0]));
    bar.append(chip("M", WIDTH_STEPS[1]));
    bar.append(chip("L", WIDTH_STEPS[2]));
    bar.append(chip("Full", WIDTH_STEPS[3]));
    bar.append(this.divider());

    for (const align of ["left", "center", "right"] as const) {
      const button = document.createElement("button");
      button.type = "button";
      const on = this.row.line.align === align;
      button.className = on ? "cm-lp-image-tool cm-lp-image-tool-on" : "cm-lp-image-tool";
      button.setAttribute(
        "aria-label",
        align === "center" ? "Centre" : `Align ${align}`,
      );
      button.setAttribute("aria-pressed", String(on));
      button.append(alignIcon(align));
      press(button, () =>
        this.edit(view, wrap, (row) => planAlign(view.state, row, align)),
      );
      bar.append(button);
    }
    bar.append(this.divider());

    altButton.type = "button";
    altButton.className = "cm-lp-image-tool cm-lp-image-tool-text";
    altButton.textContent = "Alt";
    altButton.setAttribute("aria-label", "Alt text");
    press(altButton, () => this.askAlt(view, wrap, index));
    bar.append(altButton);

    const replace = document.createElement("button");
    replace.type = "button";
    replace.className = "cm-lp-image-tool cm-lp-image-tool-text";
    replace.textContent = "Replace";
    replace.setAttribute("aria-label", "Replace this image");
    press(replace, () => this.askReplacement(view, wrap, index));
    bar.append(replace);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "cm-lp-image-tool cm-lp-image-tool-text cm-lp-image-remove";
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", "Remove this image from the note");
    press(remove, () => this.remove(view, wrap, index));
    bar.append(remove);

    return bar;
  }

  private divider(): HTMLElement {
    const line = document.createElement("span");
    line.className = "cm-lp-image-divider";
    return line;
  }

  /**
   * Alt text, in a field that opens under the bar.
   *
   * Drawn here rather than kept in the widget's own state, because the widget
   * is rebuilt on every transaction: a panel remembered in a field would blink
   * out on the first keystroke somewhere else in the note. It is torn down when
   * it is committed or dismissed, which is the whole of its lifetime.
   */
  private askAlt(view: EditorView, wrap: HTMLElement, index: number): void {
    const figure = wrap.children[index];
    const current = this.rowNow(view, wrap)?.line.images[index]?.alt;
    if (figure === undefined || current === undefined) return;
    const panel = document.createElement("div");
    panel.className = "cm-lp-image-alt";
    const label = document.createElement("label");
    label.textContent = "Alt text";
    label.className = "cm-lp-image-alt-label";
    const field = document.createElement("input");
    field.type = "text";
    field.value = current;
    field.className = "cm-lp-image-alt-field";
    label.append(field);
    panel.append(label);
    const hint = document.createElement("span");
    hint.className = "cm-lp-image-alt-hint";
    hint.textContent = "Read aloud, searchable, and what a reader that cannot fetch the file shows.";
    panel.append(hint);
    figure.append(panel);
    field.focus({ preventScroll: true });
    // Taking the panel out blurs the field, so a closed panel says it is closed first:
    // otherwise Escape saved the words it was pressed to drop.
    const close = (): void => {
      panel.dataset.done = "true";
      panel.remove();
    };
    const commit = (): void => {
      if (panel.dataset.done === "true") return;
      const value = field.value;
      close();
      this.edit(view, wrap, (row) => planAlt(view.state, row, index, value));
    };
    field.addEventListener("keydown", (event) => {
      if (isComposing(event)) return;
      if (event.key === "Enter") {
        event.preventDefault();
        commit();
      } else if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    });
    field.addEventListener("blur", commit);
  }

  /** Replace: the same line, a different object, every other note untouched. */
  private askReplacement(view: EditorView, wrap: HTMLElement, index: number): void {
    const host = this.host?.current ?? null;
    if (host === null) return;
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = "image/*";
    picker.style.display = "none";
    picker.addEventListener("change", () => {
      const file = picker.files?.[0] ?? null;
      picker.remove();
      if (file === null) return;
      void (async () => {
        const stored = await host.upload({
          bytes: await file.arrayBuffer(),
          contentType: file.type,
        });
        if ("error" in stored) return;
        this.edit(view, wrap, (row) => planReplace(view.state, row, index, stored.target));
      })();
    });
    view.dom.append(picker);
    picker.click();
  }

  /** Remove: the line, or one image of it, and never the object in the bucket. */
  private remove(view: EditorView, wrap: HTMLElement, index: number): void {
    this.edit(view, wrap, (row) => planRemove(view.state, row, index));
    view.dispatch({ effects: selectImage.of(null) });
  }

  /**
   * A resize handle. Six of them, and all six change the width only.
   *
   * Aspect is locked because height is never written down, so a corner and a
   * side do the same thing — what differs is which way the drag reads, and the
   * cursor over each says so.
   */
  private drawHandle(
    view: EditorView,
    wrap: HTMLElement,
    index: number,
    width: number | null,
    corner: "nw" | "ne" | "sw" | "se" | "w" | "e",
  ): HTMLElement {
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = `cm-lp-image-handle cm-lp-image-handle-${corner}`;
    handle.setAttribute("aria-label", "Resize image");
    const leftward = corner === "nw" || corner === "sw" || corner === "w";
    handle.addEventListener("pointerdown", (event) => {
      // Never a selection: a press that placed the caret would take this button
      // out of the document mid-drag.
      event.preventDefault();
      event.stopPropagation();
      const measure = this.measureOf(view);
      const startWidth = this.shownWidth(handle, width, measure);
      const startX = event.clientX;
      // A lone centred picture grows on both sides, so its edge keeps up with the hand at twice the travel.
      const reach = this.row.line.align === "center" && this.row.line.images.length === 1 ? 2 : 1;
      let next: number | null = null;
      // The drag is drawn and the release is written: one edit, and one undo.
      const show = (shown: number | null): void => {
        const figure = wrap.children[index];
        if (figure instanceof HTMLElement) figure.style.width = shown === null ? "" : `${shown}px`;
      };
      const move = (moveEvent: PointerEvent) => {
        next = widthFromDrag({
          startWidth,
          deltaX: (moveEvent.clientX - startX) * (leftward ? -reach : reach),
          measure,
          precise: moveEvent.altKey,
        });
        show(next);
      };
      const stop = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", cancel);
      };
      const cancel = () => {
        stop();
        show(width);
      };
      const end = () => {
        stop();
        if (next === null) return;
        const written = next;
        // Nowhere to write it: the picture goes back to the size the note says.
        if (!this.edit(view, wrap, (row) => planResize(view.state, row, index, written))) show(width);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", cancel);
    });
    handle.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      event.preventDefault();
      const measure = this.measureOf(view);
      const step = (event.shiftKey ? 32 : 8) * (event.key === "ArrowRight" ? 1 : -1);
      const next = widthFromDrag({
        startWidth: this.shownWidth(handle, width, measure),
        deltaX: step,
        measure,
        precise: true,
      });
      this.edit(view, wrap, (row) => planResize(view.state, row, index, next));
    });
    return handle;
  }

  /**
   * The row as the document has it *now*, or `null` once it is gone.
   *
   * Asked of the DOM, never of `this.row.from`. A row's text is the whole of
   * its identity here (`eq`), so a line typed above it moves it while its DOM,
   * and these listeners, stay as they were drawn. The old position then named
   * another line: a press selected nothing, and Remove cut that line instead
   * (Dev, 2027-01-01: "image options disappear when there are new lines on top").
   *
   * A row scrolled away while a replacement uploads has no DOM to ask, so it is
   * looked for by its text.
   */
  private rowNow(view: EditorView, wrap: HTMLElement): ImageRow | null {
    if (view.contentDOM.contains(wrap)) {
      const line = view.state.doc.lineAt(view.posAtDOM(wrap));
      const parsed = parseImageLine(line.text);
      return parsed === null ? null : { from: line.from, to: line.to, text: line.text, line: parsed };
    }
    return imageRows(view.state).find((row) => row.text === this.row.text) ?? null;
  }

  /** Write what `plan` decides for the row where it stands now. Answers whether anything was written. */
  private edit(
    view: EditorView,
    wrap: HTMLElement,
    plan: (row: ImageRow) => TransactionSpec | null,
  ): boolean {
    if (view.state.readOnly) return false;
    const row = this.rowNow(view, wrap);
    const spec = row === null ? null : plan(row);
    if (spec === null) return false;
    view.dispatch(spec);
    return true;
  }

  /**
   * The reading measure, which is what a width is a fraction of: the writing's
   * own width, without the padding that centres it in a wide window. Counting
   * the padding made L and Full the same size on a computer.
   */
  private measureOf(view: EditorView): number {
    const style = getComputedStyle(view.contentDOM);
    const padding = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
    const width = Math.round(view.contentDOM.clientWidth - padding);
    return width > MIN_IMAGE_WIDTH ? width : 640;
  }

  /** A drag starts from what is on screen: a width wider than the note is drawn narrower than it says. */
  private shownWidth(handle: HTMLElement, width: number | null, measure: number): number {
    const shown = handle.parentElement?.getBoundingClientRect().width ?? 0;
    return shown > 0 ? Math.round(shown) : (width ?? measure);
  }

  /*
    True for the pointer and key events the controls handle, so a press on the
    image or on a control is never also a click into the line. The widget is
    not editable DOM and nothing inside it is text of the note.
  */
  ignoreEvent(event: Event): boolean {
    return event.type === "pointerdown" || event.type === "keydown";
  }
}
