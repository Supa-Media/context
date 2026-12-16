/**
 * The pixel office's palette, as the approved mockup draws it (Dev2's Supa HQ mockup, Dec 16, 2026: "make sure it
 * looks like the mock"). The web office paints the mockup's canvas art with these, value for value: the wall boards,
 * the zone floors, the wood, the sprites. Everything the reader operates on it (tags, meters, focus) uses the
 * mockup's Paper ink below, the same values the palette's light scheme names.
 */
export const officeArt = {
  page: "#F7F4ED",
  wallLeft: "#e4ddcd",
  wallBack: "#d3cab7",
  wallTop: "#8a7f6a",
  window: "#8fc6e6",
  board: "#2B2825",
  boardTitle: "#fff8ec",
  boardSub: "#8A9BF2",
  priorities: "#3E5A48",
  prioritiesInk: "#d8f0dc",
  coffeeInk: "#f2e6cf",
  plinthFront: "#b8ad98",
  plinthSide: "#a39885",
  floor: { exec: "#9a90a8", meet: "#8796a6", brk: "#b39470", hall: "#d6cfc1", eng: "#8ea69a", pg: "#b8978a", ops: "#a3a88a" },
  floorWords: "rgba(255,253,249,.7)",
  glass: "rgba(170,215,235,.28)",
  glassTop: "#c9d6dd",
  divider: "#d8d0c0",
  chair: "#3a4058",
  desk: "#c9a46a",
  deskLeft: "#a5834f",
  deskRight: "#8d6e40",
  screen: "#2a2d3a",
  screenSide: "#161825",
  glowOn: "#7fdcff",
  glowOff: "#55606e",
  glowDark: "#2a2e3b",
  paperA: "#ffe08a",
  paperB: "#ffcf4a",
  workBar: "#5FA36F",
  table: "#7a5236",
  seat: "#2b3a52",
  counter: "#d9d3c4",
  machine: "#3a3a3a",
  machineLeft: "#555555",
  machineRight: "#2a2a2a",
  steam: "rgba(255,255,255,.6)",
  sofa: "#4a8a7a",
  sofaBack: "#3f7a6b",
  coffeeTable: "#b88a56",
  pot: "#9a5b3a",
  leaves: ["#3f9a4f", "#4fb35f", "#62c872"],
  rack: "#2b2f3a",
  rackOn: "#5fe08f",
  rackOff: "#1b3a26",
  sorter: "#6d7a8c",
  shadow: "rgba(0,0,0,.25)",
  legs: "#2a2f45",
  eyes: "#1a1410",
  botLimbs: "#3a3f52",
  botFace: "#1a1d29",
  botEyeOn: "#7ff5e0",
  botEyeOff: "#556666",
  antennaOn: "#ff5a5f",
  paused: "#7d8190",
  tex: "#2A45CF",
  texDark: "#1F2E8A",
  texScreen: "#fff8ec",
  texDot: "#AEB8EE",
  envelope: "#fff8ec",
  envelopeLine: "#b9ab8f",
  envelopeSeal: "#e05050",
  check: "#3E7A4E",
  /** Tags and meters: the mockup's Paper ink. */
  tag: "rgba(255,253,249,.94)",
  tagEdge: "rgba(26,23,20,0.12)",
  tagHot: "rgba(178,58,43,0.45)",
  ink: "#1A1714",
  inkSoft: "#4A443C",
  inkMuted: "#635C52",
  swipe: "#F7B3A8",
  amber: "#C27C0E",
  green: "#3E7A4E",
  unknown: "#B8B0A3",
  hot: "#962E21",
  bubble: "#FFFDF9",
  bubbleShade: "rgba(26,23,20,.12)",
  /** Bot shells and people's clothes, skin and hair; each holder keeps one look, picked from its handle. */
  shells: ["#d9dde6", "#5a7cff", "#d94a4a", "#b07a44", "#f08a3c", "#f2c14e", "#3a3d48", "#e8743b", "#9b6bd6", "#4fb3e8", "#e86fa6", "#7fcf6a", "#d6b46b", "#d8c25a", "#3fae7a", "#ff7eb6", "#8fa3b8"],
  shirts: ["#3b6fd8", "#3a9a6a", "#c0438a", "#d9822b", "#6b4fd6"],
  skins: ["#8d5a3b", "#c68a5c", "#7a4a2e", "#e0b089", "#5c3a24"],
  hair: ["#1b1410", "#3a2618", "#20150f", "#5a3a22"],
} as const;

/** An art colour lightened (f > 0) or darkened (f < 0), as the mockup's `shade`: its box sides and floor checks. */
export function shadeArt(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  let r = n >> 16;
  let g = (n >> 8) & 255;
  let b = n & 255;
  const t = f < 0 ? 0 : 255;
  const a = Math.abs(f);
  r = Math.round(r + (t - r) * a);
  g = Math.round(g + (t - g) * a);
  b = Math.round(b + (t - b) * a);
  return `rgb(${r},${g},${b})`;
}

/** The night over the office, at `alpha` (0 by day, 0.3 at night). */
export function nightWash(alpha: number): string {
  return `rgba(26,23,40,${alpha.toFixed(3)})`;
}
