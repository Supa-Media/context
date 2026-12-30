/**
 * `html-preview` fences: which ones are drawn, the sandboxed document they are
 * drawn from, and the iframe widget that draws them.
 *
 * Part of the Live Preview extension; `../livePreview.ts` is the facade that
 * re-exports the public names and holds the module map.
 */

import type { EditorState } from "@codemirror/state";
import { WidgetType } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import type { SyntaxNode } from "@lezer/common";
import { revealSelection } from "./engagement";
import { selectionTouches } from "./reveal";
import { stillMarkup } from "./stillMarkup";
import { INLINE_MOCK_MAX_BYTES, utf8Bytes } from "@context/shared/src/htmlMocks.cjs";

/* --------------------------- rendered previews ---------------------------- */

/**
 * The one fence tag this editor draws instead of printing, and the whole of the
 * convention: no new file format, no frontmatter switch, no per-note setting.
 *
 * ```` ```html-preview ```` is opt-in because a plain ```` ```html ```` block is
 * somebody quoting HTML — a snippet they are debugging, a fragment they are
 * explaining — and a note that talks about markup must not start executing it.
 */
export const HTML_PREVIEW_TAG = "html-preview";

/**
 * A fence that will be drawn, and the markup it will be drawn from.
 *
 * `from`/`to` are the whole fence including both ```` ``` ```` lines, because
 * that is the range the widget stands in for and the range the caret has to
 * touch to get the source back.
 */
export interface HtmlPreview {
  readonly from: number;
  readonly to: number;
  /** The fence's body, exactly as the file holds it. Never rewritten. */
  readonly html: string;
  /** From `height=<px>` in the fence's info string; `undefined` keeps the default. */
  readonly height?: number;
  /** `desktop` or `mobile` in the fence's info string: the device a live mock is first drawn on (`mockFrame/device.ts`). */
  readonly device?: "desktop" | "mobile";
}

/** Smallest and largest frame a fence may ask for, in CSS pixels. */
export const HTML_PREVIEW_MIN_HEIGHT = 80;
export const HTML_PREVIEW_MAX_HEIGHT = 1200;

/**
 * The `height=<px>` option of an `html-preview` info string, or `undefined`.
 *
 * Summaries write charts this way (```` ```html-preview height=202 ````), so
 * the note reads as an ordinary fence elsewhere and the editor sizes the frame
 * to the chart. Anything malformed — a unit, a decimal, a stray word — is
 * ignored rather than guessed at, and a height outside the range is clamped
 * into it, so a fence can never draw a zero-height or a screen-filling frame.
 */
export function htmlPreviewHeight(info: string): number | undefined {
  for (const word of info.trim().split(/\s+/).slice(1)) {
    const match = /^height=(\d{1,5})$/.exec(word);
    if (match === null) continue;
    const px = Number(match[1]);
    return Math.min(HTML_PREVIEW_MAX_HEIGHT, Math.max(HTML_PREVIEW_MIN_HEIGHT, px));
  }
  return undefined;
}

/** The `desktop` or `mobile` word of an `html-preview` info string (```` ```html-preview mobile ````), or `undefined`. */
export function htmlPreviewDevice(info: string): "desktop" | "mobile" | undefined {
  for (const word of info.trim().toLowerCase().split(/\s+/).slice(1)) {
    if (word === "desktop" || word === "mobile") return word;
  }
  return undefined;
}

/** A fence's whole info string, trimmed, or `""`. */
export function fenceInfo(
  doc: { sliceString: (from: number, to: number) => string },
  fence: SyntaxNode,
): string {
  const info = fence.getChild("CodeInfo");
  return info === null ? "" : doc.sliceString(info.from, info.to).trim();
}

/** The first word of a fence's info string, lower-cased, or `null`. */
export function fenceTag(
  doc: { sliceString: (from: number, to: number) => string },
  fence: SyntaxNode,
): string | null {
  const first = fenceInfo(doc, fence).split(/\s+/)[0];
  return first === undefined || first === "" ? null : first.toLowerCase();
}

/**
 * What is between a fence's two ```` ``` ```` lines, read off the text.
 *
 * Off the *text* rather than off a `CodeText` child, and that is not
 * incidental: `FENCE_LANGUAGES` makes the grammar parse the inside of an
 * `html`, `css` or `js` fence into real nodes, so "the fence's content" is one
 * leaf for some tags and a subtree for others. A tag that is wired up today is
 * one dependency bump away from being wired up tomorrow, and a preview that
 * silently renders half its diagram would be the failure. Two line boundaries
 * are exact whatever the grammar does inside them.
 *
 * An unterminated fence — the state a note is in for as long as somebody is
 * typing one — has a single `CodeMark`, and its body runs to the end of the
 * node.
 */
