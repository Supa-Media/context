import assert from "node:assert/strict";
import { test } from "node:test";
import { HOUR, MIN, simulate, STEPS } from "../src/organization/orgSim/engine.js";
import { calibrateFromScorecards, calibrateFromWaits, CALIBRATED_DEFAULTS, buildFromLedger, demand, waitsFromMail } from "../src/organization/orgSim/calibrate.js";
import { applyChange, fit, forkDay, score, shipsIn } from "../src/organization/orgSim/backtest.js";
import { simulateOrganization } from "../src/organization/orgSim/action.js";

// A fictional organization: one person, one assistant, three bots, one builder.
const P = (id, parent, actor, kind, areas = []) => ({ id, parent, actor, kind, areas });
const positions = [
  P("lead", null, "ada", "human", ["company", "eng"]),
  P("assistant", "lead", "atlas", "bot"),
  P("ops", "lead", "orbit", "bot"),
  P("cto", "lead", "cipher", "bot"),
  P("builder", "cto", "forge", "bot"),
];
const policy = (area, eligible, n = 2) =>
  `---\narea: ${area}\ndecision: routine_change\nbot_approvals: ${n}\neligible_positions: [${eligible.join(", ")}]\nallow_proposer_vote: false\nescalate_after: 30m\n---\n\n# Routine\n`;
const policies = { company: policy("company", ["assistant", "ops", "cto"]), eng: policy("eng", ["cto", "ops", "assistant"]) };
const asks = demand({ seed: 3, start: 0, hours: 24, perDay: 12, areas: { company: 1, eng: 1 } });
const base = (extra = {}) => ({ positions, links: [], policies, calibration: {}, asks, options: { seed: 5, start: 0, hours: 72, builder: "builder", ...extra } });

test("the same input and seed give the same run", () => {
  assert.deepEqual(simulate(base()), simulate(base()));
  assert.notDeepEqual(simulate(base()).events, simulate(base({ seed: 6 })).events);
});

test("a run answers the office's Simulation panel: shipped by scope and priority, median, seats", () => {
  const r = simulate(base());
  assert.equal(r.arrived, 12);
  assert.ok(r.shipped > 0 && r.shipped <= r.arrived);
  assert.deepEqual(Object.keys(r.grid).sort(), ["L0", "L1", "L2", "M0", "M1", "M2", "S0", "S1", "S2"]);
  assert.equal(Object.values(r.grid).reduce((n, g) => n + g.shipped, 0), r.shipped);
  assert.equal(Object.values(r.grid).reduce((n, g) => n + g.arrived, 0), r.arrived);
  assert.ok(r.medianHoursToShip > 0);
  assert.ok(r.seats.some((s) => s.actor === "forge"));
  assert.ok(r.events.every((e, i) => i === 0 || r.events[i - 1].at <= e.at));
  for (const type of ["arrive", "vote-open", "vote", "vote-close", "build", "ship"]) assert.ok(r.events.some((e) => e.type === type), type);
  assert.equal(STEPS.length, 6);
});

test("routine calls go through the real decisionRoute: a quorum the chart cannot reach escalates to the person", () => {
  const healthy = simulate(base());
  // Two approvals from a pool where only one bot holds a seat: decisionRoute says impossible_quorum every time.
  const vacant = simulate({ ...base(), policies: { ...policies, eng: policy("eng", ["cto"], 2) } });
  const engProjects = asks.filter((a) => a.area === "eng").length;
  assert.ok(vacant.escalated >= engProjects, `${vacant.escalated} escalations for ${engProjects} eng asks`);
  assert.ok(vacant.events.some((e) => e.type === "escalate" && e.reason === "impossible_quorum" && e.to === "lead"));
  assert.ok(vacant.humanAsks > healthy.humanAsks);
});

test("a policy naming a position the chart lacks is refused, and its projects are stuck, not shipped", () => {
  const r = simulate({ ...base(), policies: { ...policies, eng: policy("eng", ["cto", "nobody"]) } });
  const eng = r.projects.filter((p) => p.area === "eng");
  assert.ok(eng.length > 0);
  for (const p of eng) assert.match(p.stuck?.why ?? "", /policy refused/);
  assert.ok(r.projects.some((p) => p.area === "company" && p.shippedAt !== null));
});

test("an assistant with the routine power settles an escalation for the person", () => {
  const link = { from: "assistant", to: "lead", areas: [], actions: [], exclusions: [], expiresAt: null, source: "chart", grantor: "ada", powers: ["routine"], grantedBy: "lead" };
  const withEa = simulate({ ...base(), links: [link], policies: { ...policies, eng: policy("eng", ["cto"], 2) } });
  assert.ok(withEa.events.some((e) => e.type === "escalate" && e.to === "assistant"));
});

