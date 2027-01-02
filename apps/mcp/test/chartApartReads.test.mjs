// Asking an app for the chart costs no more of the disk than before the move. The limits are what main asked on Jan 1 2027
// without the patch, counted on this same workspace. `requestRows.workerd.test.mjs` counts the rows.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SEAT, withoutChart, world } from "./chartApartWorld.mjs";

// One more since: whether Organization is on here, a row by its key (`workspaceStore/appsOff.js`).
const MOST = { chart: 7, chartAfterSave: 7, checkIn: 46 };

async function counted(w) {
  w.seats();
  await w.client.botsCheck({ bot: "forge", scope: "team" });
  const chart = await w.statements(() => w.seats());
  const checkIn = await w.statements(() => w.client.botsCheck({ bot: "forge", scope: "team" }));
  await w.save(SEAT, `${w.textOf(SEAT)}\nEdited.\n`);
  const chartAfterSave = await w.statements(() => w.seats());
  return { chart, chartAfterSave, checkIn };
}

test("the chart and a check-in ask the disk no more than they did", async () => {
  const now = await counted(await world());
  for (const [name, most] of Object.entries(MOST)) assert.ok(now[name] <= most, `${name}: ${now[name]} statements, over ${most}`);
});

test("with no chart they ask less, not more", () =>
  withoutChart(async () => {
    const now = await counted(await world());
    for (const [name, most] of Object.entries(MOST)) assert.ok(now[name] <= most, `${name}: ${now[name]} statements, over ${most}`);
  }));
