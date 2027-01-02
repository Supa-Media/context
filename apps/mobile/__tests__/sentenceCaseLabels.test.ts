/**
 * NO ALL-CAPS LABELS (the UI/UX guide, call 5; Sayo, 2026-12-09: "NOTES",
 * "STATUS · 0 OF 7 STEPS", "TONES" all go).
 *
 * A section label is sentence case everywhere: the shared `Text` variants
 * `eyebrow`, `listGroup` and `railHead` draw it (12, semibold, muted), and no
 * screen, stylesheet or CSS string may turn words into capitals behind it.
 * Tex's own pages (features/tex/) are held too, since #682 and its follow-up
 * drew them to the mock.
 *
 * Sabotage record (applied, suite run, named test observed failing, reverted):
 *  1. `textTransform: "uppercase"` put back on `eyebrow` → "the shared label variants are sentence case".
 *  2. `text-transform: uppercase` put back on `.cm-cmt-tag` → "no app code turns words into capitals".
 */

import { describe, expect, test } from "@jest/globals";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { appScreens } from "./appScreens";

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : sources(path);
    return /\.tsx?$/.test(name) && !name.includes(".generated.") ? [path] : [];
  });
}

const root = join(__dirname, "..");
const UPPER = /textTransform:\s*["']uppercase["']|text-transform:\s*uppercase/;

describe("section labels are sentence case", () => {
  test("no app code turns words into capitals", () => {
    const offenders = [...sources(join(root, "features")), ...sources(join(root, "app")), ...appScreens.flatMap(sources)]
      .map((path) => relative(root, path))
      // Agent Mail is being rebuilt to the mock in its own pull request, which drops this exemption.
      .filter((path) => !path.startsWith("../../packages/mail/screens/page/"))
      .filter((path) => UPPER.test(readFileSync(join(root, path), "utf8")));
    expect(offenders).toEqual([]);
  });

  test("the shared label variants are sentence case", () => {
    const text = readFileSync(join(root, "features/design/components/Text.tsx"), "utf8");
    for (const name of ["eyebrow", "listGroup", "railHead"]) {
      const body = new RegExp(`\\n  ${name}: \\{([^}]*)\\}`).exec(text)?.[1] ?? "";
      expect(body).not.toBe("");
      expect(body).not.toContain("uppercase");
      expect(body).not.toContain("letterSpacing");
    }
  });
});