export function fenceBody(
  doc: { lineAt: (pos: number) => { from: number; to: number }; length: number; sliceString: (from: number, to: number) => string },
  fence: SyntaxNode,
): string {
  const marks = fence.getChildren("CodeMark");
  const open = marks[0];
  if (open === undefined) return "";
  const start = doc.lineAt(open.from).to + 1;
  if (start > doc.length) return "";
  const close = marks.length > 1 ? marks[marks.length - 1] : null;
  const end = close === null ? fence.to : doc.lineAt(close.from).from - 1;
  return start >= end ? "" : doc.sliceString(start, end);
}

/**
 * Every `html-preview` fence that should be drawn right now.
 *
 * Pure over the state, like every other pass in this file, and conditional on
 * the selection like the mark-hiding is: **a drawn diagram becomes its own
 * fence again the moment the caret enters it.** That is this file's central
 * rule — you cannot edit syntax you cannot see — and a diagram is the case
 * where breaking it would hurt most, because the markup underneath is the only
 * place the diagram can be changed.
 *
 * Two fences are deliberately left as text rather than drawn:
 *
 *  - **One that does not start at the margin.** A fence indented inside a list
 *    item does not occupy whole lines, and a block widget can only replace
 *    whole lines. An honest code block beats a widget that eats half a list.
 *  - **One with an empty body.** There is nothing to draw, and a zero-height
 *    frame is a gap in the note that nothing explains.
 *
 * `frontEnd` excludes the frontmatter, for the reason `hangingIndents` states:
 * metadata is drawn as metadata, and a `---` block that happens to contain a
 * fence is still YAML.
 */
export function htmlPreviews(state: EditorState, frontEnd = 0): HtmlPreview[] {
  return htmlFencesTagged(state, HTML_PREVIEW_TAG, frontEnd);
}

/** `htmlPreviews` for the tag named: the scripts-off HTML block (`mockFrame/still.ts`) is found by the same rules. */
export function htmlFencesTagged(state: EditorState, tag: string, frontEnd: number): HtmlPreview[] {
  const previews: HtmlPreview[] = [];
  const selection = revealSelection(state);
  syntaxTree(state).iterate({
    from: 0,
    to: state.doc.length,
    enter(node) {
      if (node.from < frontEnd) return;
      if (node.name !== "FencedCode") return;
      const fence = node.node;
      if (fenceTag(state.doc, fence) !== tag) return;
      if (
        state.doc.lineAt(fence.from).from !== fence.from ||
        state.doc.lineAt(fence.to).to !== fence.to
      ) {
        return;
      }
      if (selectionTouches({ from: fence.from, to: fence.to }, selection)) return;
      /*
        An unclosed fence is code, never a mock: CommonMark runs it to the end
        of the note, and drawn it would swallow every heading after it from the
        moment somebody types the opening line (`htmlMocks.cjs`).
      */
      if (fence.getChildren("CodeMark").length < 2) return;
      const html = fenceBody(state.doc, fence);
      if (html.trim() === "") return;
      // Over the inline limit it stays code: a save of it is refused with the fix (`inlineMockRefusal`).
      if (utf8Bytes(html) > INLINE_MOCK_MAX_BYTES) return;
      const info = fenceInfo(state.doc, fence);
      const height = htmlPreviewHeight(info);
      const device = htmlPreviewDevice(info);
      previews.push({ from: fence.from, to: fence.to, html, ...(height === undefined ? {} : { height }), ...(device === undefined ? {} : { device }) });
    },
  });
  return previews;
}

/**
 * What the frame is allowed to reach, which is nothing.
 *
 * The `sandbox` attribute already stops the note being code. This stops it
 * being a **beacon**: `background:url(https://…)` needs no JavaScript, and a
 * fetch from a note a stranger emailed you is a read receipt on a document you
 * did not ask for — it tells the sender the moment you opened it, and which
 * note. `default-src 'none'` closes that, and `img-src data:` still lets a
 * diagram carry its own artwork inline. There is no `font-src`: a webfont is a
 * fetch like any other.
 */
const PREVIEW_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:";

/**
 * The document the frame is handed: the fence's markup, less what can reach an
 * address (`stillMarkup.ts`).
 *
 * Script is still the browser's to refuse, by the bare `sandbox`, and nothing
 * here is relied on for that. The markup is filtered for what the sandbox and
 * the CSP leave open: some elements contact another host just by being drawn.
 *
 * `color-scheme: light` and a white ground are the one opinion this document
 * holds, and it is the opposite of the rule the rest of this file follows about
 * never baking a colour in. The reason is that the host's `--lp-*` custom
 * properties cannot cross into the frame — a sandboxed document inherits no
 * cascade from its parent — so a diagram authored against a light ground, which
 * is every diagram anybody has written so far, would be dark ink on a dark
 * console. A preview is a drawing with a palette of its own, like an image, and
 * an image keeps its own background in dark mode too.
 */
