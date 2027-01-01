/** The formula language, moved here from the gateway, works a metric out exactly as it did, and there is one copy of it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import moved from "./moved.cjs";

const WAS = moved.was("formula");
const load = (path) => import(pathToFileURL(moved.there(path)).href);

test("every old path hands on the package's own, not a second copy", async () => {
  for (const [name, exported] of Object.entries(WAS.exports)) {
    const [now, before] = [`packages/metrics/formula/${name}.js`, `apps/mcp/src/data/formula/${name}.js`];
    const package_ = await load(now);
    moved.handsOn(before, now);
    const old = await load(before);
    assert.deepEqual(Object.keys(package_).sort(), exported, `${name}.js exports something else now`);
    for (const key of exported) assert.equal(old[key], package_[key], `${name}.js: ${key} is a second copy`);
  }
});

test("each formula reads, and works out, as it did", async () => {
  const { evaluate, formatValue, parseFormula, plainReading, series } = await load("packages/metrics/formula/index.js");
  const rowsOf = (source, dataset) => WAS.sheets[`${source}/${dataset}`] ?? null;
  for (const { formula, every, format, said, value, periods, shown } of WAS.cases) {
    const parsed = parseFormula(formula);
    const got = { said: parsed.ok ? plainReading(parsed.ast) : parsed.error.message, value: null, periods: null, shown: null };
    if (parsed.ok) {
      const ctx = { rowsOf, every, now: WAS.now };
      got.value = evaluate(parsed.ast, ctx);
      got.periods = series(parsed.ast, ctx, 4);
      got.shown = got.value.status === "ok" ? formatValue(got.value.value, format) : null;
    }
    assert.deepEqual(JSON.parse(JSON.stringify(got)), { said, value, periods, shown }, formula);
  }
});
