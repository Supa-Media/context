/**
 * The one solid button draws its own tokens: cream with ink on dark, Tex blue
 * with paper on light, never the pale accent (#8A9BF2) as a fill; and a
 * disabled primary is neutral in both themes, never a faded blue (the main
 * grade, 2026-12-15; UI guide, 3-components).
 */

import { describe, expect, test } from "@jest/globals";
import { darkColors, lightColors } from "../features/design/tokens/colors";
import { commentStyles } from "../features/console/files/comments/styles";

describe("primary button tokens", () => {
  test("the primary fill is never the accent", () => {
    expect(darkColors.primaryFill).toBe("#EDE8E0");
    expect(darkColors.primaryLabel).toBe("#1A1714");
    expect(lightColors.primaryFill).toBe("#2A45CF");
    expect(lightColors.primaryLabel).toBe("#FFFDF9");
    expect(darkColors.primaryFill).not.toBe(darkColors.accent);
  });

  test("a disabled primary is neutral, not a faded fill", () => {
    for (const c of [darkColors, lightColors]) {
      expect(c.primaryDisabledFill).not.toBe(c.primaryFill);
      expect(c.primaryDisabledFill).not.toBe(c.accent);
    }
  });

  test("the comment sheet's Reply takes the primary fill on dark", () => {
    const css = commentStyles(darkColors, undefined);
    const rule = css.split("\n").find((line) => line.includes(".cm-cmt-primary {")) ?? "";
    expect(rule).toContain(darkColors.primaryFill);
    expect(rule).not.toContain("#8A9BF2");
  });
});
