import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "@jest/globals";

/**
 * Three things the browser's halves of the phone shell got wrong once, each of which a design review found by
 * pressing the built app (2026-12-24). They are rules about what the browser does with the source, so the source
 * is what is read here.
 */
const read = (name: string) => readFileSync(join(__dirname, "../../features/console/phoneShell", name), "utf8");
const menu = readFileSync(join(__dirname, "../../features/design/components/Menu.web.tsx"), "utf8");

describe("the phone shell in a browser", () => {
  test("the dimmed page beside a drawer takes the tap that closes it", () => {
    // react-native-web writes a stylesheet's `pointerEvents` as `!important`, which the line `place` writes on the
    // element can never beat: with the rule there, a tap on the dimmed page did nothing and only a swipe closed a drawer.
    const scrim = /^\s*scrim: \{.*$/m.exec(read("DragTrack.web.tsx"))?.[0] ?? "";
    expect(scrim).toContain("colors.scrim");
    expect(scrim).not.toContain("pointerEvents");
    expect(read("DragTrack.web.tsx")).toContain('shade.style.pointerEvents = at === 0 ? "none" : "auto"');
  });

  test("a pushed page is laid out off the screen by a call the minifier keeps", () => {
    // `void node.offsetWidth` is a read nobody uses, and the build drops it: the page then had nowhere to come from
    // and was simply there, while going back still slid.
    const page = read("PushedPage.web.tsx");
    expect(page).not.toMatch(/void [^;]*offset(Width|Height)/);
    expect(page).toMatch(/place\(width, false\);\s*(\/\/[^\n]*\n\s*)*element\(page\)\?\.getBoundingClientRect\(\);\s*\}\s*place\(0, true\)/);
  });

  test("the shield under a phone menu is below the menu's own layers", () => {
    const shield = Number(/zIndex: (\d+)/.exec(read("TapShield.web.tsx"))?.[1]);
    const layers = [...menu.matchAll(/zIndex: (\d+)/g)].map((found) => Number(found[1])).filter((layer) => layer >= 9000);
    expect(layers.length).toBeGreaterThan(0);
    expect(shield).toBeGreaterThan(1000);
    expect(shield).toBeLessThan(Math.min(...layers));
  });
});
