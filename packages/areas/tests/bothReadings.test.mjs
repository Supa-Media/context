// One set of made-up `about.md` notes, read by both sides: as the app draws an area (`rules/seat.js`) and as the gateway
// tells bots of it (`rules/gatewaySeat.js`). Each case names what they agree on, then every field where they differ, with
// both answers of today. A side that changes an answer fails here, and so does a new difference (SUPA-553).
import assert from "node:assert/strict";
import { test } from "node:test";
import { noteProperties } from "../../sdk/properties.js";
import areaLines from "../../shared/src/areaLines.cjs";
import { botOfSeat, firstMetricLineOf, metricLineOf, seatSays } from "../rules/gatewaySeat.js";
import { isArea, seatOf, statesSeat } from "../rules/seat.js";

const { metricOfLine } = areaLines;

const metric = (name, target = null, proposed = false) => ({ name, target, ...(proposed ? { proposed: true } : {}) });
const NOTHING = { owner: null, delegate: null, modes: [], metric: null, approvals: [], area: true };
/** What a folder with no seat lines is: an area in the Areas folder to the app, nothing to the gateway. */
const PLAIN = { area: [true, false] };

/** The lines, what both say, and where they differ: `field: [the app, the gateway]`. */
const CASES = {
  "every line": [`owner: "@nora"\ndelegate: Muse\nmodes: [Manager, Doer]\nmetrics: [PR time · target 2 days, Bugs · target 0]\napprovals: [Spending over $20]`,
    { owner: "@nora", delegate: "Muse", modes: ["Manager", "Doer"], metric: metric("PR time", "2 days"), approvals: ["Spending over $20"] }],
  "lists over several lines, the target after a comma": [`owner: "@nora"\nmetrics:\n  - PR time to ship, target 2 days\n  - Bugs · target 0\napprovals:\n  - One.\n  - Two, with a comma.`,
    { owner: "@nora", approvals: ["One.", "Two, with a comma."] }, { metric: [metric("PR time to ship", "2 days"), metric("PR time to ship, target 2 days")] }],
  "helper, the delegate's old name": [`owner: "@nora"\nhelper: Muse`, { owner: "@nora", delegate: "Muse" }],
  "helper and delegate": [`owner: "@nora"\ndelegate: Billy\nhelper: Muse`, { owner: "@nora", delegate: "Billy" }],
  "a bot's area with a delegate": [`owner: Muse\ndelegate: Billy`, { owner: "Muse" }, { delegate: ["Billy", null] }],
  "a delegate and no owner": [`delegate: Billy`, {}, { delegate: ["Billy", null] }],
  "a person as delegate": [`owner: "@nora"\ndelegate: "@wren"`, { owner: "@nora", delegate: "@wren" }],
  "an owner with no @": [`owner: nora`, { owner: "nora" }],
  "two owners": [`owner: ["@nora", "@wren"]`, { owner: "@nora" }],
  "an empty owner": [`owner: ""`, {}],
  "a number for an owner": [`owner: 5`, { owner: "5" }],
  "modes as words": [`modes: doer, manager`, { modes: ["Manager", "Doer"] }],
  "a mode there isn't": [`modes: [Boss, visionary]`, { modes: ["Visionary"] }],
  "modes over several lines": [`modes:\n  - doer\n  - Manager`, { modes: ["Manager", "Doer"] }],
  "two modes in one item": [`modes: ["Manager, Doer"]`, {}],
  "a metric as words": [`metrics: Revenue, net · target over $5`, { metric: metric("Revenue, net", "over $5") }],
  "a comma in a list on one line, which cannot hold one": [`metrics: ["Revenue, target over $5"]`, { metric: metric('"Revenue') }],
  "metric: and target:": [`metric: Revenue\ntarget: over $5`, { metric: metric("Revenue", "over $5") }],
  "metric: with its own target": [`metric: Revenue · target over $5`, { metric: metric("Revenue", "over $5") }],
  "metric: with its own target, and target:": [`metric: Revenue · target over $5\ntarget: over $9`, {}, { metric: [metric("Revenue", "over $9"), metric("Revenue", "over $5 · target over $9")] }],
  "metric: and metrics:": [`metric: Revenue\ntarget: over $5\nmetrics: [Cost · target under $3, revenue · target 1]`, { metric: metric("Revenue", "over $5") }],
  "metric: with a target after a comma": [`metric: Revenue, target over $5`, {}, { metric: [metric("Revenue", "over $5"), metric("Revenue, target over $5")] }],
  "a proposed target": [`metrics: [Actives · proposed target 200]`, { metric: metric("Actives", "200", true) }],
  "a proposed target after a comma": [`metrics:\n  - Actives, proposed target 200`, {}, { metric: [metric("Actives", "200", true), metric("Actives, proposed target 200")] }],
  "two targets": [`metrics: ["Ship · target 3 · target 5"]`, { metric: metric("Ship", "3 · target 5") }],
  "no space after the dot": [`metrics: ["Ship ·target 3"]`, { metric: metric("Ship", "3") }],
  "the word target in a name": [`metrics: ["On target rate"]`, { metric: metric("On target rate") }],
  "target: alone": [`target: 5`, {}, PLAIN],
  "an empty metric:": [`metric: ""\nmetrics: [A]`, { metric: metric("A") }],
  "no metrics": [`metrics: []`, {}],
  "a blank first metric": [`metrics: ["", "A · target 2"]`, { metric: metric("A", "2") }],
  "two under metric:": [`metric: [A, B]`, { metric: metric("A") }],
  "a target that says nothing": [`metrics: ["A · target"]`, { metric: metric("A · target") }],
  "capitals": [`metrics: ["A · Target 5"]`, { metric: metric("A", "5") }],
  "approvals as words": [`approvals: Ask first, always.`, { approvals: ["Ask first, always."] }],
  "area: false beside an owner": [`area: false\nowner: "@nora"`, { owner: "@nora" }, { area: [false, true] }],
  "area: no": [`area: no`, { area: false }],
  "area: yes": [`area: yes`, {}, PLAIN],
  "a position and nothing else": [`position: pos-1`, {}, PLAIN],
  "a quote that never closes": [`owner: "@nora\nmetrics: [A · target 2`, { owner: '"@nora', metric: metric("[A", "2") }],
  "contributes: alone": [`contributes: Adds  Up`, {}, PLAIN],
};

