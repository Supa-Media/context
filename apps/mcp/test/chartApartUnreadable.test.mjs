// "The chart can't be read" is never answered as "there are no positions".
import assert from "node:assert/strict";
import { test } from "node:test";
import { withCharts, world } from "./chartApartWorld.mjs";

const broken = (kept) => ({
  organization: {
    ...kept.organization,
    start: (...args) => ({ ...kept.organization.start(...args), seats: () => { throw new Error("chart notes unreadable"); }, stale: () => false }),
  },
});

test("a chart app that can't read its notes makes the chart throw, not answer none", async () => {
  const first = await world();
  assert.equal(first.seats().length, 2);
  await withCharts(broken, async () => {
    const w = await world({ disk: first.disk });
    assert.throws(() => w.seats(), /chart notes unreadable/);
    for (const action of ["reach", "seat", "acts"]) {
      const answer = await positionCall(w, action);
      assert.notEqual(answer?.ok, true, `${action} answered ${JSON.stringify(answer)}`);
      assert.notEqual(answer?.error, "none", `${action} said there is no such position`);
    }
  });
});

/** The gateway's own call; a thrown or refused call is not an answer. */
async function positionCall(w, action) {
  try {
    return await w.client.botsPosition({ action, by: "forge", as: "pos-3", scope: "team" });
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) };
  }
}
