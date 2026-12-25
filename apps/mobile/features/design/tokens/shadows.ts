/**
 * Elevation, as `boxShadow` strings.
 *
 * React Native 0.76+ accepts the CSS shorthand on `View`, and react-native-web
 * has always passed it through, so one string serves both surfaces — which is
 * the only reason these are here rather than as a pair of platform files.
 *
 * There are three because there are three things that float, and they are lit
 * from different places: a toolbar lying on the note casts down, a drawer
 * sliding from the left edge casts sideways, and a sheet rising from the
 * bottom casts up. One shadow reused for all three is what makes a dark
 * interface look flat — every edge glows the same amount and nothing reads as
 * nearer than anything else.
 */
export const darkShadows = {
  /** The bottom toolbar, and the circular buttons in the top corners. */
  floating: "0 6px 20px -6px rgba(0,0,0,0.85), 0 1px 3px rgba(0,0,0,0.5)",
  /** The phone's glass bar and its New key: a soft fall and a close one, under a hairline. */
  glassBar: "0 8px 24px -12px rgba(0,0,0,0.8), 0 1px 3px -1px rgba(0,0,0,0.4)",
  /** The phone's glass keys at the top: a hairline does the work, and this only lifts it. */
  glassKey: "0 1px 2px rgba(16,16,28,0.04)",
  /** A drawer or nav sheet coming in from the leading edge. */
  drawer: "24px 0 60px -20px rgba(0,0,0,0.9)",
  /** A sheet rising from the bottom edge. */
  rising: "0 -10px 40px -12px rgba(0,0,0,0.9)",
  /** A phone's page being pulled off to the right, over the page under it. */
  page: "-12px 0 32px -12px rgba(0,0,0,0.7)",
  /** An app's window set on a desk, as a cast's chat scene draws two apps. */
  window: "0 1px 2px rgba(0,0,0,0.5), 0 12px 32px rgba(0,0,0,0.6)",
  /** A menu or a dialog: a hairline of light and four soft layers, with no border of its own (Dev, 2026-12-24). */
  popup:
    "inset 0 1px 0 rgba(255,250,240,0.09), 0 0 0 0.5px rgba(255,250,240,0.08), 0 6px 12px -3px rgba(0,0,0,0.35), 0 18px 32px -8px rgba(0,0,0,0.45), 0 40px 64px -16px rgba(0,0,0,0.6)",
  /** The small bar over selected words or a cell: the menu's light and depth, close to the page. */
  bubble:
    "inset 0 1px 0 rgba(255,250,240,0.09), 0 0 0 0.5px rgba(255,250,240,0.14), 0 6px 12px -3px rgba(0,0,0,0.35), 0 18px 32px -8px rgba(0,0,0,0.25)",
} as const;

export type Shadows = Readonly<Record<keyof typeof darkShadows, string>>;

/**
 * The same three elevations, lit for a light world.
 *
 * The geometry is identical — same offsets, same blurs, same spread — because
 * the argument for three shadows rather than one is about *where each thing is
 * lit from*, and that does not change with the palette. Only the ink does:
 * a 0.85-alpha black under a white toolbar is a bruise, not a shadow. The
 * colour is a desaturated blue-black rather than pure black so the shade sits
 * in the same hue family as the greys it falls on.
 */
export const lightShadows: Shadows = {
  floating: "0 6px 20px -6px rgba(16,16,28,0.18), 0 1px 3px rgba(16,16,28,0.10)",
  glassBar: "0 8px 24px -12px rgba(16,16,28,0.22), 0 1px 3px -1px rgba(16,16,28,0.06)",
  glassKey: "0 1px 2px rgba(16,16,28,0.04)",
  drawer: "24px 0 60px -20px rgba(16,16,28,0.22)",
  rising: "0 -10px 40px -12px rgba(16,16,28,0.20)",
  page: "-12px 0 32px -12px rgba(26,23,20,0.22)",
  window: "0 1px 2px rgba(26,23,20,0.10), 0 12px 32px rgba(26,23,20,0.14)",
  popup:
    "0 0 0 0.5px rgba(26,23,20,0.07), 0 1px 2px rgba(26,23,20,0.05), 0 6px 12px -3px rgba(26,23,20,0.08), 0 18px 32px -8px rgba(26,23,20,0.13), 0 40px 64px -16px rgba(26,23,20,0.16)",
  // A clear edge and a deeper fall than the menu's: paper on paper was hard to tell from the page (Dev, 2026-12-24).
  bubble:
    "0 0 0 1px rgba(26,23,20,0.13), 0 1px 2px rgba(26,23,20,0.12), 0 4px 10px -2px rgba(26,23,20,0.16), 0 14px 28px -8px rgba(26,23,20,0.28)",
};

/**
 * A selection ring: a hairline drawn just outside a control's edge, the way a
 * pressed segment or a picked card is outlined. It is a border that takes no
 * room, not an elevation, so it has a colour and a width and nothing else; the
 * colour is passed because a ring is drawn in whatever the selection means
 * (a hairline for a lit segment, the accent for a chosen card).
 */
export function ring(color: string, width = 1): string {
  return `0 0 0 ${width}px ${color}`;
}
