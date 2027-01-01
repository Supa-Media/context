/**
 * The organization simulator (Dev2, 2026-12-16: "how are we able to effectively simulate policies"). It runs a day
 * (or any span) of projects through the same code that routes real decisions: `decisionRoute` with the workspace's
 * own policy notes, `positionGraph` over its own positions, executive assistant powers from its own chart links
 * (`assistantWithPower`), and `replayStep` for the one resume each cleared step gets. Nothing here reads storage,
 * writes anything or touches the clock: the same input and seed always give the same day, so a fork that changes one
 * policy or moves one seat is compared with the day it came from, ask for ask.
 *
 * What stays a model, not code: how long each seat takes to answer (lognormal from its calibrated median and p90,
 * `calibrate.js`), how many it answers a day (its throughput, so a busy seat queues), people's waking hours, build
 * times by scope and the share of build runs killed. The steps follow the workspace's lifecycle template
 * (`projects/lifecycle.csv`): brief, fields, code, ux, qa, live; ux and qa are the builder's own subagents, so they
 * take minutes and wait on nobody.
 */
import { decisionRoute } from "../../approvals/decisionRoute.js";
import { replayStep } from "../../approvals/dependencyReplay.js";
import { positionGraph } from "../../seats/positionGraph.js";
import { parsePolicy } from "../../approvals/approvalPolicy.js";
import { assistantWithPower } from "../../seats/assistantPowers.js";

export const MIN = 60_000;
export const HOUR = 60 * MIN;
/** Build hours by scope, as the office's Simulation panel labels them. */
export const SCOPE_HOURS = Object.freeze({ S: 1, M: 3, L: 7 });
/** How a scope scales a calibrated build span (`options.build`), the middle scope being the ledger's median. */
export const SCOPE_FACTOR = Object.freeze({ S: 0.5, M: 1, L: 2 });
export const PRIORITIES = Object.freeze([0, 1, 2]);
export const STEPS = Object.freeze(["brief", "fields", "code", "ux", "qa", "live"]);
/** Asks one run takes at most, so a long span cannot hold a Worker's CPU. */
export const MAX_ASKS = 500;
const BOT_DEFAULT = Object.freeze({ medianMs: 20 * MIN, p90Ms: 2 * HOUR, perDay: 200, source: "default" });
const HUMAN_DEFAULT = Object.freeze({ medianMs: 3 * HOUR, p90Ms: 12 * HOUR, perDay: 40, source: "default" });
const Z90 = 1.2816;

/** A seeded generator (LCG), so a run and its fork draw the same numbers in the same order. */
export function rng(seed) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

/** Milliseconds a seat takes to answer, lognormal through its median and p90. */
export function sampleLatency(r, { medianMs, p90Ms }) {
  const sigma = Math.min(3, Math.max(0.1, Math.log(Math.max(p90Ms, medianMs * 1.05) / medianMs) / Z90));
  const z = Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  return medianMs * Math.exp(sigma * z);
}

/** Hour of day (0-24) at `at` in the people's zone. */
const hourAt = (at, zoneOffsetHours) => ((((at / HOUR + zoneOffsetHours) % 24) + 24) % 24);

function validate(input) {
  const { positions, links = [], policies = {}, calibration = {}, asks } = input ?? {};
  positionGraph(positions, links); // throws on a cycle or a malformed chart
  if (!Array.isArray(asks)) throw new TypeError("asks must be an array");
  if (asks.length > MAX_ASKS) throw new RangeError(`at most ${MAX_ASKS} asks a run`);
  for (const [area, markdown] of Object.entries(policies)) if (parsePolicy(markdown).area !== area) throw new Error(`Policy for ${area} names another area`);
  if (typeof calibration !== "object") throw new TypeError("calibration must be an object");
}

/**
 * Run `input` and answer what the office's Simulation mode shows. `input`:
 * - `positions`, `links`, `authorizedHumans` (area → position ids; left out, every person may decide): the chart;
 * - `policies`: area → the policy note's Markdown, as `organization/policies/<area>/routine_change.md` holds it;
 * - `calibration`: actor → `{medianMs, p90Ms, perDay}` (`calibrate.js`); a seat with none takes the defaults;
 * - `asks`: `[{id, at, area, scope: S|M|L, priority: 0-2, customerFacing}]`;
 * - `options`: `seed`, `start` (ms), `hours` (24), `builder` (position, "software-engineer"), `builderSlots` (3),
 *   `killRate` (0.15), `zoneOffsetHours` (-5), `awake` ([8, 23]), `approveRate` (0.95), `build`
 *   (`{medianHours, p90Hours}` from the project ledger, with `parkRate` the share of asks parked
 *   and `parkHours` the median wait before a parked one is picked up again (left out, it never ships);
 *   `dropRate` the share dropped outright, `calibrate.js` `buildFromLedger`; left out, `SCOPE_HOURS`).
 */
