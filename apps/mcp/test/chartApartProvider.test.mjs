// A registered chart must supply a reader and an actual list, even in a workspace with no positions.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chartAppOf } from "../src/apps/chart.js";
import { registerOrgSource, seatsFromNotes } from "../src/workspaceStore/orgChart.js";
import { withCharts } from "./chartApartWorld.mjs";

function register() {
  // Its app's switch is the one thing asked of the disk, and it was never told.
  const sql = { exec: () => ({ toArray: () => [] }) };
  registerOrgSource(sql, { facts: {} });
  return sql;
}

test("no chart app and a working reader with an empty chart both give no positions", async () => {
  assert.equal(chartAppOf(() => ({}))(), null);
  await withCharts({}, () => assert.deepEqual(seatsFromNotes(register()), []));
  const app = { start: () => ({ seats: () => [] }) };
  assert.equal(chartAppOf(() => ({ organization: app }))(), app);
  await withCharts({ organization: app }, () => assert.deepEqual(seatsFromNotes(register()), []));
});

for (const missing of [null, undefined]) {
  test(`a chart app registered as ${missing} is refused`, () => {
    assert.throws(chartAppOf(() => ({ organization: missing })), TypeError);
  });
}

for (const reader of [null, undefined, {}]) {
  test(`a chart app whose start returns ${JSON.stringify(reader)} cannot register a reader`, () =>
    withCharts({ organization: { start: () => reader } }, () => assert.throws(register, TypeError)));
}

for (const answer of [null, undefined, { length: 0 }]) {
  test(`a chart reader returning ${JSON.stringify(answer)} instead of a list is refused`, () =>
    withCharts({ organization: { start: () => ({ seats: () => answer }) } }, () => {
      const sql = register();
      assert.throws(() => seatsFromNotes(sql), TypeError);
    }));
}
