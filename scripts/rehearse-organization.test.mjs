import assert from "node:assert/strict";
import test from "node:test";
import { parseAreaMap, rehearseOrganization } from "./lib/organization-rehearsal.mjs";

const columns = "area,current_owner,current_delegate,proposed_position,review,recorded_metrics,source";
const input = [
  columns,
  'areas,Primary,Assistant,Lead,Confirm mapping,"Rate, target 100%",areas/about.md',
  "areas/gap,,,,Review owner,,areas/gap/about.md",
  "areas/dormant,,,,Deferred,,areas/dormant/about.md",
].join("\r\n");

const chart = {
  positions: [
    { id: "lead", parent: null, actor: "Primary", kind: "human", title: "Lead", areas: ["areas"] },
    { id: "assistant", parent: "lead", actor: "Assistant", kind: "agent", areas: [] },
  ],
  links: [{
    from: "assistant", to: "lead", areas: ["areas"], actions: ["review"],
    exclusions: ["publish"], expiresAt: null,
  }],
};
const expected = { records: 3, metrics: 1, named: 1, gaps: 1, deferred: 1, positions: 2, links: 1 };

test("local rehearsal retains source identity, gaps, dormant areas, and rollback", () => {
  const rows = parseAreaMap(input);
  assert.equal(rows[0].recorded_metrics, "Rate, target 100%");
  const result = rehearseOrganization(rows, chart, expected);
  assert.deepEqual(result.counts, expected);
  assert.equal(result.rollback.verified, true);
  assert.equal(result.rollback.restoredRecords, 3);
  assert.equal(result.rollback.restoredDelegates, 1);
  assert.deepEqual(result.assignments.map(row => row.route), ["position", "legacy", "dormant"]);
});

test("rejects truncated input, duplicate area claims, cycles, gaps, and delegation expansion", () => {
  assert.throws(() => rehearseOrganization(parseAreaMap(input).slice(0, 2), chart, expected), /counts/);
  for (const [change, message] of [
    [chart => chart.positions[1].areas.push("areas"), /multiple positions/],
    [chart => chart.positions[0].parent = "assistant", /cycle/],
    [chart => chart.positions[0].areas.push("areas/gap"), /unmapped area/],
    [chart => chart.links[0].areas.push("areas/gap"), /scope/],
    [chart => chart.links[0].from = "lead", /scope/],
    [chart => delete chart.links[0].exclusions, /scope/],
  ]) {
    const proposal = structuredClone(chart);
    change(proposal);
    assert.throws(() => rehearseOrganization(parseAreaMap(input), proposal, expected), message);
  }
});

test("parses escaped quotes and multiline CSV fields and rejects malformed input", () => {
  assert.equal(parseAreaMap(columns + '\na,b,,c,Confirm mapping,"a ""quote""\nsecond line",d')[0].recorded_metrics, 'a "quote"\nsecond line');
  assert.throws(() => parseAreaMap(columns + '\na,b,,c,Confirm mapping,"unfinished'), /CSV/);
  assert.throws(() => parseAreaMap(columns + "\nshort,row"), /CSV/);
});

test("requires role-specific evidence whenever the legacy delegate occupies multiple positions", () => {
  const proposal = structuredClone(chart);
  proposal.positions.push({ ...proposal.positions[1], id: "other" });
  const counts = { ...expected, positions: 3 };
  assert.throws(() => rehearseOrganization(parseAreaMap(input), proposal, counts), /explicit source position/);
  proposal.delegatePositions = { areas: "assistant" };
  assert.equal(rehearseOrganization(parseAreaMap(input), proposal, counts).links[0].from, "assistant");
  proposal.links[0].from = "other";
  assert.throws(() => rehearseOrganization(parseAreaMap(input), proposal, counts), /explicit source position/);
});
