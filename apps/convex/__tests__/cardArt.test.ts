/**
 * THE SHARE CARD'S ARTWORK, AND THE FONT IT IS DRAWN WITH.
 *
 * The renderer itself is a `"use node"` action calling satori and resvg, which
 * this suite cannot boot — so what is asserted here is everything that decides
 * *what gets drawn*, plus the two ways the setup can rot silently.
 *
 * The render was verified against the real deployment rather than mocked:
 * pushed to a dev backend, wasm installed, and driven through a temporary probe
 * action. 24–34 KB valid PNGs; 3.9 s on a cold isolate, 370–560 ms warm. That
 * is slower than the edge renderer it replaces and does not matter, because
 * this runs once when a share is created rather than on an unfurl.
 *
 * Two things that would otherwise fail only in production, and both are checked
 * below rather than trusted:
 *
 *  1. **The font is embedded as base64**, and a hand-edited or truncated
 *     string is a card that renders as nothing. The stamped digest is checked
 *     against the bytes that actually decode.
 *  2. **`cardRender.ts` must stay actions-only.** A Convex `"use node"` module
 *     may not define a query or a mutation — the push fails outright, which is
 *     how the split into `cardAssets.ts` came about.
 */

import { POSE_NAMES } from "@context/shared/src/ink/texPoses.cjs";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { CARD_HEIGHT, CARD_WIDTH, cardSvg, drawnKind, notePose, shareCardName, shareCardSvg, type CardKind } from "../functions/lib/cardArt";
import { NOTE_BOARDS } from "../functions/lib/noteCardArt";
import {
  CARD_FONT_SHA256,
  cardFont,
} from "../functions/lib/cardFont/instrumentSans";

function repoFile(relative: string): string {
  return fileURLToPath(new URL(`../../../${relative}`, import.meta.url));
}

describe("the embedded font is the font", () => {
  /**
   * The stamped hash describes the bytes actually embedded.
   *
   * This used to compare against `infra/router/src/fonts/Onest.ttf`, because
   * the edge renderer drew with that file and two copies of one font is exactly
   * how a share ends up with two subtly different cards. That renderer is gone
   * — the card is drawn here and fetched by the Worker — so there is one copy
   * again and nothing to drift from.
   *
   * The check is kept rather than deleted, aimed at what remains true: the
   * header of `lib/cardFont/instrumentSans.ts` records `CARD_FONT_SHA256` as
   * the digest of the file the base64 came from, and a hand-edited or
   * truncated string would make that a lie.
   */
  test("the stamped hash is the hash of the embedded bytes", () => {
    const embedded = cardFont();
    const embeddedHash = createHash("sha256").update(embedded).digest("hex");
    expect(embeddedHash).toBe(CARD_FONT_SHA256);
  });

  test("decodes to a real TrueType file, not a truncated one", () => {
    const font = cardFont();
    expect(font.byteLength).toBeGreaterThan(40_000);
    // `0x00010000` is the sfnt version every TTF starts with.
    expect([...font.slice(0, 4)]).toEqual([0x00, 0x01, 0x00, 0x00]);
  });

  test("decodes once and hands back the same buffer", () => {
    expect(cardFont()).toBe(cardFont());
  });
});