const propertiesOf = (lines) => {
  const read = noteProperties(`---\n${lines}\n---\n# Example\n`) ?? {};
  return read.properties ?? read;
};

const app = (properties) => {
  const at = "areas/example";
  const notes = [{ path: `${at}/about.md`, properties }];
  const { owner, delegate, modes, metrics, approvals } = seatOf(at, "areas", notes);
  return { owner, delegate, modes, metric: metrics[0] ?? null, approvals, area: isArea(at, "areas", notes) };
};

const gateway = (properties) => {
  const { owner, delegate, modes, approvals } = seatSays(properties);
  return { owner, delegate, modes, metric: metricOfLine(metricLineOf(properties)), approvals, area: statesSeat(properties) };
};

for (const [name, [lines, both, differ = {}]] of Object.entries(CASES)) {
  test(name, () => {
    const side = (at) => ({ ...NOTHING, ...both, ...Object.fromEntries(Object.entries(differ).map(([field, answers]) => [field, answers[at]])) });
    assert.deepEqual(app(propertiesOf(lines)), side(0), "the app");
    assert.deepEqual(gateway(propertiesOf(lines)), side(1), "the gateway");
  });
}

test("no difference but the ones written down", () => {
  assert.equal(Object.keys(CASES).length, 41);
  assert.equal(Object.values(CASES).filter(([, , differ]) => differ !== undefined).length, 11);
});

test("a blank first metric in quotes: the seat says the next one, the area's context none", () => {
  const properties = { metrics: [" ", "A"] };
  assert.equal(metricLineOf(properties), "A");
  assert.equal(firstMetricLineOf(properties), null);
  assert.equal(firstMetricLineOf({ metric: "Revenue", target: "over $5" }), "Revenue · target over $5");
});

test("the bot an area sends its work to", () => {
  assert.equal(botOfSeat({ owner: "Muse", delegate: "Billy" }), "Muse");
  assert.equal(botOfSeat({ owner: "@nora", helper: "Billy" }), "Billy");
  for (const lines of [undefined, { delegate: "Billy" }, { owner: "Tex" }, { owner: "@nora", delegate: "@wren" }]) assert.equal(botOfSeat(lines), null);
});
