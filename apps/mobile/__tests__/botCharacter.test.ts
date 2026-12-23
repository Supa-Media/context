/**
 * @jest-environment jsdom
 */

/**
 * A bot with no picture is drawn as a keyboard character in one of twelve inks (Seyi, 2026-12-22), the same one every
 * time and its own in the workspace.
 *
 * ## Sabotage record
 *
 *   `dealLooks` never marking a character taken          → "no two bots share a character while there are enough"
 *   `dealLooks` ignoring `created`                       → "a newer bot never takes an older one's character"
 *   `useBotDirectory` dropping `character:`              → "a card's pick is drawn"
 *   a shape removed from the list                        → "the names and the drawings are the same list"
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { BOT_CHARACTER_NAMES, BOT_COLOR_NAMES } from "@context/shared/src/botCharacters.cjs";
import { BOT_INKS, darkColors, lightColors } from "../features/design/tokens/colors";
import { BOT_CHARACTERS } from "../features/console/faces/botCharacterShapes";
import { dealLooks, lookOf } from "../features/console/faces/botCharacter";
import { botCharacterSrc, botFaceMap, botLookFor, clearBots, setBotFaceMap, setBots, setBotScheme } from "../features/console/faces/botIdentity";
import { botNode } from "../features/console/faces/faceDom";
import { directoryOf } from "../features/console/faces/useBotDirectory";

afterEach(() => {
  clearBots();
  setBotScheme("light");
});

const names = (count: number) => Array.from({ length: count }, (_, at) => ({ name: `Bot ${at}`, keys: [`bot-${at}`] }));

describe("the set", () => {
  test("the names and the drawings are the same list, and # is Tex's", () => {
    expect(BOT_CHARACTERS.map((each) => each.mark)).toEqual(BOT_CHARACTER_NAMES.map((each) => each.mark));
    expect(BOT_INKS).toHaveLength(BOT_COLOR_NAMES.length);
    expect(BOT_CHARACTERS.map((each) => each.mark)).not.toContain("#");
  });

  test("every ink reads on the page, light and dark", () => {
    for (const [light, dark] of BOT_INKS) {
      expect(contrast(light, lightColors.ground)).toBeGreaterThanOrEqual(3);
      expect(contrast(dark, darkColors.ground)).toBeGreaterThanOrEqual(5);
    }
  });
});

describe("who gets which", () => {
  test("a name is the same character and ink every time", () => {
    expect(lookOf("Tide Keeper")).toEqual(lookOf(" tide keeper "));
  });

  test("no two bots share a character while there are enough", () => {
    const looks = dealLooks(names(BOT_CHARACTERS.length));
    expect(new Set(looks.map((each) => each.character)).size).toBe(BOT_CHARACTERS.length);
    expect(dealLooks(names(60))).toHaveLength(60);
  });

  test("a newer bot never takes an older one's character", () => {
    const old = names(12).map((each) => ({ ...each, created: "2026-01-01" }));
    const before = dealLooks(old);
    const after = dealLooks([...names(22).slice(12).map((each) => ({ ...each, created: "2026-06-01" })), ...old]);
    expect(after.slice(10)).toEqual(before);
  });

  test("a card's pick is drawn, and nobody else is given it", () => {
    const cards = names(BOT_CHARACTERS.length).map(({ name }, at) => ({
      path: `bots/bot-${at}/about.md`,
      properties: { holder: name, kind: "agent", bot: "grok", ...(at === 5 ? { character: "star sky" } : {}) },
    }));
    const found = directoryOf("areas", cards, "light");
    setBots(found);
    const star = BOT_CHARACTER_NAMES.findIndex((each) => each.name === "star");
    expect(botLookFor("Bot 5")).toEqual({ character: star, ink: BOT_COLOR_NAMES.indexOf("sky") });
    expect(found.filter((each) => botLookFor(each.name).character === star)).toHaveLength(1);
  });
});

describe("outside React", () => {
  test("the web view draws the same character, in the ink for the screen's colours", () => {
    setBots(names(20));
    setBotScheme("dark");
    const here = names(20).map(({ name }) => botCharacterSrc(name));
    const wire = JSON.parse(JSON.stringify(botFaceMap()));
    clearBots();
    setBotScheme("light");
    setBotFaceMap(wire);
    expect(names(20).map(({ name }) => botCharacterSrc(name))).toEqual(here);
  });

  test("an ink that is not a colour is not put in the drawing", () => {
    setBotFaceMap({ evil: { name: "Evil", src: null, tint: '"/><script>' } });
    expect(decodeURIComponent(botCharacterSrc("evil"))).not.toContain("script");
  });

  test("Tex is its own #, never one of the characters", () => {
    expect(decodeURIComponent(botCharacterSrc("Tex"))).toContain(lightColors.emptyMark);
    expect(decodeURIComponent(botCharacterSrc("Tex"))).not.toContain("ellipse");
  });

  test("a comment's character is whole, never cut round", () => {
    const node = botNode({ name: "Hermes", src: null }, "cm-cmt-av");
    expect(node.style.borderRadius).toMatch(/^0(px)?$/);
    expect(node.querySelector("img")?.src).toContain("data:image/svg+xml");
    expect(node.textContent).toBe("");
  });
});

function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}
