/**
 * A line graph with a point to read (Dev, 2026-12-22): the Usage page's visits by hour and by weekday. A page writes
 * `graph(...)` into its HTML and `fitCharts` calls `drawGraphs` after each redraw, so the lines and the 11px labels are
 * drawn at the graph's real width and never stretch. Pointing, tapping or the arrow keys pick the nearest point.
 */
import { esc } from "./kit";

export type GraphPoint = { label: string; value: number; tip: string };

/** `peak` is the point that gets a dot; `start` is written out at the left edge instead of the first label. */
export function graph(id: string, name: string, points: GraphPoint[], { peak = -1, start = "" } = {}): string {
  const data = JSON.stringify(points.map((p) => [p.label, p.value, p.tip]));
  const spoken = `${name}. ${points.map((p) => p.tip).join("; ")}`;
  return `<div class="graph" id="${esc(id)}" tabindex="0" role="group" aria-label="${esc(spoken)}" data-points="${esc(data)}" data-peak="${peak}" data-start="${esc(start)}"></div>`;
}

const HEIGHT = 170;
const LEFT = 26;
const RIGHT = 4;
const TOP = 10;

/** Whole steps, at most four of them, so an axis of visits never reads 0.5. */
export function axis(max: number): { top: number; step: number } {
  let unit = 1;
  for (;;) {
    for (const m of [1, 2, 5]) if (max / (m * unit) <= 4) return { step: m * unit, top: Math.max(1, Math.ceil(max / (m * unit))) * m * unit };
    unit *= 10;
  }
}

export function drawGraphs(root: ParentNode) {
  root.querySelectorAll<HTMLElement>(".graph").forEach((el) => {
    const width = el.clientWidth;
    // A folded panel has no width yet; opening it draws.
    if (width && el.dataset.w !== String(width)) draw(el, width);
  });
}

function draw(el: HTMLElement, width: number) {
  const points = JSON.parse(el.dataset.points ?? "[]") as [string, number, string][];
  const peak = Number(el.dataset.peak);
  const start = el.dataset.start ?? "";
  const { top, step } = axis(Math.max(...points.map((p) => p[1])));
  const slot = (width - LEFT - RIGHT) / points.length;
  const x = (i: number) => LEFT + slot * (i + 0.5);
  const y = (v: number) => TOP + (HEIGHT - TOP) * (1 - v / top);
  let g = "";
  for (let v = 0; v <= top; v += step) {
    g += `<line class="grid" x1="${LEFT}" x2="${width}" y1="${y(v)}" y2="${y(v)}"/><text x="${LEFT - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  }
  const line = "M" + points.map((p, i) => `${x(i).toFixed(1)} ${y(p[1]).toFixed(1)}`).join("L");
  g += `<path d="${line}L${x(points.length - 1)} ${HEIGHT}L${x(0)} ${HEIGHT}Z" fill="var(--c1)" opacity=".1"/>`;
  g += `<path d="${line}" fill="none" stroke="var(--c1)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  const dot = (cls: string, at: string) => `<circle class="${cls}" ${at} r="4" fill="var(--c1)" stroke="var(--ground)" stroke-width="2"/>`;
  if (peak >= 0) g += dot("peak", `cx="${x(peak)}" cy="${y(points[peak][1])}"`);
  const narrow = width < 480;
  const every = points.length <= 7 ? 1 : narrow ? 6 : 3;
  points.forEach((p, i) => {
    // The start is a longer label, so on a phone the next one would run into it.
    if (i % every !== 0 || (start && narrow && i === every)) return;
    const first = i === 0 && start !== "";
    g += `<text x="${first ? LEFT : x(i)}" y="${HEIGHT + 20}" text-anchor="${first ? "start" : "middle"}">${esc(first ? start : p[0])}</text>`;
  });
  el.innerHTML = `<svg width="${width}" height="${HEIGHT + 26}" aria-hidden="true">${g}${dot("dot", 'visibility="hidden"')}</svg><div class="tip" role="status" hidden></div>`;
  el.dataset.w = String(width);

  const tip = el.querySelector<HTMLElement>(".tip")!;
  const mark = el.querySelector<SVGElement>(".dot")!;
  let picked = -1;
  const outside = (e: Event) => {
    if (!el.contains(e.target as Node)) clear();
  };
  const clear = () => {
    tip.hidden = true;
    mark.setAttribute("visibility", "hidden");
    document.removeEventListener("pointerdown", outside);
  };
  const pick = (to: number) => {
    picked = Math.max(0, Math.min(points.length - 1, to));
    const [, value, text] = points[picked];
    mark.setAttribute("cx", String(x(picked)));
    mark.setAttribute("cy", String(y(value)));
    mark.setAttribute("visibility", "visible");
    tip.hidden = false;
    tip.textContent = text;
    tip.style.left = `${Math.max(0, Math.min(width - tip.offsetWidth, x(picked) - tip.offsetWidth / 2))}px`;
    tip.style.top = `${y(value) - tip.offsetHeight - 10}px`;
    document.addEventListener("pointerdown", outside);
  };
  // Assigned, not added: a graph drawn again at a new width keeps one set.
  el.onpointermove = el.onpointerdown = (e) => pick(Math.floor((e.clientX - el.getBoundingClientRect().left - LEFT) / slot));
  // A finger lifting also leaves, and what it tapped should stay readable.
  el.onpointerleave = (e) => {
    if (e.pointerType === "mouse") clear();
  };
  el.onblur = clear;
  el.onkeydown = (e) => {
    if (e.key === "Escape") clear();
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    pick(picked < 0 ? 0 : picked + by);
  };
}
