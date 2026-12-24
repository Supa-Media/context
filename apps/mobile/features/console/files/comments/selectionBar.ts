/**
 * The parts of the small bar with Comment and Ask Tex (Dev, 2026-12-24), shared
 * by the three places that show it: selected words in a note (`seltool.ts`), a
 * cell of a table in a note (`csvEmbed/cellCard.ts`) and a cell of a sheet
 * (`sheet/CellComments.web.tsx`). It is the menus' paper with a clear edge, a
 * drawn icon and a word on each button. Over words it says its shortcuts too;
 * over a cell they are only in the hover tip, so the bar stays short.
 */

import { isApplePlatform } from "../../../design/applePlatform";
import { iconStrokes } from "../../../design/components/icons/strokes";
import { el } from "./dom";

const SVG_NS = "http://www.w3.org/2000/svg";
/** `strokeFor(16)`, the icons' own brush at this size (`design/components/Icon.tsx`, which is not importable outside React). */
const BRUSH = 12;
/** Tex's # with its two bars leaning, on a box of 100, at the icons' own weight. */
const HASH = ["M40 12L30 88", "M70 12L60 88", "M14 36h74", "M10 66h74"];

function drawn(paths: readonly { d: string; weight: number }[], className: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", className);
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const { d, weight } of paths) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    path.setAttribute("stroke-width", String(BRUSH * weight));
    svg.append(path);
  }
  return svg;
}

export type BarTool = "comment" | "tex";

/** The bar's buttons: Comment, and Ask Tex after a hairline where Tex is in the note. */
export function barButtons(run: (tool: BarTool) => void, { tex, shortcuts }: { tex: boolean; shortcuts: boolean }): HTMLElement[] {
  const mac = isApplePlatform();
  const button = (tool: BarTool, label: string, letter: string, face: Node) => {
    const shortcut = mac ? `⌘${letter}` : `Ctrl+${letter}`;
    const node = el("button", "cm-seltool-btn");
    node.type = "button";
    node.title = `${label} (${shortcut})`;
    node.setAttribute("aria-label", `${label}, ${shortcut}`);
    node.append(face, el("span", undefined, label));
    if (shortcuts) node.append(el("kbd", undefined, shortcut));
    node.addEventListener("click", (event) => {
      event.stopPropagation();
      run(tool);
    });
    return node;
  };
  const nodes: HTMLElement[] = [button("comment", "Comment", "M", drawn(iconStrokes("chat"), "cm-seltool-icon"))];
  if (tex) {
    const line = el("span", "cm-seltool-line");
    line.setAttribute("aria-hidden", "true");
    const hash = drawn(HASH.map((d) => ({ d, weight: 1 })), "cm-seltool-icon cm-texbtn");
    nodes.push(line, button("tex", "Ask Tex", "L", hash));
  }
  return nodes;
}

/** The air between a cell and its bar. */
const GAP = 2;
/** How far the bar may lie over the header's foot, under the column's name, before it goes below its cell instead. */
const HEAD_OVERLAP = 4;

interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * Where a cell's bar goes, in the cell's own coordinates: above it at its right
 * edge, over the row already read. Under the header there is no such row, so it
 * goes below, and the column's name stays readable.
 */
export function cellBarPlace(cell: Box, bar: { width: number; height: number }, edge: { headBottom: number; left: number }): { top: number; left: number } {
  const above = cell.top - GAP - bar.height;
  return {
    top: above < edge.headBottom - HEAD_OVERLAP ? cell.bottom + GAP : above,
    left: Math.max(edge.left, cell.right - bar.width),
  };
}
