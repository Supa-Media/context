// SUPA-541 (docs/decisions/app-and-console/organization-apart.md). Sabotage, confirmed: without the `absent` line in
// `authorityAction.js`, the owner's empty publish goes through and wipes the grants.
import assert from "node:assert/strict";
import { test } from "node:test";
import { authorityAction } from "../src/approvals/authorityAction.js";
import { DatabaseSync, chart, fixture, gate } from "./helpers/authorityFixture.mjs";
import { withOrganization, withoutOrganization } from "./helpers/organizationParts.mjs";

test("with no Organization nothing is published, opened, voted on or sent on, the owner's call included", { skip: !DatabaseSync }, async () => {
  const { act, review, other, writes, calls } = fixture("launch");
  await act({ action: "configure", expectedVersion: 0, chart });
  const opened = await act({ action: "open", ...gate });
  const vote = { action: "vote", id: opened.id, expectedVersion: opened.version, outcome: "approve" };
  await withoutOrganization(async () => {
    const view = await act({ action: "chart" });
    assert.equal(view.chart, null);
    assert.deepEqual(view.myPositions, []);
    await assert.rejects(act({ action: "open", ...gate }), /unavailable or stale/);
    await assert.rejects(act({ ...vote, position: "lead" }), /unavailable or stale/);
    await assert.rejects(review({ ...vote, position: "reviewer" }), /unavailable or stale/);
    await assert.rejects(other({ ...vote, position: "other" }), /unavailable or stale/);
    await assert.rejects(act({ action: "retry", id: opened.id, expectedVersion: opened.version }), /unavailable or stale/);
    await assert.rejects(act({ action: "configure", expectedVersion: 1, chart: { positions: [], links: [], rules: [], authorizedHumans: {} } }), /unavailable or stale/);
    assert.equal((await act({ action: "read", id: opened.id })).status, "pending");
    assert.equal((await act({ action: "simulate" })).simulated, false);
  });
  assert.equal(writes(), 0);
  assert.equal(calls.length, 0);
  // Back again, the grants and the open decision are as they were: the owner's vote lands, and only the made-up runner's first
  // wake fails.
  await assert.rejects(act({ ...vote, position: "lead" }), /not confirmed/);
  assert.equal(writes(), 1);
});

test("a chart that can't be read refuses, and is never taken for no chart", { skip: !DatabaseSync }, async () => {
  const { act, writes } = fixture("launch");
  await act({ action: "configure", expectedVersion: 0, chart });
  const opened = await act({ action: "open", ...gate });
  const vote = { action: "vote", id: opened.id, expectedVersion: opened.version, position: "lead", outcome: "approve" };
  await withOrganization({ organizationFiles: async () => { throw new Error("the workspace did not answer"); } }, async () => {
    await assert.rejects(act({ action: "chart" }), /did not answer/);
    await assert.rejects(act(vote), /did not answer/);
  });
  await withOrganization({ organizationFiles: async () => ({ positions: [], issues: ["Organization files are unavailable."], canCreate: false }) }, async () => {
    const view = await act({ action: "chart" });
    assert.equal(view.authorityStale, true);
    assert.deepEqual(view.issues, ["Organization files are unavailable."]);
    await assert.rejects(act(vote), /unavailable or stale/);
    await assert.rejects(act({ action: "configure", expectedVersion: 1, chart: { ...chart, rules: [] } }), /unavailable or stale/);
  });
  // A chart read in part: a position the grants name is missing, so its holder is no approver.
  await withOrganization({ organizationFiles: async () => ({ positions: chart.positions.filter(({ id }) => id !== "lead").map((p) => ({ ...p, parent: null })), issues: [], canCreate: false }) }, async () => {
    await assert.rejects(act(vote));
  });
  assert.equal(writes(), 0);
});
