import { motion } from "./tokens/motion";

/**
 * What kind of thing is leaving, which decides what may still be fading when
 * the next thing arrives (`arriveAlone`):
 *
 *  - `popup`: a menu, a question or a page with Close. It has words on it.
 *  - `line`: the Undo line. It has words on it too, somewhere else on the screen.
 *  - `veil`: a page stepped back behind a phone's menu. Nothing is written on
 *    it, so it is always left to finish, under whatever arrives next.
 */
export type LeavingLayer = "popup" | "line" | "veil";

type Copy = { readonly node: HTMLElement; layer: LeavingLayer; readonly dimmed: boolean; readonly part: Element | null };
const live = new Set<Copy>();

/**
 * A popup leaves at the quick speed (UI guide, section 6), and the app does
 * not wait for it.
 *
 * Whatever closes a menu, a question or the Undo line has already happened by
 * the time it goes: the note is archived, the next menu is open, the state
 * that held it is cleared. Keeping the real thing on the screen while it fades
 * would mean a popup that can still be pressed after it was answered,
 * and every caller learning to wait for it. So the real one goes at once, as
 * it always did, and what fades is a picture of it: a copy of its DOM, left in
 * the same place, that takes no press, has no name for a screen reader and no
 * test id, and removes itself.
 *
 * A popup closed while it was still arriving goes on from where it had got to:
 * the copy starts at the opacity and the size the real one had reached.
 *
 * Called from a layout effect's cleanup, which React runs while the node is
 * still in the page. Reduced motion, or a browser with no animations, leaves
 * nothing behind.
 */
export function leaveBehind(
  node: unknown,
  how: {
    layer?: LeavingLayer;
    /** Where the whole copy ends, as a CSS transform: a menu shrinks back toward its button. */
    to?: string;
    /**
     * A part inside that moves on its own while the whole fades: a question's
     * card settling back. With `fades`, only the part fades, where it is: a
     * page's words, on a ground that covers the app until they are gone.
     */
    part?: { find: (within: HTMLElement) => Element | null; to?: string; fades?: boolean };
  } = {},
): void {
  const from = node as HTMLElement | null;
  if (from === null || typeof from.getBoundingClientRect !== "function" || typeof from.animate !== "function") return;
  if (typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const box = from.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return;
  const now = window.getComputedStyle(from);
  const grown = placeOf(now);
  const partNow = how.part === undefined ? null : how.part.find(from);
  const partStyle = partNow === null ? null : window.getComputedStyle(partNow);
  const partGrown = partStyle?.transform || "none";
  const partShown = partStyle?.opacity || "1";
  const fades = how.part?.fades === true;
  // How far each list inside was scrolled is not in a copy either. A page closed half way down would jump to its top.
  const scrolled = [from, ...from.querySelectorAll("*")].map((each) => [each.scrollLeft, each.scrollTop] as const);

  const copy = from.cloneNode(true) as HTMLElement;
  // What was typed is a property, not an attribute, so a copied field would come back empty. A typed secret is
  // not copied: the picture of a password field fades empty.
  const typed = from.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
  copy.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea").forEach((field, index) => {
    field.value = field.getAttribute("type") === "password" ? "" : (typed[index]?.value ?? "");
  });
  const part = how.part?.find(copy) ?? null;
  for (const each of [copy, ...copy.querySelectorAll("*")]) {
    for (const name of each.getAttributeNames()) {
      if (name === "id" || name === "role" || name === "tabindex" || name === "data-testid" || name.startsWith("aria-")) each.removeAttribute(name);
    }
  }
  copy.setAttribute("aria-hidden", "true");
  copy.setAttribute("inert", "");
  Object.assign(copy.style, {
    position: "fixed",
    // Where its box is laid out, under any growing it was still doing: the copy takes that up itself, below.
    left: `${box.left - grown.x}px`,
    top: `${box.top - grown.y}px`,
    right: "auto",
    bottom: "auto",
    // Its laid-out size to the fraction: a line of words 276.14 wide re-wraps in a box of 276.
    width: sizeOf(now.width, box.width),
    height: sizeOf(now.height, box.height),
    margin: "0",
    zIndex: "10000",
    pointerEvents: "none",
    animation: "none",
  });
  document.body.appendChild(copy);
  [copy, ...copy.querySelectorAll("*")].forEach((each, index) => {
    const [left, top] = scrolled[index] ?? [0, 0];
    if (left !== 0) each.scrollLeft = left;
    if (top !== 0) each.scrollTop = top;
  });
  const entry: Copy = { node: copy, layer: how.layer ?? "popup", dimmed: how.part !== undefined && !fades, part };
  live.add(entry);

  const timing = { duration: motion.quickMs, easing: motion.ease, fill: "forwards" } as const;
  if (!fades) copy.animate([{ opacity: now.opacity, transform: now.transform || "none" }, { opacity: 0, transform: how.to ?? "none" }], timing);
  if (part instanceof HTMLElement && how.part !== undefined) {
    const to = how.part.to ?? partGrown;
    part.style.animation = "none";
    part.animate(fades ? [{ opacity: partShown, transform: partGrown }, { opacity: 0, transform: to }] : [{ transform: partGrown }, { transform: to }], timing);
  }
  setTimeout(() => {
    live.delete(entry);
    copy.remove();
  }, motion.quickMs);
}

/**
 * A menu, a question or an Undo line arriving: nothing with words on it is
 * left fading under it. Two menus, or two lines, drawn over each other read
 * as a fault, however briefly, so what was leaving in the same layer
 * goes at once. A page's veil is left to finish.
 *
 * When a question was among what it cleared, the page is still dimmed by it,
 * and the answer is how much of that dimming was left (1 for one closed this
 * instant, less for one already fading): the question arriving goes on from
 * there instead of dimming the page again from nothing. `null` otherwise.
 *
 * A menu does not dim the page, so one arriving over a question that is still
 * leaving (`keepDimming`) takes away its card and lets its dimming finish, as
 * a veil: otherwise the page would jump bright under the menu.
 */
export function arriveAlone(layer: "popup" | "line", keepDimming = false): number | null {
  let dimmed: number | null = null;
  for (const entry of [...live]) {
    if (entry.layer !== layer) continue;
    if (entry.dimmed && keepDimming) {
      entry.part?.remove();
      entry.layer = "veil";
      continue;
    }
    if (entry.dimmed) {
      const left = Number.parseFloat(window.getComputedStyle(entry.node).opacity);
      dimmed = Math.max(dimmed ?? 0, Number.isFinite(left) ? left : 1);
    }
    live.delete(entry);
    entry.node.remove();
  }
  return dimmed;
}

/** A computed length when the browser gives one in pixels, else the measured one. */
function sizeOf(computed: string, measured: number): string {
  return Number.parseFloat(computed) > 0 && computed.endsWith("px") ? computed : `${measured}px`;
}

/**
 * How far a box's top left corner is from where it is laid out, given the
 * transform it has right now: a menu part way through growing out of its
 * corner. Only growing and sliding are read, which is all a popup does.
 */
function placeOf(style: CSSStyleDeclaration): { x: number; y: number } {
  if (!style.transform || style.transform === "none" || typeof DOMMatrixReadOnly !== "function") return { x: 0, y: 0 };
  const matrix = new DOMMatrixReadOnly(style.transform);
  const [originX = 0, originY = 0] = style.transformOrigin.split(" ").map((each) => Number.parseFloat(each) || 0);
  return { x: originX * (1 - matrix.a) + matrix.e, y: originY * (1 - matrix.d) + matrix.f };
}