test("calibrated seats answer at their measured times and a person only while awake", () => {
  const quick = simulate(base({ hours: 24 * 7 }));
  const calibrated = simulate({ ...base({ hours: 24 * 7 }), calibration: { cipher: { medianMs: 4 * HOUR, p90Ms: 8 * HOUR, perDay: 50 } } });
  const wait = (r) => r.seats.find((s) => s.actor === "cipher").medianWaitMs;
  assert.ok(wait(calibrated) > wait(quick), "a slower calibrated seat waits longer");
  assert.ok(wait(calibrated) > 2 * HOUR && wait(calibrated) < 8 * HOUR);
  // A person reached at midnight in their zone cannot answer before 8 AM.
  const night = simulate({ ...base({ zoneOffsetHours: 0 }), asks: [{ id: "n1", at: 0, area: "company", scope: "S", priority: 0, customerFacing: false }] });
  const brief = night.events.find((e) => e.type === "vote-open");
  assert.ok(brief.at >= 8 * HOUR, "the person's brief sign-off waits for morning");
});

test("the builder takes the most urgent waiting project when a slot frees", () => {
  // A person who answers in a minute at any hour, so all three reach the builder within minutes of each other.
  const quick = { ada: { medianMs: MIN, p90Ms: 1.1 * MIN, perDay: 1000 } };
  const lane = { ...policies, eng: policy("eng", ["cto", "ops"], 1) };
  const queue = [2, 1, 0].map((priority, i) => ({ id: `q${i}`, at: i * 30 * MIN, area: "eng", scope: "L", priority, customerFacing: false }));
  const r = simulate({ ...base({ builderSlots: 1, killRate: 0, awake: [0, 24], hours: 24 * 7 }), policies: lane, calibration: quick, asks: queue });
  const builds = r.events.filter((e) => e.type === "build").map((e) => e.project);
  assert.equal(builds[0], "q0", "the first to arrive takes the free slot");
  assert.deepEqual(builds.slice(1), ["q2", "q1"], "then priority 0 before priority 1");
});

test("dropped and parked asks: dropped never ship, parked come back later", () => {
  const dropped = simulate(base({ dropRate: 1 }));
  assert.equal(dropped.shipped, 0);
  assert.ok(dropped.projects.every((p) => p.stuck?.why === "dropped"));
  const parked = simulate(base({ parkRate: 1, parkHours: 24, hours: 24 * 14 }));
  assert.ok(parked.shipped > 0);
  assert.ok(parked.medianHoursToShip > simulate(base({ hours: 24 * 14 })).medianHoursToShip);
});

test("a fork with no change is the same day; a fork that vacates a voter changes it", () => {
  const same = forkDay(base(), {});
  assert.deepEqual(same.delta, { shipped: 0, medianHoursToShip: 0, escalated: 0, humanAsks: 0 });
  const moved = forkDay({ ...base(), policies: { ...policies, eng: policy("eng", ["cto", "ops"]) } }, { seats: [{ position: "ops", actor: null }] });
  assert.ok(moved.fork.events.some((e) => e.type === "escalate" && e.reason === "impossible_quorum"));
  assert.ok(!moved.base.events.some((e) => e.type === "escalate" && e.reason === "impossible_quorum"));
  assert.throws(() => applyChange(base(), { seats: [{ position: "ghost", actor: "x" }] }), /No position ghost/);
  assert.equal(applyChange(base(), { seats: [{ position: "ops", kind: "bot" }] }).positions.find((p) => p.id === "ops").actor, "orbit");
  const tighter = forkDay(base(), { policies: { company: policy("company", ["assistant", "ops", "cto"], 3) } });
  assert.ok(tighter.fork.escalated > tighter.base.escalated);
});

test("scorecards calibrate seats: 7 days first, 30 when 7 is thin, none under three answers", () => {
  const w = (days, answers, medianMs, p90Ms = medianMs * 4) => ({ days, answers, medianMs, p90Ms, answersPerDay: answers / days });
  const cal = calibrateFromScorecards([
    { bot: "forge", windows: [w(1, 1, 60_000), w(7, 20, 10 * MIN), w(30, 90, 20 * MIN)] },
    { bot: "orbit", windows: [w(7, 2, MIN), w(30, 12, 30 * MIN)] },
    { bot: "quiet", windows: [w(7, 1, MIN), w(30, 2, MIN)] },
  ]);
  assert.equal(cal.forge.medianMs, 10 * MIN);
  assert.equal(cal.forge.days, 7);
  assert.equal(cal.orbit.days, 30);
  assert.equal(cal.quiet, undefined);
  assert.equal(cal.forge.source, "scorecard");
});

