/** The image controls' drawn icons. Split out of `./widget.ts`. */

import type { ImageAlign } from "../imageLine";

/** A picture frame with a slash through it: an image that is not there. */
export function imageOffIcon(): SVGElement {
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
export function alignIcon(align: ImageAlign): SVGElement {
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