export function previewDocument(html: string): string {
  return `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">
<style>
html { color-scheme: light; background: #ffffff; }
/* The frame is sized by the host and clipped by it; nothing in here scrolls. */
html, body { margin: 0; padding: 0; overflow: hidden; }
body { padding: 12px; box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
</style>
${stillMarkup(html)}
`;
}

/**
 * A diagram, drawn by the browser, in a frame that cannot run a line of code.
 *
 * ## The threat, stated once
 *
 * **Anyone can email `<name>@context.lc`** — that is the ingestion design, not
 * a gap in it. So a note this renders may have been written by a stranger, and
 * the console it renders in holds a live authenticated Convex connection. The
 * danger was never HTML or CSS; it is script execution inside that session.
 *
 * ## The mitigation is one attribute, and it is the browser's
 *
 * A `sandbox` attribute with an empty value denies **everything** the frame
 * could otherwise do, script execution included. There is no allow-list to keep
 * current and nothing of ours to get wrong.
 *
 *  - **`allow-scripts` is never added.** It would run the note's JavaScript, in
 *    an opaque origin — which still reaches `fetch`, `postMessage` to the
 *    parent, and anything the parent listens for.
 *  - **`allow-same-origin` is never added.** Together with `allow-scripts` the
 *    two are worse than either: a frame that is same-origin *and* scripted can
 *    reach `parent.document` and remove its own `sandbox` attribute.
 *
 * `__tests__/livePreview.test.ts` asserts on the attribute; `e2e/webkit/`
 * asserts that a `<script>` in the fence does not run, which is the half jsdom
 * cannot prove — jsdom does not enforce iframe sandboxing at all, so a green
 * jsdom test about script execution would be a false green.
 *
 * ## Why `tabindex="-1"` on the frame
 *
 * It keeps Tab out of the document inside too. A link in here has nowhere of its
 * own to go: `#` resolves against the app's address, so Enter on one loaded the
 * app where the picture was. Not `inert`, which would also keep a screen reader
 * from the words: a received mock has no Run to hear them by.
 *
 * ## Why `pointer-events: none` on the frame
 *
 * The frame is a separate document and swallows its own clicks. Without this
 * there is no pointer route back to the source at all: you could see the
 * diagram and never click into the fence that draws it, which is precisely the
 * "an editor that hides syntax you cannot edit" failure this file exists to
 * avoid. The preview has nothing to interact with anyway — no scripts, and a
 * link in a bare-sandbox frame cannot navigate.
 */
export class HtmlPreviewWidget extends WidgetType {
  constructor(
    private readonly html: string,
    /** The frame's height in CSS pixels; the default is the stylesheet's. */
    private readonly height?: number,
  ) {
    super();
  }
  /*
    Compared on the markup, and load-bearing rather than an optimisation: the
    decoration set is rebuilt on every keystroke and every cursor move, and a
    widget that reported itself new each time would tear the iframe down and
    reload its document under the reader's eyes several times a second.
  */
  eq(other: HtmlPreviewWidget): boolean {
    return other.html === this.html && other.height === this.height;
  }
  toDOM(): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-lp-preview";
    const frame = document.createElement("iframe");
    frame.className = "cm-lp-preview-frame";
    /*
      The empty string is the value that denies everything. `setAttribute` with
      "" rather than a property assignment, because `frame.sandbox = ""` writes
      through a `DOMTokenList` and reads back as an empty list that is easy to
      mistake for an absent attribute in a test. The attribute is the security
      model; it is set in the plainest way there is.
    */
    frame.setAttribute("sandbox", "");
    frame.setAttribute("tabindex", "-1");
    frame.setAttribute("srcdoc", previewDocument(this.html));
    // Only when the fence asked for a height; otherwise the stylesheet's default stands.
    if (this.height !== undefined) frame.style.height = `${this.height}px`;
    // A frame with no title is an unlabelled region to a screen reader, and
    // there is nothing inside this one it could read out instead.
    frame.setAttribute("title", "Rendered preview");
    frame.setAttribute("loading", "lazy");
    wrap.append(frame);
    // Spaced by the block's padding, not the card's margin: CodeMirror measures
    // a block widget without its margins (`BLOCK_WIDGET_ROOTS`).
    const block = document.createElement("div");
    block.className = "cm-lp-preview-block";
    block.append(wrap);
    return block;
  }
  /* A click on the preview should place the caret, which is what reveals it. */
  ignoreEvent(): boolean {
    return false;
  }
}
