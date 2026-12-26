/**
 * Which attributes a session recording keeps. The recorder hands over every attribute of the page, and the ones it
 * makes itself, and any of them can hold a path, a title or a value somebody typed. So an attribute is masked unless
 * the replay needs it to draw the page: a new one stays out until it is named here.
 */

export const MASKED = "[masked]";

/** Kept as they are: the page's shape, its drawings, and what the recorder measures for itself. */
const DRAWN: ReadonlySet<string> = new Set([
  "class", "type", "width", "height", "colspan", "rowspan", "span", "cols", "rows", "size", "start", "reversed",
  "align", "valign", "border", "cellpadding", "cellspacing", "dir", "media",
  "open", "hidden", "checked", "disabled", "selected", "multiple", "readonly", "inert", "contenteditable",
  // Drawings (SVG).
  "viewbox", "preserveaspectratio", "xmlns", "d", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "dx", "dy",
  "points", "transform", "opacity", "fill", "fill-opacity", "fill-rule", "clip-rule", "stroke", "stroke-width",
  "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "stroke-dashoffset", "stroke-miterlimit", "stroke-opacity",
  "vector-effect", "offset", "stop-color", "stop-opacity", "gradientunits", "gradienttransform", "text-anchor",
  "dominant-baseline", "font-size", "font-weight", "font-family",
  // The recorder's own sizes and positions. Its `rr_src` and `rr_dataurl` hold addresses and pictures.
  "rr_width", "rr_height", "rr_left", "rr_top", "rr_position", "rr_transform", "rr_display", "rr_scrollleft",
  "rr_scrolltop", "rr_mediastate", "rr_open_mode",
]);

/**
 * Styles, kept without the pictures they name. Only `url(#…)`, a drawing on the same page, stays, here and in the
 * drawing attributes above. A quoted address is read to its closing quote, because it can hold a bracket. `_csstext` is
 * a stylesheet as the recorder inlines it.
 *
 * The recorder calls this for attributes only. The text of a `<style>` element, `insertRule`, `setProperty` on a rule
 * and adopted sheets go out as written, so a page drawn with a stylesheet somebody wrote is never recorded: it calls
 * `stopRecordingForVisit` before it adds the sheet, as `DesignedSite.web.tsx` does.
 */
const STYLES: ReadonlySet<string> = new Set(["style", "_csstext"]);
// Written as runs, not one character at a time: a picture of millions of characters overflows the other form's stack.
const QUOTED = String.raw`"[^"\\]*(?:\\.[^"\\]*)*(?:"|$)|'[^'\\]*(?:\\.[^'\\]*)*(?:'|$)`;
const ADDRESS = new RegExp(String.raw`url\((?!\s*(["']?)#[\w-]+\1\s*\))\s*(?:${QUOTED})?[^)]*(?:\)|$)`, "gis");
const PICTURE_SET = new RegExp(
  String.raw`(?:-webkit-)?image-set\((?:${QUOTED}|\((?:${QUOTED}|[^()"'])*\)|[^()"'])*(?:\)|$)`, "gis");
/** Anything address-like left in an element's own style, after which the whole style is masked. */
const LEFTOVER = /image-set\(|\/\/|data:|\\/i;
/** A function's name spelled with an escape, which a drawing attribute has no use for. */
const ESCAPED_CALL = /\\[^\\()]*\(/;

/** Named in our stylesheets, and kept only while they hold what those look for: a state, or a row or column number. */
const STATES: ReadonlySet<string> = new Set([
  "aria-busy", "aria-checked", "aria-current", "aria-disabled", "aria-expanded", "aria-hidden", "aria-invalid", "aria-modal",
  "aria-pressed", "aria-readonly", "aria-selected",
]);
const STATE = /^(?:true|false|mixed|page|step|date|time|location)$/;
const CHOICES: Readonly<Record<string, RegExp>> = {
  // The app is drawn inside this one, and its height comes from the rule that names it.
  id: /^root$/,
  role: /^[a-z]{1,20}$/,
  "data-theme": /^(?:light|dark)$/,
  "data-appearance": /^(?:light|dark)$/,
  "data-device": /^(?:mobile|tablet|desktop)$/,
  "data-role": /^(?:owner|editor|member)$/,
  "data-lp-row": /^-?\d{1,6}$/,
  "data-lp-column": /^-?\d{1,6}$/,
};

export function maskReplayAttribute(name: string, value: string): string {
  const key = name.toLowerCase();
  if (DRAWN.has(key)) return ESCAPED_CALL.test(value) ? MASKED : value.replace(ADDRESS, "url()");
  if (STYLES.has(key)) {
    const drawn = value.replace(ADDRESS, "url()").replace(PICTURE_SET, "url()");
    return key === "style" && LEFTOVER.test(drawn) ? MASKED : drawn;
  }
  const shape = STATES.has(key) ? STATE : Object.hasOwn(CHOICES, key) ? CHOICES[key] : undefined;
  return shape?.test(value) ? value : MASKED;
}
