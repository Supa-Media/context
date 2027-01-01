/** One moved rule: the old path is the package's own, and every recorded call answers as it did before the move. */
import { expect, test } from "@jest/globals";
import moved from "./moved.cjs";

type Module = Record<string, (...args: never[]) => unknown>;
interface Was {
  readonly exports: readonly string[];
  readonly calls: readonly { readonly call: string; readonly args: readonly unknown[]; readonly was: unknown }[];
}

export const plain = (value: unknown) => (value === undefined ? null : JSON.parse(JSON.stringify(value)));

export function asItWas(name: string, from: string) {
  const [now, before] = [`packages/metrics/rules/${name}.ts`, `${from}/${name}.ts`];
  const was = moved.was(name) as Was;

  test("the old path hands on the package's own", () => {
    const there = require(moved.there(now)) as Module;
    moved.handsOn(before, now);
    const old = require(moved.there(before)) as Module;
    expect(Object.keys(there).sort()).toEqual(was.exports);
    for (const key of was.exports) expect(old[key]).toBe(there[key]);
  });

  test("it answers as it did", () => {
    const there = require(moved.there(now)) as Module;
    const wrong = was.calls.map((each) => ({ ...each, now: plain(there[each.call]!(...(each.args as never[]))) })).filter((each) => JSON.stringify(each.now) !== JSON.stringify(each.was));
    expect(wrong.slice(0, 5)).toEqual([]);
  });
}
