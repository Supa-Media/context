/**
 * An author's HTML in a note, with its scripts off: the ```` ```html-block ````
 * fence (SUPA-286, decision 3; `docs/decisions/app-and-console/html-blocks.md`).
 *
 * Not a live mock (`widget.ts`), which runs its page. Here the app frames a
 * fixed page of ours on the separate address (`/v1/still`,
 * `infra/embed-sandbox/src/still.js`) and posts it the HTML; that page draws it
 * in a second frame whose `sandbox` is empty. So the frame below carries
 * `allow-scripts` for our page alone, and the author's HTML never has it.
 *
 * **Where a build names no separate address, the fence stays code.** It never
 * falls back to a frame on the app's own address: no separate frame, no HTML
 * (Bug Basher's condition 3).
 */

import { Facet, type EditorState, type Range } from "@codemirror/state";
import { Decoration, WidgetType } from "@codemirror/view";
import { HTML_BLOCK_TAG } from "@context/shared/src/htmlMocks.cjs";
import { htmlFencesTagged, type HtmlPreview } from "../livePreview/htmlPreview";
import { PREFIX, PROTOCOL, READY_TIMEOUT_MS, readFrameMessage, sandboxOrigin } from "./bridge";

/** The page's path on the sandbox Worker. */
export const STILL_PATH = "/v1/still";
/** A block's height when its fence names none; a taller page scrolls inside. */
export const STILL_DEFAULT_HEIGHT = 320;

/** The separate address blocks are drawn on, or `null` where there is none. */
export const stillHost = Facet.define<string, string | null>({
  combine: (values) => values[0] ?? null,
});

/**
 * The address this build names: the live mocks' sandbox Worker, unless
 * `EXPO_PUBLIC_HTML_BLOCK_ORIGIN` names another, as a pull request's preview
 * does (`docs/preview-sandbox.md`).
 */
export function configuredStillOrigin(): string | null {
  return sandboxOrigin(process.env.EXPO_PUBLIC_HTML_BLOCK_ORIGIN) ?? sandboxOrigin(process.env.EXPO_PUBLIC_EMBED_SANDBOX_ORIGIN);
}

/** The blocks to draw now: none without a separate address. */
export function stillBlocks(state: EditorState, frontEnd = 0): HtmlPreview[] {
  return state.facet(stillHost) === null ? [] : htmlFencesTagged(state, HTML_BLOCK_TAG, frontEnd);
}

export function stillDecorations(state: EditorState, blocks: readonly HtmlPreview[]): Range<Decoration>[] {
  const origin = state.facet(stillHost);
  if (origin === null) return [];
  return blocks.map((block) => Decoration.replace({ widget: new HtmlBlockWidget(block.html, origin, block.height), block: true }).range(block.from, block.to));
}

/** Keyed by the DOM: CodeMirror may destroy a different instance than it drew (`diagram.ts`). */
const teardowns = new WeakMap<HTMLElement, () => void>();

function div(className: string, text = ""): HTMLElement {
  const node = document.createElement("div");
  node.className = className;
  node.textContent = text;
  return node;
}

export class HtmlBlockWidget extends WidgetType {
  constructor(
    private readonly html: string,
    private readonly origin: string,
    private readonly height: number = STILL_DEFAULT_HEIGHT,
  ) {
    super();
  }

  /* On what is drawn: a widget new on every keystroke would reload the frame under the reader. */
  eq(other: HtmlBlockWidget): boolean {
    return other.html === this.html && other.origin === this.origin && other.height === this.height;
  }

  get estimatedHeight(): number {
    return this.height + 36;
  }

  toDOM(): HTMLElement {
    // The live mock's box and header, so the block has the same visible edge. The header is ours, outside the frame.
    const block = div("cm-lp-mock-block");
    const box = div("cm-lp-mock");
    const head = div("cm-lp-mock-head");
    head.append(div("cm-lp-mock-name", "HTML"), div("cm-lp-html-block-state", "Scripts off"));
    const body = div("cm-lp-mock-body");
    body.style.height = `${this.height}px`;
    box.append(head, body);
    block.append(box);

    const frame = document.createElement("iframe");
    frame.className = "cm-lp-mock-frame";
    // For our page's one script. The author's HTML goes in a frame inside it whose sandbox is empty (`still.js`).
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.setAttribute("title", "HTML block, scripts off");
    frame.setAttribute("src", `${this.origin}${STILL_PATH}`);
    body.append(frame);

    const onMessage = (event: MessageEvent): void => {
      // Only "ready", only from this frame's own window with the sandbox's opaque origin.
      if (readFrameMessage(event, frame.contentWindow, "")?.type !== "ready") return;
      clearTimeout(timer);
      // Answered every time: the editor may move this block, and a moved frame loads its page again. `*` because an opaque origin matches no named target; the window is checked above.
      frame.contentWindow?.postMessage({ v: PROTOCOL, type: `${PREFIX}still`, html: this.html }, "*");
    };
    const timer = setTimeout(() => {
      body.replaceChildren(div("cm-lp-mock-stopped", "This HTML could not be loaded"));
    }, READY_TIMEOUT_MS);
    window.addEventListener("message", onMessage);
    teardowns.set(block, () => {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
    });
    return block;
  }

  destroy(dom: HTMLElement): void {
    teardowns.get(dom)?.();
    teardowns.delete(dom);
  }

  /* A click on the header places the caret, which brings the source back; the frame takes its own. */
  ignoreEvent(): boolean {
    return false;
  }
}
