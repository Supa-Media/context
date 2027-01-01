// Who approves and who is asked is read from the chart, so a second app may never supply one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { withCharts, world } from "./chartApartWorld.mjs";

test("the object refuses to start with two org chart apps, whichever is registered first", async () => {
  await withCharts((kept) => ({ organization: kept.organization, other: kept.organization }), () => assert.rejects(world(), /organization, other/));
  await withCharts((kept) => ({ other: kept.organization, organization: kept.organization }), () => assert.rejects(world(), /other, organization/));
});
