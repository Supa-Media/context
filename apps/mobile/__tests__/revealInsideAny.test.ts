/**
 * `insideAny` answers what the walk over every span answered.
 *
 * It is asked once per tree node on every keystroke, so it searches by
 * halving; this holds it to the plain walk it replaced, over spans and
 * ranges drawn at random, and at each edge by hand.
 *
 * Sabotage: `to < spans[high].to` (a range ending where the span ends is
 * no longer inside) fails "the edges of a span are inside it".
 */
import { describe, expect, test } from "@jest/globals";
import { insideAny, type TextRange } from "../features/console/files/livePreview/reveal";

const walk = (spans: readonly TextRange[], from: number, to: number): boolean =>
  spans.some((span) => from >= span.from && to <= span.to);

/** A small fixed-seed generator, so a failure names the same case twice. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

describe("insideAny", () => {
  test("no spans holds nothing", () => {
    expect(insideAny([], 0, 0)).toBe(false);
  });

  test("the edges of a span are inside it", () => {
    const spans = [
      { from: 4, to: 10 },
      { from: 20, to: 26 },
    ];
    expect(insideAny(spans, 4, 10)).toBe(true);
    expect(insideAny(spans, 4, 4)).toBe(true);
    expect(insideAny(spans, 10, 10)).toBe(true);
    expect(insideAny(spans, 20, 26)).toBe(true);
    expect(insideAny(spans, 3, 10)).toBe(false);
    expect(insideAny(spans, 4, 11)).toBe(false);
    expect(insideAny(spans, 12, 14)).toBe(false);
    expect(insideAny(spans, 8, 22)).toBe(false);
    expect(insideAny(spans, 0, 2)).toBe(false);
    expect(insideAny(spans, 30, 31)).toBe(false);
  });

  test("the same answer as walking every span", () => {
    const next = seeded(7);
    for (let round = 0; round < 200; round++) {
      const spans: TextRange[] = [];
      let at = 0;
      const count = Math.floor(next() * 12);
      for (let index = 0; index < count; index++) {
        const from = at + Math.floor(next() * 6);
        const to = from + 4 + Math.floor(next() * 8);
        spans.push({ from, to });
        at = to;
      }
      for (let probe = 0; probe < 60; probe++) {
        const from = Math.floor(next() * (at + 4));
        const to = from + Math.floor(next() * 10);
        expect([round, from, to, insideAny(spans, from, to)]).toEqual([round, from, to, walk(spans, from, to)]);
      }
    }
  });
});
