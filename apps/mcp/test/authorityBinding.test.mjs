import test from "node:test";
import assert from "node:assert/strict";
import { authorityBinding, grantsForFiles } from "../src/projects/authorityBinding.js";

const lead = { id: "lead", kind: "human", actor: "alice", parent: null, areas: ["finance"] };
const bot = { id: "bot", kind: "bot", actor: "assistant", parent: "lead", areas: [] };
const files = { positions: [lead, bot], issues: [] };
const grants = { rules: [], links: [], authorizedHumans: { finance: ["lead"] } };

test("a role note is visible immediately but never grants authority by itself", async () => {
  const { chart, authorityStale } = await grantsForFiles(null, files);
  assert.deepEqual(chart.record.positions, files.positions);
  assert.deepEqual(chart.record.authorizedHumans, {});
  assert.equal(authorityStale, false);
  assert.equal(chart.version, 0);
});

test("signed grant bindings ignore prose and ordering but cover identity, assignments and reporting lines", async () => {
  const binding = await authorityBinding(files.positions);
  const stored = { version: 3, record: { ...grants, binding } };
  const changed = { ...lead, title: "Ops", metrics: ["speed"], etag: "v2" };
  const live = await grantsForFiles(stored, { ...files, positions: [bot, changed] });
  assert.equal(live.authorityStale, false);
  assert.equal(live.chart.record.positions[1].title, "Ops");
  assert.deepEqual(live.chart.record.authorizedHumans, grants.authorizedHumans);
  for (const patch of [{ actor: "eve" }, { areas: [] }, { parent: "bot" }, { kind: "bot" }, { id: "other" }]) {
    const stale = await grantsForFiles(stored, { ...files, positions: [{ ...lead, ...patch }, bot] });
    assert.equal(stale.authorityStale, true);
    assert.deepEqual(stale.chart.record.authorizedHumans, {});
  }
  const hidden = await grantsForFiles(stored, { ...files, positions: [bot] });
  assert.equal(hidden.authorityStale, true);
  assert.doesNotMatch(JSON.stringify(hidden), /alice|finance/);
  const old = await grantsForFiles({ version: 2, record: { ...files, ...grants } }, { positions: [], issues: [] });
  assert.equal(old.authorityStale, true);
  assert.doesNotMatch(JSON.stringify(old), /alice|finance/);
});
