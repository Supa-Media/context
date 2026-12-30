import { describe, expect, test } from "@jest/globals";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { TEX_BOARD, iconInk, texInk } from "../features/landing/shelfInk";
import { NOTE_CUTS, footRow, noteHeight } from "../features/landing/shelfScene";
import { SHELF_CSS } from "../features/landing/shelfCss";
import { homeColors } from "../features/design/tokens/landingColors";

/** Page a, the homepage (Dev2, 2026-12-30): real text, pictures that ship with it, and the app's own drawings. */
const read = (path: string) => readFileSync(join(__dirname, path), "utf8");
const PAGE = read("../features/landing/ShelfPage.web.tsx");
const CLIP = read("../features/landing/HomeClip.web.tsx");
const TOP = PAGE.slice(PAGE.indexOf("<nav"), PAGE.indexOf("</nav>"));
const FOOT = PAGE.slice(PAGE.indexOf("<footer"), PAGE.indexOf("</footer>"));
const PICTURES = join(__dirname, "../public/static/home");

describe("page a, the homepage", () => {
  test("its headline and the line under it are the ones the Worker puts in the HTML", () => {
    const front = read("../../../infra/router/src/agentFront.ts");
    const h1 = /<h1[^>]*>([^<]+)<\/h1>/.exec(PAGE)?.[1];
    const lead = /<p className="sp-lead sp-come">([^<]+)<\/p>/.exec(PAGE)?.[1];
    expect(h1).toBe("Less chaos.");
    expect(front).toContain(`export const LANDING_H1 = "${h1}";`);
    expect(front).toContain(`export const LANDING_LEAD = "${lead}";`);
  });

  test("the sign-up opens the page and closes it, and #join lands on the first", () => {
    expect(PAGE.match(/<InlineSignUp\b/g)).toHaveLength(2);
    expect(PAGE).toContain('<div className="sp-sign" id="join">');
    expect(PAGE).toContain('<InlineSignUp name="end"');
  });

  test("the bar holds the ways in, and the footer the five other places", () => {
    const links = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((found) => found[1]);
    expect(links(TOP)).toEqual(["/", "/?page=pricing", "/console", "/login", "/download/mac"]);
    expect(links(FOOT)).toEqual(["/guides", "/?page=devlog", "https://tex.lc", "/privacy", "/terms"]);
    expect(PAGE).toContain('href="/?page=connect"');
  });

  test("titles the page as the Worker does", () => {
    const title = /export const HOME_TITLE = "([^"]+)";/.exec(read("../../../infra/router/src/preview/meta.ts"))?.[1];
    expect(PAGE).toContain(`export const HOME_PAGE_TITLE = "${title}";`);
  });

  test("names no made-up person (Dev2, 2026-12-29)", () => {
    for (const source of [PAGE, CLIP]) expect(source).not.toMatch(/\b(maya|mom|jo|sam|mara|jonah|ada)\b/i);
  });

  test("every picture and clip it asks for is in public/, every file there is used, and none is heavy", () => {
    const asked = [...(PAGE + SHELF_CSS).matchAll(/\/static\/home\/([a-z-]+\.webp)/g)].map((found) => found[1]!);
    const clips = [...CLIP.matchAll(/name: "([a-z-]+)"/g)].flatMap(([, name]) => [`${name}.mp4`, `${name}-first.webp`, `${name}-last.webp`]);
    expect(clips).toHaveLength(6);
    const files = [...new Set([...asked, ...clips])];
    expect(files.filter((file) => !existsSync(join(PICTURES, file)))).toEqual([]);
    expect(readdirSync(PICTURES).sort()).toEqual(files.sort());
    for (const file of files) expect(statSync(join(PICTURES, file)).size).toBeLessThan(250_000);
  });
});

describe("its drawings", () => {
  const look = { ink: homeColors.blue, fill: homeColors.yellow, ground: homeColors.paper, width: 7 };

  test("every one is an icon the app has, and draws inside its board", () => {
    const scene = read("../features/landing/shelfScene.ts");
    const placed = [...scene.matchAll(/(?:\[|art, |back, )"([a-z-]+)", (?:C\.|[\d.x(]|width)/g)].map((found) => found[1]!);
    expect(new Set(placed).size).toBeGreaterThan(15);
    for (const name of new Set(placed)) {
      const { box } = iconInk(name, look);
      expect({ name, inside: box.left > -5 && box.top > -5 && box.right < 105 && box.bottom < 105 }).toEqual({ name, inside: true });
    }
  });

  test("Tex at rest is the calm one, eyes and all, and the tangle has none", () => {
    expect(texInk(4, { limbs: 1, eyes: 1, weight: 1 }).match(/<ellipse/g)).toHaveLength(2);
    expect(texInk(100, { limbs: 0, eyes: 0, weight: 1 })).not.toContain("<ellipse");
    expect(TEX_BOARD).toBeGreaterThanOrEqual(670);
  });

  test("the note is cut only between two of its lines", () => {
    expect(noteHeight(640, 500)).toBeCloseTo(640 * NOTE_CUTS[NOTE_CUTS.length - 1]!);
    expect(noteHeight(640, 300)).toBeCloseTo(640 * 0.4601);
    expect(noteHeight(640, 40)).toBeCloseTo(40);
  });

  test("a wider screen stands more beside Tex, never on its spot", () => {
    expect([390, 820, 1440, 1920].map((width) => footRow(width).length)).toEqual([2, 4, 4, 6]);
    for (const width of [390, 820, 1440, 1920]) for (const [, across] of footRow(width)) expect(Math.abs(across - 0.5)).toBeGreaterThan(0.13);
  });
});