export function simulate(input) {
  validate(input);
  const { positions, links = [], policies = {}, calibration = {}, asks } = input;
  const o = { seed: 7, start: 0, hours: 24, builder: "software-engineer", builderSlots: 3, killRate: 0.15, zoneOffsetHours: -5, awake: [8, 23], approveRate: 0.95, parkRate: 0, dropRate: 0, ...input.options };
  const end = o.start + o.hours * HOUR;
  const r = rng(o.seed);
  const graph = positionGraph(positions, links);
  const seat = new Map(positions.map((p) => [p.id, p]));
  const humans = positions.filter((p) => p.kind === "human" && p.actor).map((p) => p.id);
  const authorized = (area) => input.authorizedHumans?.[area] ?? humans;
  const events = [];
  const emit = (at, type, fields) => { if (at <= end) events.push({ at, type, ...fields }); };
  const counts = { mail: 0, votes: 0, escalated: 0, humanAsks: 0, killed: 0 };
  const waits = new Map(); // actor → [ms]
  const freeAt = new Map(); // actor → when its queue frees
  const dispatched = [];

  const awake = (at) => { const h = hourAt(at, o.zoneOffsetHours); return h >= o.awake[0] && h < o.awake[1]; };
  const modelOf = (p) => ({ ...(p.kind === "human" ? HUMAN_DEFAULT : BOT_DEFAULT), ...calibration[p.actor] });

  /** When `p`'s holder answers something that reached it at `t`: its own latency, behind its queue. */
  function answer(p, t, why) {
    if (!p?.actor) return Infinity;
    const m = modelOf(p);
    const gap = (24 * HOUR) / Math.max(0.1, m.perDay);
    const start = Math.max(t, freeAt.get(p.actor) ?? -Infinity);
    let need = sampleLatency(r, m);
    let at = start;
    if (p.kind === "human") {
      // A person's clock runs only while they are awake: the time they take is counted in waking minutes.
      while (need > 0 && at < end + 7 * 24 * HOUR) { at += 5 * MIN; if (awake(at)) need -= 5 * MIN; }
      if (need > 0) at = Infinity;
    } else at = start + need;
    freeAt.set(p.actor, start + gap);
    counts.mail += 1;
    if (p.kind === "human") counts.humanAsks += 1;
    if (Number.isFinite(at)) waits.set(p.actor, [...(waits.get(p.actor) ?? []), at - t]);
    if (why) emit(t, "mail", { to: p.id, text: why });
    return at;
  }

  /** The person's own sign-off: their assistant under `personal` if the chart grants it, else the person. */
  function personal(p, t, why, now) {
    if (p.kind === "bot") return answer(p, t, why);
    const ea = assistantWithPower(positions, links, p.id, "personal", now);
    return answer(ea ?? p, t, ea ? `${why} (assistant for ${p.id})` : why);
  }

  /** A routine call under the area's policy, decided minute by minute by the real `decisionRoute`. */
  function routine(proj, t0) {
    const markdown = policies[proj.area];
    const owner = graph.ownerOf(proj.area);
    if (!markdown) return { at: personal(owner, t0, `Fields for ${proj.id}`, t0), how: "owner, no policy" };
    const policy = parsePolicy(markdown);
    const base = { workspace: "sim", project: proj.id, step: "fields", revision: "r1", policyRevision: "1", chartRevision: "1", area: proj.area, decision: policy.decision };
    const proposer = seat.get(o.builder)?.actor ?? "builder";
    emit(t0, "vote-open", { project: proj.id, area: proj.area, needed: policy.botApprovals, escalatesAt: t0 + policy.escalateAfterMs });
    const ballots = policy.eligiblePositions.map((id) => seat.get(id)).filter((p) => p?.kind === "bot" && p.actor)
      .map((p) => ({ p, at: answer(p, t0, `Vote on ${proj.id}`), outcome: r() < o.approveRate ? "approve" : "decline" }));
    const votes = [];
    // The route can only change when a ballot lands or the escalation deadline passes, so it is asked only then.
    const moments = [...new Set([t0, t0 + policy.escalateAfterMs, ...ballots.map((b) => b.at).filter(Number.isFinite)])]
      .filter((t) => t >= t0 && t <= t0 + 7 * 24 * HOUR).sort((a, b) => a - b);
    for (const t of moments) {
      for (const b of ballots) if (b.at <= t && !b.cast) { b.cast = true; votes.push({ ...base, position: b.p.id, actor: b.p.actor, outcome: b.outcome }); counts.votes += 1; emit(b.at, "vote", { from: b.p.id, project: proj.id, outcome: b.outcome }); }
      let route;
      try {
        route = decisionRoute({ ...base, positions, links, authorizedHumans: authorized(proj.area), proposer, openedAt: t0, now: t, votes, policyMarkdown: markdown });
      } catch (error) {
        return { at: Infinity, how: `policy refused: ${error.message}` };
      }
      if (route.status === "approved") { emit(t, "vote-close", { project: proj.id, how: route.reason }); return { at: t, how: route.reason }; }
      if (route.status === "blocked") return { at: Infinity, how: route.reason };
      if (route.status === "escalate") {
        counts.escalated += 1;
        const human = seat.get(route.nextHuman);
        const ea = assistantWithPower(positions, links, human.id, "routine", t);
        emit(t, "escalate", { project: proj.id, to: (ea ?? human).id, reason: route.reason });
        const at = answer(ea ?? human, t, `Escalated ${proj.id}: ${route.reason}`);
        emit(at, "vote-close", { project: proj.id, how: ea ? `${ea.id} for ${human.id}` : human.id });
        return { at, how: `escalated: ${route.reason}` };
      }
    }
    return { at: Infinity, how: "pending past a week" };
  }

  // The builder's slots, freed in time order; projects wait by priority, then arrival.
  const slots = Array.from({ length: Math.max(1, o.builderSlots) }, () => o.start);
  function build(proj, t) {
    slots.sort((a, b) => a - b);
    const begin = Math.max(t, slots[0]);
    // Calibrated builds draw from the span the ledger measured; without one, the scope's nominal hours.
    let hours = o.build ? (SCOPE_FACTOR[proj.scope] * sampleLatency(r, { medianMs: o.build.medianHours * HOUR, p90Ms: o.build.p90Hours * HOUR })) / HOUR : SCOPE_HOURS[proj.scope] * (0.8 + 0.4 * r());
    const killed = r() < o.killRate;
    if (killed) { hours += 80 / 60; counts.killed += 1; emit(begin + (hours * HOUR) / 2, "killed", { from: o.builder, project: proj.id }); }
    slots[0] = begin + hours * HOUR;
    emit(begin, "build", { from: o.builder, project: proj.id });
    return slots[0];
  }

  /** When `step` of `proj` clears, starting at `t`; `{at, how}`. */
  function clear(proj, step, t) {
    const owner = graph.ownerOf(proj.area);
    if (!owner) return { at: Infinity, how: `no position owns ${proj.area}` };
    if (step === "brief") return { at: personal(owner, t, `Brief for ${proj.id}`, t), how: owner.kind };
    if (step === "fields") return routine(proj, t);
    if (step === "code") return { at: build(proj, t), how: "build" };
    if (step === "ux" || step === "qa") return { at: t + (15 + r() * 25) * MIN, how: "builder's subagent" };
    // live: a customer-facing release waits on the area's person; otherwise the owner reads an hour of it.
    if (proj.customerFacing) {
      const human = graph.humanFor(proj.area, (p) => authorized(proj.area).includes(p.id));
      if (!human) return { at: Infinity, how: "no person may release" };
      emit(t, "text-human", { to: human.id, project: proj.id });
      return { at: answer(human, t, `Release ${proj.id}?`), how: "person released" };
    }
    return { at: answer(owner, t, `Deploy ${proj.id}`) + HOUR, how: "owner deployed" };
  }

  // Some asks are parked or dropped before they ship, at the ledger's rate; drawn first, so a fork parks the same ones.
  // With `parkHours`, a parked ask is picked up again after a lognormal wait of that median; without, it never ships.
  const state = asks.map((a) => {
    const u = r();
    const dropped = u < o.dropRate;
    const parked = !dropped && u < o.dropRate + o.parkRate;
    const back = parked && o.parkHours ? sampleLatency(r, { medianMs: o.parkHours * HOUR, p90Ms: o.parkHours * 3 * HOUR }) : 0;
    const stuck = dropped ? { step: "brief", why: "dropped" } : parked && !o.parkHours ? { step: "brief", why: "parked" } : null;
    return { ...a, step: 0, readyAt: a.at + back, shippedAt: null, stuck };
  });
  // Walk ready steps in time order, so queues fill the way they would.
  for (;;) {
    const open = state.filter((s) => s.shippedAt === null && !s.stuck && s.readyAt <= end);
    if (!open.length) break;
    open.sort((a, b) => a.readyAt - b.readyAt);
    let proj = open[0];
    if (STEPS[proj.step] === "code") {
      // The builder takes the most urgent project waiting when a slot frees, not the first to arrive.
      // Until then, other steps that come due first run first, so a project reaching the queue meanwhile is in it.
      const freeAt = Math.max(proj.readyAt, Math.min(...slots));
      const sooner = open.find((s) => STEPS[s.step] !== "code" && s.readyAt < freeAt);
      proj = sooner ?? open.filter((s) => STEPS[s.step] === "code" && s.readyAt <= freeAt).sort((a, b) => a.priority - b.priority || a.readyAt - b.readyAt)[0];
    }
    const step = STEPS[proj.step];
    if (proj.step === 0) emit(proj.at, "arrive", { project: proj.id, area: proj.area, scope: proj.scope, priority: proj.priority });
    const { at, how } = clear(proj, step, proj.readyAt);
    if (!Number.isFinite(at)) { proj.stuck = { step, why: how }; emit(proj.readyAt, "stuck", { project: proj.id, text: `${step}: ${how}` }); continue; }
    // The step's one gate clears: exactly one resume per step and revision, as live routing does.
    const dependencies = [{ id: `gate:${step}`, actor: "sim" }];
    const receipts = [{ workspace: "sim", project: proj.id, step, revision: "r1", id: `gate:${step}`, actor: "sim" }];
    const plan = replayStep({ workspace: "sim", project: proj.id, step, revision: "r1", owner: o.builder, dependencies, receipts, dispatched });
    if (!plan.resume) throw new Error(`step ${step} of ${proj.id} resumed twice`);
    dispatched.push(plan.resume.key);
    proj.step += 1;
    proj.readyAt = at;
    if (proj.step === STEPS.length) { proj.shippedAt = at; emit(at, "ship", { project: proj.id, how }); }
  }
  return summarize({ state, events, counts, waits, positions, o, end, calibration });
}

