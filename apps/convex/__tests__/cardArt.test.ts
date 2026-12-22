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

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
  CARD_HEIGHT,
  CARD_SUBTITLES,
  CARD_WIDTH,
  cardElement,
  drawnKind,
  type CardFacts,
} from "../functions/lib/cardArt";
import { cornerSvg, NOTE_BOARDS, svgDataUri } from "../functions/lib/noteCardArt";
import {
  CARD_FONT_SHA256,
  cardFont,
} from "../functions/lib/cardFont/instrumentSans";

/** A note card, with everything the caller may vary spelled out. */
function facts(over: Partial<CardFacts> = {}): CardFacts {
  return { title: "Chapter transition", handle: null, kind: "note", children: [], ...over };
}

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

/** The board a drawn card sits on, by its ground colour. */
const groundOf = (card: unknown) => (card as { props: { style: { backgroundColor: string } } }).props.style.backgroundColor;

describe("each kind of share has its own paper (Dev, 2026-12-22)", () => {
  test("a note is notebook, a folder blueprint, a form graph, and none is the old near-black", () => {
    expect(groundOf(cardElement(facts()))).toBe(NOTE_BOARDS.notebook.ground);
    expect(groundOf(cardElement(facts({ kind: "folder", children: ["a.md"] })))).toBe(NOTE_BOARDS.blueprint.ground);
    expect(groundOf(cardElement(facts({ kind: "form" })))).toBe(NOTE_BOARDS.graph.ground);
  });

  test("Tex shows only where a note's title plainly fits, and always on a form", () => {
    const corner = (card: unknown) => JSON.stringify((card as { props: { children: unknown[] } }).props.children.at(-1));
    const src = (board: "notebook" | "graph" | "blueprint", pose: "trip" | "checklist" | null) => svgDataUri(cornerSvg(board, pose));
    expect(corner(cardElement(facts({ title: "Trip plan" })))).toContain(src("notebook", "trip"));
    expect(corner(cardElement(facts({ title: "Chapter transition" })))).toContain(src("notebook", null));
    expect(corner(cardElement(facts({ title: "Volunteer sign up", kind: "form" })))).toContain(src("graph", "checklist"));
    expect(corner(cardElement(facts({ title: "Trip plan", kind: "folder", children: ["a.md"] })))).toContain(src("blueprint", null));
  });
});

/**
 * Whose workspace it is. `shareCard.ts` supplies a handle only for a link whose
 * address already carries one; here, an absent one must draw as an absence.
 */
describe("the line at the foot", () => {
  test("says how to open each kind, and who it is from when the link already says so", () => {
    expect(JSON.stringify(cardElement(facts({ handle: "@nora" })))).toContain('"Sign in to read this note. From @nora"');
    expect(JSON.stringify(cardElement(facts({ kind: "form", handle: "@nora" })))).toContain('"Fill it in, no account needed. From @nora"');
  });

  test("no handle draws no name at all", () => {
    for (const kind of ["note", "form"] as const) {
      const drawn = JSON.stringify(cardElement(facts({ kind, handle: null })));
      expect(drawn).toContain(`"${CARD_SUBTITLES[kind]}"`);
      expect(drawn).not.toMatch(/From|null,/);
    }
  });

  test("a form tells nobody to sign in", () => {
    // A collect link takes answers from people with no account.
    expect(JSON.stringify(cardElement(facts({ kind: "form", handle: "@nora" })))).not.toMatch(/sign in/i);
  });

  test("it says nothing about who may see the thing", () => {
    for (const kind of ["note", "folder", "form"] as const) {
      expect(CARD_SUBTITLES[kind]).not.toMatch(/private|team|owner|editor|member/i);
    }
  });
});

