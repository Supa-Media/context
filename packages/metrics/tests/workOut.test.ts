import { expect, test } from "@jest/globals";
import moved from "./moved.cjs";
import { asItWas, plain } from "./asItWas";

asItWas("workOut", moved.DATA);

test("a metric comes out as it did, a hidden sheet and a broken formula too", () => {
  const { workOut, formulaParts } = require(moved.there("packages/metrics/rules/workOut.ts")) as {
    workOut: (note: unknown, rowsOf: unknown, now: number, periods: number) => unknown;
    formulaParts: (ast: unknown, kindOf: () => string) => unknown;
  };
  const was = moved.was("workOut");
  const rowsOf = (source: string, dataset: string) => (`${source}/${dataset}` === "stripe/revenue" ? was.sheet : null);
  for (const { note, was: then, parts } of was.worked) {
    expect(plain(workOut(note, rowsOf, was.now, 4))).toEqual(then);
    if (note.parsed.ok) expect(plain(formulaParts(note.parsed.ast, () => "stripe"))).toEqual(parts);
  }
});