function summarize({ state, events, counts, waits, positions, o, end, calibration }) {
  const shipped = state.filter((s) => s.shippedAt !== null && s.shippedAt <= end);
  const arrived = state.filter((s) => s.at <= end);
  const grid = {};
  for (const scope of Object.keys(SCOPE_HOURS)) for (const p of PRIORITIES) grid[scope + p] = { shipped: 0, arrived: 0 };
  for (const s of arrived) if (grid[s.scope + s.priority]) grid[s.scope + s.priority].arrived += 1;
  for (const s of shipped) if (grid[s.scope + s.priority]) grid[s.scope + s.priority].shipped += 1;
  const hoursToShip = shipped.map((s) => (s.shippedAt - s.at) / HOUR).sort((a, b) => a - b);
  const median = (xs) => (xs.length ? xs[Math.floor(xs.length / 2)] : null);
  const seats = positions.filter((p) => p.actor).map((p) => {
    const w = [...(waits.get(p.actor) ?? [])].sort((a, b) => a - b);
    return { position: p.id, actor: p.actor, asked: w.length, medianWaitMs: median(w) === null ? null : Math.round(median(w)), source: calibration[p.actor]?.source ?? "default" };
  });
  return {
    seed: o.seed, start: o.start, hours: o.hours,
    shipped: shipped.length, arrived: arrived.length, ...counts,
    grid, medianHoursToShip: median(hoursToShip),
    projects: state.map((s) => ({ id: s.id, area: s.area, scope: s.scope, priority: s.priority, customerFacing: Boolean(s.customerFacing), arriveAt: s.at, shippedAt: s.shippedAt !== null && s.shippedAt <= end ? s.shippedAt : null, step: STEPS[Math.min(s.step, STEPS.length - 1)], stuck: s.stuck })),
    seats,
    events: events.sort((a, b) => a.at - b.at),
  };
}