test("mail pairs an ask with the asked bot's reply to it, and nobody else's", () => {
  const events = [
    { at: "2026-12-01T10:00:00.000Z", from: "ada", to: "forge" },
    { at: "2026-12-01T10:05:00.000Z", from: "orbit", to: "everyone", replyTo: "2026-12-01T10:00:00.000Z" },
    { at: "2026-12-01T10:20:00.000Z", from: "forge", to: "ada", replyTo: "2026-12-01T10:00:00.000Z" },
    { at: "2026-12-01T11:00:00.000Z", from: "ada", to: "everyone" },
    { at: "2026-12-01T12:00:00.000Z", from: "ada", to: "forge" },
  ];
  const asks = waitsFromMail(events);
  assert.equal(asks.length, 3); // ada→forge twice, and forge's reply is itself a line to ada
  assert.equal(asks[0].waitMs, 20 * MIN);
  assert.equal(asks.find((a) => a.at.endsWith("12:00:00.000Z")).waitMs, null);
  const cal = calibrateFromWaits([...asks, ...asks, ...asks], { days: 1 });
  assert.equal(cal.forge.medianMs, 20 * MIN);
  assert.equal(cal.forge.perDay, 6);
});

test("the ledger gives a build span; demand is seeded and ordered", () => {
  const b = buildFromLedger([0, 1, 2, 3].map((d) => ({ createdAt: 0, finishedAt: d * 24 * HOUR })));
  assert.equal(b.medianHours, 24);
  assert.equal(buildFromLedger([{ createdAt: 0, finishedAt: HOUR }]), null);
  const a = demand({ seed: 1, perDay: 10, hours: 48, areas: { x: 1 } });
  assert.equal(a.length, 20);
  assert.deepEqual(a, demand({ seed: 1, perDay: 10, hours: 48, areas: { x: 1 } }));
  assert.ok(a.every((x, i) => i === 0 || a[i - 1].at <= x.at));
  assert.throws(() => demand({ areas: {} }), /needs areas/);
  assert.equal(CALIBRATED_DEFAULTS.perDay, 5);
});

test("a backtest fit recovers the builder capacity that made the history", () => {
  const truth = { ...base({ builderSlots: 1, hours: 24 * 4, killRate: 0 }), asks: demand({ seed: 9, hours: 48, perDay: 20, areas: { company: 1, eng: 1 }, scopes: { L: 1 } }) };
  const from = 0;
  const to = 4 * 24 * HOUR;
  const history = simulate(truth);
  const actual = shipsIn(history, from, to);
  const best = fit({ ...truth, options: { ...truth.options, builderSlots: 8 } }, { grid: { builderSlots: [1, 8] }, from, to, actual, runs: 3 });
  assert.equal(best.options.builderSlots, 1);
  const s = score(truth, { from, to, actual: { ...actual, seatWaitsMs: { cipher: 10 * MIN } }, runs: 2 });
  assert.equal(s.runs, 2);
  assert.ok(Math.abs(s.shipped.error) < 0.5);
  assert.ok(s.seats.cipher.predictedMs > 0);
});

test("simulate reads the workspace's own policies and scorecards, and refuses nothing it cannot read", async () => {
  const notes = { "policies/company/routine_change.md": policies.company };
  const client = {
    state: async () => ({ home: "object" }),
    rows: {
      lookup: async ({ paths: [path] }) => ({
        accessVersion: 1,
        rows: [notes[path] ? { path, found: true, key: "notes/n1.md", body: { meta: { key: "notes/n1.md", etag: "e1" }, text: notes[path] } } : { path, found: false, absent: true }],
      }),
    },
    botsState: async () => ({ served: true, scorecards: [{ bot: "forge", windows: [{ days: 7, answers: 9, medianMs: 7 * MIN, p90Ms: 30 * MIN, answersPerDay: 3 }] }] }),
  };
  const ctx = { client, reader: { userId: "u1", scope: "team" }, args: { action: "simulate", seed: 4 }, now: Date.parse("2026-12-16T12:00:00Z") };
  const chart = { version: 0, record: { links: [], authorizedHumans: {} } };
  const r = await simulateOrganization(ctx, { chart, files: { positions } });
  assert.equal(r.simulated, true);
  assert.deepEqual(r.policies, ["company"]);
  assert.deepEqual(r.calibrated, ["forge"]);
  assert.equal(new Date(r.start).toISOString(), "2026-12-17T05:00:00.000Z");
  assert.ok(r.arrived > 0 && Array.isArray(r.events));
  const forked = await simulateOrganization({ ...ctx, args: { ...ctx.args, fork: { options: { builderSlots: 1 } } } }, { chart, files: { positions } });
  assert.ok(forked.base && forked.fork && forked.delta);
  assert.equal((await simulateOrganization(ctx, { chart, files: { positions: [] } })).simulated, false);
});
