import { describe, expect, test } from "@jest/globals";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ICONS, PARTS, PHONE, WIDE, pictureOf, threadMap, type CardName } from "../features/landing/storyLayout";
import { inkOf } from "../features/landing/storySquares";

/**
 * Page a, the homepage (Dev, 2026-12-27). It says what Context does in real
 * text, its pictures ship with it, and both boards lay out every piece.
 */
const read = (path: string) => readFileSync(join(__dirname, path), "utf8");
const PAGE = read("../features/landing/StoryPage.web.tsx");
const FOOT = PAGE.slice(PAGE.indexOf("<footer"));
const TOP = PAGE.slice(PAGE.indexOf("<main"), PAGE.indexOf("<footer"));
const CARDS = Object.keys(WIDE.cards) as CardName[];

describe("page a, the homepage", () => {
  test("its headline is the one the Worker puts in the HTML", () => {
    const h1 = /<h1>([^<]+)<\/h1>/.exec(PAGE)?.[1];
    expect(h1).toBe("Your notes, sheets and meetings, in one place you can share.");
    expect(read("../../../infra/router/src/agentFront.ts")).toContain(`export const LANDING_H1 = "${h1}";`);
  });

  test("the sign-up opens the page and closes it, and #join lands on the first", () => {
    expect(PAGE.match(/<InlineSignUp\b/g)).toHaveLength(2);
    expect(PAGE).toContain('<div className="sp-sign" id="join">');
    expect(PAGE).toContain('<InlineSignUp name="end"');
  });

  test("the footer says how an agent connects, and the page above it does not", () => {
    for (const said of ["https://mcp.context.lc/mcp", 'href="/agents"', 'href="/claude"', 'href="/llms.txt"', "signs in with OAuth"]) {
      expect(FOOT).toContain(said);
      expect(TOP).not.toContain(said);
    }
  });

  test("links the search guides and Tex from the footer, and titles the page as the Worker does", () => {
    for (const path of ["/guides", "/guides/mcp-configuration", "/guides/zero-curation", "https://tex.lc"]) {
      expect(FOOT).toContain(`href="${path}"`);
    }
    const title = /export const HOME_TITLE = "([^"]+)";/.exec(read("../../../infra/router/src/preview/meta.ts"))?.[1];
    expect(title).toMatch(/^Context /);
    expect(PAGE).toContain(`export const STORY_TITLE = "${title}";`);
  });

  test("says the people and notes are made up, and calls nobody Maya (Dev2, 2026-10-29)", () => {
    expect(FOOT).toContain("The people and notes shown are examples.");
    for (const source of [PAGE, read("../features/landing/demoMap.ts"), read("../features/landing/editorScene.ts")]) {
      expect(source).not.toMatch(/maya/i);
    }
  });
});

describe("its stage", () => {
  test("every picture it asks for is in public/, and none is heavy", () => {
    for (const card of CARDS) {
      for (const phone of [false, true]) {
        const file = join(__dirname, "../public", pictureOf(card, phone));
        expect({ card, phone, there: existsSync(file) }).toEqual({ card, phone, there: true });
        expect(statSync(file).size).toBeLessThan(150_000);
      }
    }
  });

  test.each([{ name: "wide", board: WIDE }, { name: "phone", board: PHONE }])("the $name board places every part, label and cursor", ({ board }) => {
    expect(board.texts).toHaveLength(PARTS.length);
    expect(ICONS).toHaveLength(PARTS.length - 1);
    expect(board.clusters.map(([, , , name]) => name)).toEqual(WIDE.clusters.map(([, , , name]) => name));
    expect(board.cursors).toHaveLength(2);
    for (const [left, , width] of [...Object.values(board.cards), ...board.texts]) {
      expect(left).toBeGreaterThanOrEqual(0);
      expect(left + width).toBeLessThanOrEqual(board.width);
    }
  });

  test("the map is drawn the same way every visit, and no thread goes nowhere", () => {
    const { dots, threads } = threadMap(WIDE);
    expect(threadMap(WIDE)).toEqual({ dots, threads });
    expect(threads.length).toBeGreaterThan(dots.length / 2);
    for (const { from, to } of threads) expect([dots.includes(from), dots.includes(to), from === to]).toEqual([true, true, false]);
  });

  test("squares are read off the picture's ink, never its paper", () => {
    // Four by four paper with one blue pixel at column 2, row 1.
    const pixels = new Uint8ClampedArray(4 * 4 * 4).fill(250);
    pixels.set([42, 69, 207, 255], (1 * 4 + 2) * 4);
    const spots = inkOf(pixels, 4, 4, 3);
    expect(spots).toEqual(Array(3).fill({ x: 2.5 / 4, y: 1.5 / 4, ink: [42, 69, 207] }));
    expect(inkOf(new Uint8ClampedArray(64).fill(250), 4, 4, 3)).toEqual([]);
  });
});
