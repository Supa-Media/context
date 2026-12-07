/**
 * Visual style directions, for Sayo's one-style pick (Billy t_dcs5, Dec 6:
 * "defining a visual style first ... then make sure that all our
 * components/pages and etc can borrow from a standardized template").
 *
 * Each direction is a whole set of token values (colour, type, faces, corners,
 * elevation, icon weight, drawn marks and the main button) that the app's real
 * components draw through. Nothing here is a lookalike: a direction only
 * changes the values the tokens hand out, so every screen that is on the
 * tokens follows it, and every screen that still sets its own values by hand
 * shows that it does.
 *
 * Read only in an e2e fixture build (`EXPO_PUBLIC_E2E_FIXTURE=1`, never set by
 * a real export) from the page address, `?style=a|b|c`. Every other build is
 * `now`, today's values, and nothing below changes a thing. Spacing is not
 * here: Option A (Sayo, Dec 1) stays in every direction.
 *
 * No React Native import, so the web view bundles that take `radii` and the
 * type scale stay free of it.
 */

export type DirectionName = "now" | "a" | "b" | "c";

export type DirectionSpec = {
  name: DirectionName;
  /** Neutrals: the hue they lean to, how much colour they carry, and how far the lightest move down. */
  neutral: { hue: number; chroma: number; lift: number } | null;
  /** The accent: a new hue, or `ink` for none at all (status colours only). */
  accent: { hue: number } | "ink" | null;
  faces: { display?: string; body?: string; reading?: string };
  /** Uppercase labels and eyebrows set in the mono face. */
  monoLabels: boolean;
  type: { pointer?: Record<string, number>; touch?: Record<string, number> };
  radii: Record<string, number> | null;
  /** Icon stroke as a share of its box (today 0.09). */
  stroke: number;
  /** How a selection, highlight or loop is marked: drawn in pencil, ruled, or filled. */
  marks: "pencil" | "ruled" | "filled";
  /** Cards: a hairline border (lines first), or a soft shadow and no border. */
  cards: "line" | "shadow";
  shadows: "today" | "flat" | "soft";
  /** The main button: the inverse ink fill (today), or the accent. */
  primary: "ink" | "accent";
};

const SANS = "Instrument Sans, ui-sans-serif, system-ui, -apple-system, sans-serif";
const SERIF = "Libron, ui-serif, Georgia, serif";

export const DIRECTIONS: Record<DirectionName, DirectionSpec> = {
  now: { name: "now", neutral: null, accent: null, faces: {}, monoLabels: false, type: {}, radii: null, stroke: 0.09, marks: "pencil", cards: "line", shadows: "today", primary: "ink" },
  /** A. Paper and pencil: warm paper, ink, Tex blue, a serif voice for titles, marks drawn by hand. */
  a: {
    name: "a",
    neutral: null,
    accent: null,
    faces: { display: SERIF, body: SANS, reading: SERIF },
    monoLabels: false,
    type: {},
    radii: null,
    stroke: 0.09,
    marks: "pencil",
    cards: "line",
    shadows: "today",
    primary: "accent",
  },
  /** B. Graphite: cool greys, no accent colour, mono labels, small crisp corners, hairline icons, dense type. */
  b: {
    name: "b",
    neutral: { hue: 220, chroma: 0.014, lift: 0 },
    accent: "ink",
    faces: { display: SANS, body: SANS, reading: SANS },
    monoLabels: true,
    type: {
      pointer: { label: 10, meta: 11, ui: 12, lede: 14, body: 15, h3: 17, h2: 20, title: 26, page: 30, display: 36 },
      touch: { label: 10, meta: 11, ui: 15, lede: 16, body: 16, h3: 18, h2: 20, title: 24, page: 30, display: 40 },
    },
    radii: { xs: 3, sm: 3, md: 3, lg: 3, xl: 6, card: 6, panel: 6, cta: 6, console: 8, tile: 8, pill: 4, sheet: 8, floating: 8, control: 6 },
    stroke: 0.07,
    marks: "ruled",
    cards: "line",
    shadows: "flat",
    primary: "ink",
  },
  /** C. Soft: lavender-tinted paper, violet accent, big round corners, shadows not lines, bold icons, roomy type. */
  c: {
    name: "c",
    neutral: { hue: 252, chroma: 0.06, lift: -0.024 },
    accent: { hue: 262 },
    faces: { display: SANS, body: SANS, reading: SANS },
    monoLabels: false,
    type: {
      pointer: { label: 12, meta: 13, ui: 14, lede: 16, body: 17, h3: 21, h2: 26, title: 34, page: 38, display: 44 },
      touch: { label: 12, meta: 13, ui: 17, lede: 18, body: 18, h3: 22, h2: 25, title: 30, page: 36, display: 48 },
    },
    radii: { xs: 10, sm: 10, md: 10, lg: 10, xl: 16, card: 16, panel: 16, cta: 16, console: 24, tile: 24, pill: 999, sheet: 24, floating: 24, control: 16 },
    stroke: 0.115,
    marks: "filled",
    cards: "shadow",
    shadows: "soft",
    primary: "accent",
  },
};

