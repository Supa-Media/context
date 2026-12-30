import test from "node:test";
import assert from "node:assert/strict";
import { grantsForFiles } from "../src/organization/authorityBinding.js";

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

test("the owner's grants follow the position notes as they are now: a seat change needs no republish", async () => {
  const stored = { version: 3, record: grants };
  for (const patch of [{ actor: "eve" }, { areas: [] }, { title: "Ops" }, { parent: "bot" }]) {
    const live = await grantsForFiles(stored, { ...files, positions: [{ ...lead, ...patch }, bot] });
    assert.equal(live.authorityStale, false);
    assert.equal(live.chart.version, 3);
    assert.deepEqual(live.chart.record.authorizedHumans, grants.authorizedHumans);
    assert.deepEqual(live.chart.record.positions[0], { ...lead, ...patch });
  }
  // Seats an old chart row still carries are never read: the notes are the chart.
  const legacy = { version: 3, record: { ...grants, mailSeats: [{ ...lead, actor: "mallory" }] } };
  assert.equal((await grantsForFiles(legacy, files)).chart.record.positions[0].actor, "alice");
});

test("position notes with issues hold back the grants until they are fixed", async () => {
  const broken = await grantsForFiles({ version: 3, record: grants }, { ...files, issues: ["Position notes use duplicate IDs."] });
  assert.equal(broken.authorityStale, true);
  assert.deepEqual(broken.chart.record.authorizedHumans, {});
});

test("a grant naming a position this reader cannot see is left out of what it reads", async () => {
  const stored = { version: 3, record: { ...grants, links: [{ from: "bot", to: "lead", powers: ["mail"] }] } };
  const hidden = await grantsForFiles(stored, { ...files, positions: [{ ...bot, parent: null }] });
  assert.equal(hidden.authorityStale, false);
  assert.doesNotMatch(JSON.stringify(hidden), /alice|finance|"lead"/);
});
