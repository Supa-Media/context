/**
 * Where a pressed or held link is drawn, so the menu it opens hangs from it
 * (SUPA-341). On a phone the editor runs in a web view, so the rect crosses the
 * bridge and `inWindow` moves it from the web view's corner to the window's.
 */

import type { EditorView } from "@codemirror/view";
import type { Anchor } from "../../design/components/popoverPlacement";

/** A link's box, as a menu is anchored: every side known. */
export type LinkRect = Required<Anchor>;

/** The box round a link's words. A link that wraps gets the box round all its lines. */
export function linkRect(view: EditorView, span: { from: number; to: number }): LinkRect | undefined {
  const start = view.coordsAtPos(span.from, 1);
  const end = view.coordsAtPos(span.to, -1);
  if (start === null || end === null) return undefined;
  const x = Math.min(start.left, end.left);
  return { x, y: start.top, width: Math.max(start.right, end.right) - x, height: Math.max(start.bottom, end.bottom) - start.top };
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
