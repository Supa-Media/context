/**
 * Finds the demo's floating pieces (a caret's name flag, a comment card) that
 * sit over words, the bar for UI defects B2 and B3 in Design/UI/defects.csv:
 * "No cursor, flag or comment card overlaps text at 390, 1440 or 1920 widths"
 * (Urkel, 2026-12-05). Used by production-screenshots.mjs, which samples the
 * page over a few seconds because the demo moves.
 *
 * Every frame of the page is read, the homepage's editor iframe included, and
 * every box is turned into the top page's coordinates, so a card in the page
 * over words in the iframe counts too. Words clipped away by a scrolling box
 * or outside their frame do not count: nobody can see them.
 */

/** What floats over the page: a caret's name flag, the editor's comment card, the phone demo's comment card. */
export const COVER_SELECTORS = {
  flag: ".cm-presence-label",
  "comment card": ".cm-cmt-float",
  "phone comment card": '[data-testid="cast-comment-card"]',
};

/**
 * Under this many pixels across or down, a box only touches a line: a flag that sits flush after a heading's last
 * letter meets the line's box by a pixel or two without covering a letter (production pricing, 2026-12-05).
 */
export const MIN_OVERLAP_SIDE = 3;

/** The overlap of two boxes, or null. Boxes are { x, y, width, height }. */
export function intersect(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right <= x || bottom <= y) return null;
  return { x, y, width: right - x, height: bottom - y };
}

/**
 * Pairs every cover with the words under it. covers: [{ kind, rect }]; texts: [{ text, rect }].
 * Returns [{ kind, text, width, height, area }], one per cover and line it hides, largest first.
 */
export function findOverlaps(covers, texts, minSide = MIN_OVERLAP_SIDE) {
  const found = [];
  for (const cover of covers) {
    for (const text of texts) {
      const hit = intersect(cover.rect, text.rect);
      if (hit === null) continue;
      if (hit.width < minSide || hit.height < minSide) continue;
      found.push({ kind: cover.kind, text: text.text, width: Math.round(hit.width), height: Math.round(hit.height), area: Math.round(hit.width * hit.height) });
    }
  }
  return found.sort((a, b) => b.area - a.area);
}

/** Moves a box from a frame's coordinates into the top page's: scaled by the frame's zoom, then offset. */
export function toTop(rect, frame) {
  if (frame === null) return rect;
  return { x: frame.x + rect.x * frame.scale, y: frame.y + rect.y * frame.scale, width: rect.width * frame.scale, height: rect.height * frame.scale };
}

/**
 * Runs inside one frame of the page (Playwright's frame.evaluate). Returns the visible covers and the visible
 * lines of words, in that frame's own coordinates. Self-contained: it can use nothing from this module.
 */
export function scanFrame(selectors) {
  const viewport = { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
  const clip = (a, b) => {
    const x = Math.max(a.x, b.x);
    const y = Math.max(a.y, b.y);
    const right = Math.min(a.x + a.width, b.x + b.width);
    const bottom = Math.min(a.y + a.height, b.y + b.height);
    return right <= x || bottom <= y ? null : { x, y, width: right - x, height: bottom - y };
  };
  const shown = (element) =>
    typeof element.checkVisibility === "function"
      ? element.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })
      : element.getClientRects().length > 0;
  // The area of the frame an element can be seen in: the viewport, cut by every ancestor that clips.
  const visibleArea = (element) => {
    let area = viewport;
    for (let node = element.parentElement; node !== null && area !== null; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.overflowX !== "visible" || style.overflowY !== "visible") {
        const box = node.getBoundingClientRect();
        area = clip(area, { x: box.x, y: box.y, width: box.width, height: box.height });
      }
    }
    return area;
  };
  const coverQuery = Object.values(selectors).join(",");
  const covers = [];
  for (const [kind, selector] of Object.entries(selectors)) {
    for (const element of document.querySelectorAll(selector)) {
      if (!shown(element)) continue;
      const area = visibleArea(element);
      const box = element.getBoundingClientRect();
      const rect = area === null ? null : clip(area, { x: box.x, y: box.y, width: box.width, height: box.height });
      if (rect !== null) covers.push({ kind, rect });
    }
  }
  const texts = [];
  if (covers.length > 0 || window !== window.top) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const words = node.textContent?.trim() ?? "";
      const parent = node.parentElement;
      if (words === "" || parent === null || parent.closest(coverQuery) !== null) continue;
      if (parent.closest("script,style,noscript,template") !== null || !shown(parent)) continue;
      const area = visibleArea(parent);
      if (area === null) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const line of range.getClientRects()) {
        const rect = clip(area, { x: line.x, y: line.y, width: line.width, height: line.height });
        if (rect !== null) texts.push({ text: words.slice(0, 40), rect });
      }
    }
  }
  return { covers, texts, width: window.innerWidth };
}

/**
 * Reads every frame of a Playwright page and returns the overlaps in it now, in the top page's coordinates.
 * A frame that cannot be read (another origin, gone mid-read) is skipped.
 */
export async function overlapsNow(page) {
  const covers = [];
  const texts = [];
  for (const frame of page.frames()) {
    let placed = null;
    if (frame !== page.mainFrame()) {
      const element = await frame.frameElement().catch(() => null);
      const box = element === null ? null : await element.boundingBox().catch(() => null);
      if (box === null) continue;
      placed = { x: box.x, y: box.y, scale: 1, box };
    }
    const seen = await frame.evaluate(scanFrame, COVER_SELECTORS).catch(() => null);
    if (seen === null) continue;
    if (placed !== null) placed.scale = seen.width > 0 ? placed.box.width / seen.width : 1;
    for (const cover of seen.covers) covers.push({ kind: cover.kind, rect: toTop(cover.rect, placed) });
    for (const text of seen.texts) {
      const rect = toTop(text.rect, placed);
      const inFrame = placed === null ? rect : intersect(rect, placed.box);
      if (inFrame !== null) texts.push({ text: text.text, rect: inFrame });
    }
  }
  return findOverlaps(covers, texts);
}
