import assert from "node:assert/strict";
import { test } from "node:test";
import { COVER_SELECTORS, findOverlaps, intersect, overlapsNow, toTop } from "./overlap-check.mjs";

const box = (x, y, width, height) => ({ x, y, width, height });

test("boxes that only touch do not overlap", () => {
  assert.equal(intersect(box(0, 0, 10, 10), box(10, 0, 10, 10)), null);
  assert.deepEqual(intersect(box(0, 0, 10, 10), box(5, 5, 10, 10)), box(5, 5, 5, 5));
});

test("a flag over a heading is found; one beside it, or grazing it, is not", () => {
  const texts = [{ text: "Pricing", rect: box(20, 20, 200, 30) }];
  assert.deepEqual(findOverlaps([{ kind: "flag", rect: box(30, 25, 40, 20) }], texts), [{ kind: "flag", text: "Pricing", width: 40, height: 20, area: 800 }]);
  assert.deepEqual(findOverlaps([{ kind: "flag", rect: box(30, 60, 40, 20) }], texts), []);
  assert.deepEqual(findOverlaps([{ kind: "flag", rect: box(218, 20, 40, 2) }], texts), []);
});

test("a flag flush after a heading's last letter only touches it: two pixels across is not an overlap, three is", () => {
  const texts = [{ text: "free, you cheapo", rect: box(427, 125, 249, 40) }];
  assert.deepEqual(findOverlaps([{ kind: "flag", rect: box(674, 121, 68, 18) }], texts), []);
  assert.equal(findOverlaps([{ kind: "flag", rect: box(673, 121, 68, 18) }], texts).length, 1);
});

test("a zoomed frame's boxes are moved into the page's coordinates", () => {
  assert.deepEqual(toTop(box(10, 10, 100, 20), { x: 400, y: 50, scale: 0.5 }), box(405, 55, 50, 10));
  assert.deepEqual(toTop(box(1, 2, 3, 4), null), box(1, 2, 3, 4));
});

test("the covers are the demo's flags and comment cards, never the caret bar that sits between letters", () => {
  assert.deepEqual(Object.keys(COVER_SELECTORS), ["flag", "comment card", "phone comment card"]);
  assert.ok(!Object.values(COVER_SELECTORS).some((s) => s.includes("cm-presence-bar") || s.includes("cm-presence-caret")));
});

test("a card in the page over words inside a zoomed iframe counts, and words outside the iframe's box do not", async () => {
  const main = {
    async evaluate() { return {
        covers: [{ kind: "phone comment card", rect: box(400, 0, 60, 8) }, { kind: "flag", rect: box(400, 200, 60, 10) }],
        texts: [],
        width: 1000,
      }; },
  };
  const inner = {
    async frameElement() { return { boundingBox: async () => box(400, 0, 200, 150) }; },
    async evaluate() {
      return { covers: [], width: 400, texts: [{ text: "inside", rect: box(0, 0, 200, 18) }, { text: "below", rect: box(0, 400, 200, 18) }] };
    },
  };
  const page = { frames: () => [main, inner], mainFrame: () => main };
  assert.deepEqual(await overlapsNow(page), [{ kind: "phone comment card", text: "inside", width: 60, height: 8, area: 480 }]);
});
