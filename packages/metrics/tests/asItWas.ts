/**
 * One moved rule: the old path is the package's own, and every recorded call answers as it did before the move. The caller
 * imports the rule by name, so a change to it picks this test.
 */
import { expect, test } from "@jest/globals";
import moved from "./moved.cjs";

type Module = Record<string, (...args: never[]) => unknown>;
interface Was {
  readonly exports: readonly string[];
  readonly calls: readonly { readonly call: string; readonly args: readonly unknown[]; readonly was: unknown }[];
}

export const plain = (value: unknown) => (value === undefined ? null : JSON.parse(JSON.stringify(value)));

export function asItWas(name: string, from: string, rule: object) {
  const [now, before] = [`packages/metrics/rules/${name}.ts`, `${from}/${name}.ts`];
  const there = rule as Module;
  const was = moved.was(name) as Was;

  test("the old path hands on the package's own", () => {
    moved.handsOn(before, now);
    const old = require(moved.there(before)) as Module;
    expect(Object.keys(there).sort()).toEqual(was.exports);
    for (const key of was.exports) expect(old[key]).toBe(there[key]);
  });

  test("it answers as it did", () => {
    const wrong = was.calls.map((each) => ({ ...each, now: plain(there[each.call]!(...(each.args as never[]))) })).filter((each) => JSON.stringify(each.now) !== JSON.stringify(each.was));
    expect(wrong.slice(0, 5)).toEqual([]);
  });
}