function readDirection(): DirectionName {
  const fixture = typeof process !== "undefined" && process.env.EXPO_PUBLIC_E2E_FIXTURE === "1";
  if (!fixture || typeof location === "undefined") return "now";
  const match = /[?&]style=([abc])(?:&|$)/.exec(location.search);
  return (match?.[1] as DirectionName | undefined) ?? "now";
}

export const direction: DirectionSpec = DIRECTIONS[readDirection()];

/* ------------------------------------------------------------------------ */
/*                           colour, by role                                */
/* ------------------------------------------------------------------------ */

type Rgba = { r: number; g: number; b: number; a: number };

function parse(value: string): Rgba | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split("").map((c) => c + c).join("") : hex[1];
    return { r: parseInt(h.slice(0, 2), 16) / 255, g: parseInt(h.slice(2, 4), 16) / 255, b: parseInt(h.slice(4, 6), 16) / 255, a: 1 };
  }
  const fn = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(value.trim());
  if (fn) return { r: Number(fn[1]) / 255, g: Number(fn[2]) / 255, b: Number(fn[3]) / 255, a: fn[4] === undefined ? 1 : Number(fn[4]) };
  return null;
}

function hueOf({ r, g, b }: Rgba): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

/** A colour of this hue, lightness and chroma (chroma clipped to what the lightness allows). */
function fromHlc(hue: number, l: number, chroma: number, a: number): string {
  const c = Math.min(chroma, 2 * Math.min(l, 1 - l));
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  const to = (v: number) => Math.round(Math.max(0, Math.min(1, v + m)) * 255);
  if (a >= 1) return `#${[to(r), to(g), to(b)].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
  return `rgba(${to(r)},${to(g)},${to(b)},${Number(a.toFixed(3))})`;
}

/**
 * One colour, re-drawn in the direction: a neutral keeps its lightness and
 * takes the direction's tint; a colour in the accent's blue band takes the
 * direction's accent; status colours (green, amber, red) and the team violet
 * keep their own hue.
 */
export function directColor(value: string, scheme: "light" | "dark", spec: DirectionSpec = direction): string {
  if (spec.neutral === null && spec.accent === null) return value;
  const rgba = parse(value);
  if (rgba === null) return value;
  const max = Math.max(rgba.r, rgba.g, rgba.b);
  const min = Math.min(rgba.r, rgba.g, rgba.b);
  const chroma = max - min;
  const l = (max + min) / 2;
  const hue = hueOf(rgba);
  if (chroma < 0.1) {
    if (spec.neutral === null) return value;
    const lifted = scheme === "light" && l > 0.93 ? l + spec.neutral.lift : l;
    return fromHlc(spec.neutral.hue, lifted, spec.neutral.chroma, rgba.a);
  }
  if (hue >= 212 && hue <= 248 && spec.accent !== null) {
    if (spec.accent === "ink") {
      const ink = scheme === "light" ? 0.11 : 0.91;
      return fromHlc(spec.neutral?.hue ?? 0, ink, spec.neutral?.chroma ?? 0, rgba.a);
    }
    return fromHlc(spec.accent.hue, l, chroma * 1.05, rgba.a);
  }
  return value;
}

export function directPalette<T extends Record<string, string>>(palette: T, scheme: "light" | "dark", spec: DirectionSpec = direction): T {
  if (spec.neutral === null && spec.accent === null) return palette;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(palette)) out[key] = directColor(value, scheme, spec);
  return out as T;
}

/** The four elevations, in the direction's light. */
export function directShadows<T extends Record<string, string>>(shadows: T, scheme: "light" | "dark", spec: DirectionSpec = direction): T {
  if (spec.shadows === "today") return shadows;
  const ink = scheme === "light" ? (spec.shadows === "soft" ? "64,44,150" : "16,18,24") : "0,0,0";
  const k = scheme === "light" ? 1 : 2.4;
  const al = (v: number) => Math.min(0.9, v * k).toFixed(2);
  if (spec.shadows === "flat") {
    return {
      ...shadows,
      floating: `0 1px 2px rgba(${ink},${al(0.12)})`,
      drawer: `1px 0 0 rgba(${ink},${al(0.1)})`,
      rising: `0 -1px 0 rgba(${ink},${al(0.1)})`,
      window: `0 0 0 1px rgba(${ink},${al(0.1)})`,
    };
  }
  return {
    ...shadows,
    floating: `0 10px 30px -8px rgba(${ink},${al(0.22)}), 0 2px 6px rgba(${ink},${al(0.08)})`,
    drawer: `16px 0 48px -16px rgba(${ink},${al(0.22)})`,
    rising: `0 -12px 40px -12px rgba(${ink},${al(0.22)})`,
    window: `0 4px 12px rgba(${ink},${al(0.08)}), 0 20px 48px rgba(${ink},${al(0.16)})`,
  };
}

/** A card's resting shadow, for `cards: "shadow"`. */
export function cardShadow(scheme: "light" | "dark"): string {
  return scheme === "light"
    ? "0 1px 2px rgba(64,44,150,0.06), 0 6px 20px -6px rgba(64,44,150,0.14)"
    : "0 1px 2px rgba(0,0,0,0.4), 0 8px 24px -8px rgba(0,0,0,0.6)";
}
