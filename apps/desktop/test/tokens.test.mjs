/**
 * The Mac app's colors are the app's own dark palette.
 *
 * `tokens.css` is a copy, and it once stayed on a retired blue-black palette for months because nothing compared the
 * two. This reads both files and names every value that differs.
 */
import { readFileSync } from "node:fs";

/** Each CSS variable, and the token in `colors.ts` it copies. */
const COPIES = {
  "ground": "noteSheet",
  "surface": "surface",
  "surface2": "surface2",
  "surface3": "surface3",
  "line": "line",
  "line-strong": "lineStrong",
  "text": "text",
  "text2": "text2",
  "muted": "muted",
  "hero-dim": "heroDim",
  "accent": "accent",
  "accent-dim": "accentDim",
  "accent-text": "accentText",
  "ok": "ok",
  "ok-text": "okText",
  "ok-wash": "okWash",
  "ok-border": "okBorder",
  "crit": "crit",
  "crit-text": "critText",
  "crit-wash": "critWash",
  "crit-border": "critBorder",
  "ink": "ink",
  "white": "white",
  "switch-on": "switchOn",
};

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const flat = (value) => value?.replace(/\s+/g, "").toLowerCase();

export function runTokensChecks(check) {
  const css = read("../src/renderer/tokens.css");
  const palette = read("../../mobile/features/design/tokens/colors.ts").split("export const darkColors")[1].split("} as const")[0];
  const drifted = Object.entries(COPIES).filter(([name, token]) => {
    const ours = new RegExp(`--${name}:\\s*([^;]+);`).exec(css)?.[1];
    const theirs = new RegExp(`\\b${token}:\\s*"([^"]+)"`).exec(palette)?.[1];
    return ours === undefined || flat(ours) !== flat(theirs);
  });
  check(`the Mac app's colors match the app's dark palette ${JSON.stringify(drifted)}`, drifted.length === 0);
}
