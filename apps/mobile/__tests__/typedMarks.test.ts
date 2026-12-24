/**
 * An arrow, tick, cross or sort mark on a screen is an icon of the set, never a
 * typed character (Dev, 2026-12-24; docs/decisions/app-and-console/approved-kit.md).
 * Left out: the staff console, the landing page and drawings of other apps.
 */
import { describe, expect, it } from "@jest/globals";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const MARK = "[✓✔✕✗×▲▼▴▾▸⌄↗→›]";
/** Alone between two tags, chosen in braces, or at the end of a label. */
const TYPED = new RegExp(`>\\s*${MARK}\\s*</|\\?\\s*"${MARK}"|(?:label|action)="[^"]*\\s${MARK}"`);
const LEFT_OUT = /^(admin|landing|e2e|home\/cast|agentSetup\/ui\/Illustrations)/;

const root = join(__dirname, "..", "features");

describe("marks are drawn, never typed", () => {
  it("no screen types an arrow, a tick or a cross", () => {
    const typed = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".tsx") && !LEFT_OUT.test(file))
      .filter((file) => TYPED.test(readFileSync(join(root, file), "utf8")));
    expect(typed).toEqual([]);
  });

  it("the pattern catches the marks it replaced", () => {
    expect('<Text style={styles.caret}>▾</Text>').toMatch(TYPED);
    expect('{open ? "⌄" : "›"}').toMatch(TYPED);
    expect('label="Continue →"').toMatch(TYPED);
    expect("a → b in a sentence").not.toMatch(TYPED);
  });
});
