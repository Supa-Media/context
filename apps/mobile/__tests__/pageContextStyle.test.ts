/**
 * Pages in Context's own look (`packages/shared/src/texShared/pages/cssContext.cjs`,
 * behind `pages.context-style`): every value is the app's, so a page reads as
 * the product and not as a look of its own (Dev2, 2026-12-06: pages "look
 * extremely AI generated ... we have context components").
 *
 * Sabotage record (applied, suite run, named test observed failing, reverted):
 *  1. `CONTEXT_LIGHT.text2` set to "#4A4A4A" → "its colours are the app's own".
 *  2. A `border-radius:14px` added to `.pg-ctx .pg-option` → "its radii are the app's".
 *  3. The eyebrow drawn in `var(--pg-mono)` → "an eyebrow is the app's eyebrow".
 *  4. `contextTokens` reading an accent → "a page's accent and theme are not read".
 */
import { describe, expect, test } from "@jest/globals";
import { darkColors, lightColors } from "../features/design/tokens/colors";
import { radii } from "../features/design/tokens/radii";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const look = require("@context/shared/src/texShared/pages/cssContext.cjs") as {
  CONTEXT_CSS: string;
  CONTEXT_LIGHT: Record<string, string>;
  CONTEXT_DARK: Record<string, string>;
  contextTokens: (dark: boolean) => { dark: boolean; vars: string };
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const flags = require("@context/shared/src/flags.cjs") as { isFlagId: (id: string) => boolean };

/** The page's name for each colour → the app token it is. */
const SAME_AS: Record<string, string> = {
  ground: "surface", surface2: "surface2", surface3: "surface3", text: "text", text2: "text2", muted: "muted",
  chromeMuted: "chromeMuted", line: "line", lineStrong: "lineStrong", well: "well", accent: "accent", accentText: "accentText",
  hintWash: "hintWash", hintBorder: "hintBorder", ok: "ok", okText: "okText", okWash: "okWash", okBorder: "okBorder",
  warn: "warn", warnText: "warnText", warnWash: "warnWash", warnBorder: "warnBorder", crit: "crit", markWash: "markWash",
  inverse: "white", inverseInk: "ink",
};

describe("pages in Context's look", () => {
  test("its colours are the app's own, light and dark", () => {
    for (const [palette, app] of [[look.CONTEXT_LIGHT, lightColors], [look.CONTEXT_DARK, darkColors]] as const) {
      expect(Object.keys(palette).sort()).toEqual(Object.keys(SAME_AS).sort());
      for (const [name, token] of Object.entries(SAME_AS)) {
        expect([name, palette[name]]).toEqual([name, (app as Record<string, string>)[token]]);
      }
    }
  });

  test("its radii are the app's", () => {
    const allowed = new Set([radii.sm, radii.card, radii.pill, 0, 3, 4, 50]);
    const found = [...look.CONTEXT_CSS.matchAll(/(?:border-radius|--r-[a-z]+):\s*([0-9.]+)(px|%)/g)].map((m) => Number(m[1]));
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((value) => !allowed.has(value))).toEqual([]);
  });

  test("it names no colour of its own in the sheet", () => {
    expect(look.CONTEXT_CSS.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g) ?? []).toEqual([]);
  });

  test("an eyebrow is the app's section label: sans, 12, 600, muted, sentence case (the UI guide, call 5)", () => {
    const rule = /\.pg-ctx \.pg-k\{([^}]*)\}/.exec(look.CONTEXT_CSS)?.[1] ?? "";
    expect(rule).toContain("font:600 12px/1.5 var(--pg-sans)");
    expect(rule).toContain("text-transform:none");
    expect(rule).toContain("color:var(--pg-muted)");
    expect(rule).not.toContain("mono");
  });

  test("a missing picture is left out, never a lettered tile", () => {
    expect(look.CONTEXT_CSS).toContain(".pg-ctx .pg-ph::before{content:none}");
    expect(look.CONTEXT_CSS).toContain(".pg-ctx .pg-ph.empty{display:none}");
  });

  test("a page's accent and theme are not read: the reader's scheme wins", () => {
    expect(look.contextTokens(false).dark).toBe(false);
    expect(look.contextTokens(true).dark).toBe(true);
    expect(look.contextTokens(false).vars).toContain(`--pg-accent:${lightColors.accent}`);
    expect(look.contextTokens(true).vars).toContain(`--pg-accent:${darkColors.accent}`);
    expect(look.contextTokens.length).toBe(1);
  });

  test("it is behind its own flag", () => {
    expect(flags.isFlagId("pages.context-style")).toBe(true);
  });
});
