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

/** Styles, kept without the addresses of the pictures in them. `_csstext` is a stylesheet as the recorder inlines it. */
const STYLES: ReadonlySet<string> = new Set(["style", "_csstext"]);
const STYLE_ADDRESS = /url\((?!\s*["']?(?:data:|#))[^)]*\)/gi;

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
  if (DRAWN.has(key)) return value;
  if (STYLES.has(key)) return value.replace(STYLE_ADDRESS, "url()");
  const shape = STATES.has(key) ? STATE : Object.hasOwn(CHOICES, key) ? CHOICES[key] : undefined;
  return shape?.test(value) ? value : MASKED;
}