describe("a share card is a picture with no words (Dev, 2026-12-22)", () => {
  const card = (kind: CardKind, title = "Chapter transition") => cardSvg(kind, notePose(title));

  test("each kind has its own paper", () => {
    for (const [kind, board] of [["note", "notebook"], ["folder", "blueprint"], ["form", "graph"]] as const) {
      expect(card(kind)).toContain(`fill="${NOTE_BOARDS[board].ground}"`);
    }
  });

  test("the title is never on it, in text or anywhere else", () => {
    for (const kind of ["note", "folder", "form"] as const) {
      const drawn = card(kind, `Zebra"><text>`);
      expect(drawn).not.toMatch(/<text|Zebra|font-family/);
    }
    // A folder and a form look the same whatever they are called.
    expect(card("folder", "One")).toBe(card("folder", "Two"));
    expect(card("form", "One")).toBe(card("form", "Two"));
  });

  test("Tex acts out a note's title when it plainly fits one of his poses", () => {
    expect(notePose("Trip plan")).toBe("trip");
    expect(notePose("Q3 budget")).toBe("money");
  });

  test("any other title keeps one of three poses, never the invite's wave", () => {
    const titles = ["Chapter transition", "Notes from Thursday", "Q3 numbers", "Untitled", "日本語のノート", "Launch", "a", "b", "c"];
    const seen = new Set(titles.map(notePose));
    expect([...seen].sort()).toEqual(["coffee", "idea", "reading"]);
    expect(notePose("Chapter transition")).toBe(notePose("Chapter transition"));
  });

  test("is the OpenGraph frame, and one whole SVG", () => {
    expect([CARD_WIDTH, CARD_HEIGHT]).toEqual([1200, 630]);
    for (const kind of ["note", "folder", "form"] as const) {
      const drawn = card(kind);
      expect(drawn.match(/<svg /g)).toHaveLength(2);
      expect(drawn.match(/<\/svg>/g)).toHaveLength(2);
      expect(drawn.endsWith("</svg></svg>")).toBe(true);
      expect(drawn).not.toMatch(/NaN|undefined/);
    }
  });

  /** A mismatch is a link whose picture is missing: the edge drops a name it does not hold. */
  test("every name a link can be given is a picture the edge holds", async () => {
    const { SHARE_CARDS } = await import("../../../infra/router/src/preview");
    const held: readonly string[] = SHARE_CARDS;
    const names = [
      shareCardName({ mode: "collect" }, "x"),
      shareCardName({ entryKind: "folder" }, "x"),
      ...["Trip plan", "Budget", "Recipes", "Offsite schedule", "Website design", "Packing list", "Contacts", "Ideas", "Bible study", "Untitled", "a", "b", "c"].map((title) => shareCardName({}, title)),
    ];
    for (const name of names) expect(held).toContain(name);
    for (const name of held) expect(shareCardSvg(name)).toMatch(/<\/svg>$/);
    expect(held).toHaveLength(2 + POSE_NAMES.length);
  });

  test("a folder is known by its kind, or by the names listed from inside it", () => {
    expect(shareCardName({ entryKind: "folder" }, "Plans")).toBe("folder");
    expect(shareCardName({ previewChildren: ["a.md"] }, "Plans")).toBe("folder");
    expect(shareCardName({ previewChildren: [] }, "Trip plan")).toBe("note-trip");
    expect(shareCardName({ mode: "collect", entryKind: "note" }, "Trip plan")).toBe("form");
  });

  /** A blueprint card over an empty folder would say, permanently, that there is nothing in it for you. */
  test("a folder with nothing to name draws as a note", () => {
    expect(drawnKind("folder", [])).toBe("note");
    expect(drawnKind("folder", ["a.md"])).toBe("folder");
    expect(drawnKind("form", [])).toBe("form");
    expect(drawnKind("note", [])).toBe("note");
  });
});

describe("the node module stays actions-only", () => {
  const source = readFileSync(
    repoFile("apps/convex/functions/cardRender.ts"),
    "utf8",
  );
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  /**
   * A Convex `"use node"` module may define **actions and nothing else** — a
   * mutation or query in one fails the push with
   * `Only actions can be defined in Node.js`. That is not a lint: it took a
   * deploy to discover, and it is why `cardAssets.ts` exists at all.
   */
  test("cardRender.ts defines no query or mutation", () => {
    expect(code).toContain('"use node"');
    expect(code).not.toMatch(/\binternalMutation\s*\(/);
    expect(code).not.toMatch(/\binternalQuery\s*\(/);
    expect(code).not.toMatch(/\bmutation\s*\(/);
    expect(code).not.toMatch(/\bquery\s*\(/);
  });

  /**
   * The same line the edge renderer has, for the same reasons: without it
   * satori fetches fallback fonts from Google and Twemoji from jsDelivr on any
   * glyph miss — inside a render path, with note titles as the input.
   */
  test("remote asset loading stays disabled", () => {
    expect(code).toMatch(/loadAdditionalAsset:\s*async\s*\(\)\s*=>\s*""/);
  });

  test("names no font or emoji CDN in code", () => {
    expect(code).not.toContain("fonts.googleapis.com");
    expect(code).not.toContain("jsdelivr");
    // …and the comment explaining why is still there. Matched on the prose
    // rather than the hostname: this module names the CDNs in words, and an
    // assertion that required the literal host would push somebody to write it
    // into a file whose whole point is that it never appears.
    expect(source).toMatch(/Google Fonts/);
    expect(source).toMatch(/Twemoji/);
  });

  /**
   * The renderer takes a title and returns bytes. It must not reach a bucket:
   * `"use node"` is a runtime with far more surface than the default one, and
   * the whole point of keeping it credential-free is that it never becomes a
   * second door to a customer's storage key.
   */
  test("the renderer holds no credential and reaches no bucket", () => {
    expect(code).not.toContain("getBindingForGateway");
    expect(code).not.toContain("decryptSecret");
    expect(code).not.toContain("storeForBinding");
  });
});
