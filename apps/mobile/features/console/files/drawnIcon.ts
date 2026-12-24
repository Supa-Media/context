import type { IconName } from "../../design/components/icons/names";
import { iconStrokes } from "../../design/components/icons/strokes";

const SVG_NS = "http://www.w3.org/2000/svg";
/** `strokeFor(16)`, the icons' own brush at this size (`design/components/Icon.tsx`, which is not importable outside React). */
const BRUSH = 12;

/** Strokes on a box of 100 as an svg in `currentColor`, for the parts of a note drawn outside React. */
export function drawnStrokes(paths: readonly { d: string; weight: number }[], className: string): SVGSVGElement {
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

/** One of the app's icons, by name. */
export const drawnIcon = (name: IconName, className: string): SVGSVGElement => drawnStrokes(iconStrokes(name), className);
