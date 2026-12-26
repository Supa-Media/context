import type { IconName } from "../../design/components/icons/names";
import { iconStrokes } from "../../design/components/icons/strokes";
import { ICONS } from "../../console/files/contextIcons/drawings";
import { drawnStrokes } from "../../console/files/jobIcons/geometry";

/**
 * The console's icons: the app's own drawn set (SUPA-337, Dev, 2026-12-24), as the inside of an SVG on the 100 box, for
 * a page that is HTML strings. The console's names are kept; each says which drawing it is.
 */
const NAMES: Record<string, IconName> = {
  home: "home", people: "people", wait: "clock", flag: "sliders", report: "info", usage: "touch", text: "chat",
  phone: "phone", cost: "card", box: "drive", search: "search", key: "key", gear: "gear", car: "chevronDown",
  next: "chevronRight", filter: "filter", x: "close", sun: "sun", auto: "laptop", side: "panelLeft", out: "openTab",
  person: "person", ok: "checkCircle", waiting: "clock", bad: "info",
};
/** Drawings the app's chrome has no name for: a page's own icon. */
const PAGE_ICONS: Record<string, string> = { growth: "chart", moon: "moon" };

const drawn = new Map<string, string>();

/** One icon's paths, or none for a name the console does not have. */
export function iconPaths(key: string): string {
  const known = drawn.get(key);
  if (known !== undefined) return known;
  const name = NAMES[key];
  const page = PAGE_ICONS[key];
  const strokes = name !== undefined ? iconStrokes(name) : page !== undefined ? drawnStrokes(`icon:${page}`, page, ICONS[page]!) : [];
  const paths = strokes.map((stroke) => `<path d="${stroke.d}"${"weight" in stroke && stroke.weight !== 1 ? ` style="stroke-width:${11 * stroke.weight}"` : ""}/>`).join("");
  drawn.set(key, paths);
  return paths;
}

export const ic = (key: string, cls = "i") => `<svg class="${cls}" viewBox="0 0 100 100" aria-hidden="true">${iconPaths(key)}</svg>`;