describe("the card's shape", () => {
  test("is the OpenGraph frame every unfurler expects", () => {
    expect(CARD_WIDTH).toBe(1200);
    expect(CARD_HEIGHT).toBe(630);
  });

  test("only the title varies between two cards", () => {
    const a = JSON.stringify(cardElement(facts({ title: "One" })));
    const b = JSON.stringify(cardElement(facts({ title: "Two" })));
    expect(a.replace(/"One"/, "X")).toBe(b.replace(/"Two"/, "X"));
  });

  test("the title reaches the tree exactly as given", () => {
    expect(JSON.stringify(cardElement(facts({ title: "Café — it’s" })))).toContain(
      "Café — it’s",
    );
  });

  /**
   * satori is not a browser: it implements flexbox and nothing else, and an
   * element with children and no explicit `display: "flex"` lays out wrong
   * rather than throwing. Walking the tree is the only way to catch that
   * without rendering.
   */
  test("every element with children declares display:flex", () => {
    const seen: string[] = [];
    const walk = (node: unknown, path: string): void => {
      if (node === null || typeof node !== "object") return;
      const props = (node as { props?: Record<string, unknown> }).props;
      if (props === undefined) return;
      const children = props.children;
      const style = (props.style ?? {}) as Record<string, unknown>;

      if (children !== undefined && typeof children !== "string") {
        if (style.display !== "flex") seen.push(path);
        const list = Array.isArray(children) ? children : [children];
        list.forEach((child, index) => walk(child, `${path}/${index}`));
      }
    };
    walk(cardElement(facts()), "root");
    expect(seen).toEqual([]);
  });

  /** …and the same walk over the folder card, which adds three elements. */
  test("the folder card lays out under the same rule", () => {
    const seen: string[] = [];
    const walk = (node: unknown, path: string): void => {
      if (node === null || typeof node !== "object") return;
      const props = (node as { props?: Record<string, unknown> }).props;
      if (props === undefined) return;
      const children = props.children;
      const style = (props.style ?? {}) as Record<string, unknown>;

      if (children !== undefined && typeof children !== "string") {
        if (style.display !== "flex") seen.push(path);
        const list = Array.isArray(children) ? children : [children];
        list.forEach((child, index) => walk(child, `${path}/${index}`));
      }
    };
    walk(
      cardElement(
        facts({ title: "Transition", kind: "folder", children: ["interviews/", "overview.md"], handle: "@nora" }),
      ),
      "root",
    );
    expect(seen).toEqual([]);
  });
});

/**
 * WHAT A FOLDER'S CARD DRAWS.
 *
 * The mark and the contents appear **together or not at all**, and that is a
 * decision rather than a convenience: a folder with nothing team-visible inside
 * it draws exactly what a note draws, so a card never says "this is a folder,
 * and there is nothing in it for you". One absence, the same rule the query
 * behind it follows.
 */
describe("the folder card", () => {
  test("no contents is the ordinary card, element for element", () => {
    expect(
      JSON.stringify(cardElement(facts({ title: "Transition", kind: "folder" }))),
    ).toBe(JSON.stringify(cardElement(facts({ title: "Transition", kind: "note" }))));
  });

  test("...which is `drawnKind` narrowing the row's answer, not the caller's job", () => {
    expect(drawnKind("folder", [])).toBe("note");
    expect(drawnKind("folder", ["a.md"])).toBe("folder");
    // Only the folder case narrows: a collect link is over a note and has no
    // listing of its own, so tying it to `children` would silence every one.
    expect(drawnKind("form", [])).toBe("form");
    expect(drawnKind("note", [])).toBe("note");
  });

  test("contents bring the blueprint card and the names, as the file list shows them", () => {
    const folder = cardElement(
      facts({ title: "Transition", kind: "folder", handle: "@nora", children: ["interviews/", "Shot list.md", "budget.csv"] }),
    ) as { props: { style: { backgroundColor: string } } };
    const drawn = JSON.stringify(folder);
    expect(folder.props.style.backgroundColor).toBe(NOTE_BOARDS.blueprint.ground);
    expect(drawn).toContain('"interviews, Shot list, budget.csv"');
    expect(drawn).toContain('"Sign in to open the folder. From @nora"');
  });

  test("a link whose address names nobody draws no handle", () => {
    const drawn = JSON.stringify(cardElement(facts({ kind: "folder", handle: null, children: ["a.md"] })));
    expect(drawn).toContain(`"${CARD_SUBTITLES.folder}"`);
    expect(drawn).not.toMatch(/From/);
  });

  /**
   * This module draws what it is handed and derives no bound of its own. The
   * bounds live in `lib/shareTitle.ts`, are re-applied in `previewForNote`, and
   * are applied a third time at the edge — a drawing function that re-decided a
   * security question would be a fourth place for it to be answered wrong.
   */
  test("it draws what it is given, and invents nothing", () => {
    const drawn = JSON.stringify(cardElement(facts({ title: "Transition", kind: "folder", children: ["a", "b", "c"] })));
    expect(drawn).toContain('"a, b, c"');
    // No count, no "and 4 more". A total is the addition this card must not
    // grow: over the folder rather than over the visible set it is an existence
    // oracle by subtraction.
    expect(drawn).not.toMatch(/more/i);
    expect(drawn).not.toMatch(/\+\d/);
  });

  /** A child's own text reaches the tree untouched, exactly as the title does. */
  test("a name reaches the tree exactly as given", () => {
    expect(JSON.stringify(cardElement(facts({ title: "T", kind: "folder", children: ["Café — it’s.md"] })))).toContain(
      '"Café — it’s"',
    );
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
