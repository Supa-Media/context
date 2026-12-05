/**
 * The four glyphs an embedded CSV and the long-table tip draw, as the
 * doc-collaboration artboard draws them: 24-unit strokes in `currentColor`,
 * so each takes its colour from the rule it sits in.
 */

const PATHS = {
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 10v10"/>',
  arrow: '<path d="M7 17 17 7M8 7h9v9"/>',
  gap: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M10 13l4 4M14 13l-4 4"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName): HTMLElement {
  const wrap = document.createElement("span");
  wrap.className = `cm-lp-csv-icon cm-lp-csv-icon-${name}`;
  wrap.setAttribute("aria-hidden", "true");
  wrap.innerHTML = `<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${PATHS[name]}</svg>`;
  return wrap;
}
