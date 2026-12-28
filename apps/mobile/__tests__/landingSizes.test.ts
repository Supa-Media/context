import { describe, expect, test } from "@jest/globals";
import { STORY_CSS } from "../features/landing/storyCss";
import { SIGN_UP_CSS } from "../features/landing/signUpCss";

/** The home page keeps to the UI guide's corners and to whole text sizes (SUPA-452). */
const SHEETS = { "the page": STORY_CSS, "its sign-up": SIGN_UP_CSS };
const all = (css: string, rule: RegExp) => [...css.matchAll(rule)].map((found) => found[1]!);
/** A corner may leave one side square, as a cursor's name does. */
const corners = (css: string) => all(css, /border-radius:([^;}]+)/g).flatMap((corner) => corner.split(" ")).filter((corner) => corner !== "0");

describe.each(Object.entries(SHEETS))("the home page's sizes: %s", (_name, css) => {
  test("no text is at a half-point size", () => {
    const sizes = all(css, /font-size:([\d.]+)px/g);
    expect(sizes.length).toBeGreaterThan(5);
    expect(sizes.filter((size) => size.includes("."))).toEqual([]);
  });
  test("corners are the guide's 6, 10 and 14, a pill or a circle", () => {
    const found = corners(css);
    expect(found.length).toBeGreaterThan(2);
    // The 2px one is the brand's dot, which is a mark and not a box.
    expect(found.filter((corner) => !["6px", "10px", "14px", "999px", "50%", "2px"].includes(corner))).toEqual([]);
  });
});

test("a hint in the sign-up's boxes is in the box's own type", () => {
  const hint = /\.tp-field input::placeholder\{([^}]*)\}/.exec(SIGN_UP_CSS)![1]!;
  expect(hint).not.toContain("font");
});
