/**
 * Where a pressed or held link is drawn, so the menu it opens hangs from it
 * (SUPA-341). On a phone the editor runs in a web view, so the rect crosses the
 * bridge and `inWindow` moves it from the web view's corner to the window's.
 */

import type { EditorView } from "@codemirror/view";
import type { Anchor } from "../../design/components/popoverPlacement";

/** A link's box, as a menu is anchored: every side known. */
export type LinkRect = Required<Anchor>;

/** What a link is drawn as: a note link either way, and a web link (`livePreview`). */
const DRAWN = ".cm-note-link, .cm-note-link-unresolved, .cm-lp-link";

/**
 * The box round a link's words, over every line they wrap to.
 *
 * Read off the drawn words, not `coordsAtPos`: a link's hidden `[[` can sit at
 * the end of the line above the words, and the menu then hung from there.
 */
export function linkRect(view: EditorView, span: { from: number; to: number }): LinkRect | undefined {
  const drawn = [...view.contentDOM.querySelectorAll(DRAWN)].filter((element) => {
    const at = view.posAtDOM(element, 0);
    return at >= span.from && at < span.to;
  });
  const boxes = drawn.flatMap((element) => [...element.getClientRects()]).filter((box) => box.width > 0);
  if (boxes.length === 0) return undefined;
  const x = Math.min(...boxes.map((box) => box.left));
  const y = Math.min(...boxes.map((box) => box.top));
  return { x, y, width: Math.max(...boxes.map((box) => box.right)) - x, height: Math.max(...boxes.map((box) => box.bottom)) - y };
}

/** A rect read off the bridge, or `undefined`: the menu then opens where it does with none. */
export function decodeLinkRect(value: unknown): LinkRect | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { x, y, width, height } = value as Record<string, unknown>;
  if (![x, y, width, height].every((side) => typeof side === "number" && Number.isFinite(side))) return undefined;
  return { x, y, width, height } as LinkRect;
}

/** The web view's rect in the window, given where the web view itself starts. */
export function inWindow(at: LinkRect, origin: { x: number; y: number }): LinkRect {
  return { ...at, x: at.x + origin.x, y: at.y + origin.y };
}
