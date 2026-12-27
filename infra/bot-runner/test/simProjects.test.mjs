// What a finished project costs in the simulator (`sim/projects.mjs`): which project each model answer is put on, and
// that whole projects run from their plan to their closing on the real gateway's work list.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { seeded } from "../sim/clock.mjs";
import { Ledger, PROJECTS, REAL_PROJECTS, atShare, chainOf, projectCosts, projectWords, projectsOf } from "../sim/projects.mjs";
import { noUsage, totalOf } from "../sim/tokens.mjs";

const use = (output, requests = 1) => ({ ...noUsage(), output, requests });
const on = (project, stage = "build") => ({ project, stage });

test("a conversation about several pieces of work is shared evenly, and the share of no project stays out", () => {
  const ledger = new Ledger();
  ledger.place("turn", use(90), [on("a"), on("b", "plan"), { project: null, stage: null }]);
  ledger.place("helper", use(10), [on("a")]);
  ledger.place("helper", use(50), [null]);
  ledger.place("turn", use(50), []);
  assert.deepEqual([...ledger.placed].map(([name, parts]) => [name, [...parts].map(([part, each]) => [part, each.output])]), [["a", [["build turn", 30], ["build helper", 10]]], ["b", [["plan turn", 30]]]]);
  // A real list's project names may hold spaces, and never come out.
  ledger.place("helper", use(7), [on("a secret name")]);
  assert.deepEqual(projectsOf({ ledger }), []);
  assert.doesNotMatch(JSON.stringify(projectsOf({ ledger, projects: [{ name: "a", size: "S" }] })), /secret|name/);
  assert.deepEqual(projectsOf({ ledger, projects: [{ name: "a", size: "S", finishedAt: 1 }, { name: "c", size: "L" }] }).map(({ finished, used }) => [finished, used.length]), [[true, 2], [false, 0], [false, 2]]);
});

test("finished projects are priced by size, and what went on open ones and on none is told apart", () => {
  const project = (size, output, finished = true) => ({ size, finished, work: 10, used: [["build helper", use(output)], ["build turn", use(output)]] });
  const costs = projectCosts([project("S", 1e6), project("S", 3e6), project("L", 4e6, false), project(null, 1e6, false)], use(20e6));
  const { sizes, all, usual, stages, share } = costs;
  // 9.6 dollars for the work of 30 answers, however few were given, finished or not.
  assert.ok(Math.abs(usual - 0.32 * REAL_PROJECTS.counted.average) < 1e-6);
  assert.match(projectWords(costs).join("\n"), /1 did not finish in time/);
  assert.deepEqual([sizes.S.started, sizes.S.finished, sizes.S.usd, sizes.S.helperUsd, sizes.S.answers, sizes.S.tokens], [2, 2, 2.4, 1.2, 1, 4e6]);
  assert.deepEqual([sizes.L.started, sizes.L.finished, all.finished], [1, 0, 2]);
  assert.ok(Math.abs(stages.build - 2.4) < 1e-9);
  assert.deepEqual(Object.values(share).map((each) => Math.round(each * 100)), [40, 50, 10]);
  assert.match(projectWords(costs).join("\n"), /Large .*: none finished\. 0 of 1/);
  assert.match(projectWords(costs, { usual: usual * 2 }).join("\n"), /\(was \$[\d.]+, -50%\)/);
  assert.doesNotMatch(projectWords(projectCosts([], noUsage())).join("\n"), /NaN/);
  assert.match(projectWords(projectCosts([], use(1))).join("\n"), /None finished[^]*100% on no project/);
});

test("a project's asks add up to its answers, plan first and close last, and the spread gives back the counted one", () => {
  const asks = chainOf(seeded(1), 1000);
  assert.ok(Math.abs(asks.reduce((sum, { requests }) => sum + requests, 0) - 1000) <= 3);
  const stages = asks.map(({ stage }) => stage);
  assert.ok(stages.lastIndexOf("plan") < stages.indexOf("review") && stages.lastIndexOf("review") < stages.indexOf("close"));
  const { answers } = PROJECTS.sizes.M;
  assert.deepEqual([0.1, 0.5, 0.9].map((share) => Math.round(atShare(answers, share))), [answers[0], answers[2], answers[4]]);
  // Over all sizes the average is the one of the real projects that were kept back, within a tenth.
  const mean = Object.values(PROJECTS.sizes).reduce((sum, { share, answers: points }) => sum + share * Array.from({ length: 100 }, (_, i) => atShare(points, (i + 0.5) / 100)).reduce((all, each) => all + each / 100, 0), 0);
  assert.ok(Math.abs(mean / REAL_PROJECTS.heldBack.average - 1) < 0.1, `${mean}`);
});

const run = (...args) => promisify(execFile)(process.execPath, ["--no-warnings", fileURLToPath(new URL("../sim/run.mjs", import.meta.url)), ...args], { maxBuffer: 64e6 });
const ORCHESTRATOR = fileURLToPath(new URL("../sim/exampleOrchestrator.mjs", import.meta.url));

/** The finished projects of a one-day result: the helpers' answers they took, and the ones they were made of. */
const doneIn = ({ days: [{ projects }] }) => projects.filter(({ finished }) => finished).map(({ planned, used }) => ({ planned, answers: used.filter(([part]) => part.endsWith(" helper")).reduce((sum, [, each]) => sum + each.requests, 0) }));

test("whole projects finish among the other asks, with helpers and main chats on them, and never more than was used", async () => {
  const day = async (...args) => JSON.parse((await run("--real", "--project-cost", "--hours", "4", "--load", "0.5", "--seed", "1", "--alone", "--json", ...args)).stdout);
  const [orchestrated, boxed, lean] = await Promise.all([day("--orchestrator", ORCHESTRATOR), day(), day("--orchestrator", ORCHESTRATOR, "--tokens", "helper.skips=0.5")]);
  // Helpers that need no model for half their work make a project cheaper, though it is the same work.
  assert.ok(lean.projects.usual < orchestrated.projects.usual * 0.85, `${lean.projects.usual} beside ${orchestrated.projects.usual}`);
  for (const [{ projects, days, tokens }, chat] of [[orchestrated, "turn"], [boxed, "wake"]]) {
    assert.ok(projects.all.finished > 0);
    for (const share of Object.values(projects.share)) assert.ok(share > 0 && share < 1);
    const used = days[0].projects.flatMap((each) => each.used);
    assert.deepEqual(new Set(used.map(([part]) => part.split(" ")[1])), new Set(["helper", chat]));
    assert.ok(used.reduce((sum, [, each]) => sum + totalOf(each), 0) < totalOf(tokens.all));
  }
  // Finished means every one of its asks was done: its helpers gave the answers it was made of.
  const whole = doneIn(orchestrated), [answers, planned] = ["answers", "planned"].map((key) => whole.reduce((sum, each) => sum + each[key], 0));
  assert.ok(whole.length > 0 && Math.abs(answers / planned - 1) < 0.05, `${answers} answers of ${planned}`);
  assert.deepEqual(new Set(Object.keys(orchestrated.projects.stages)), new Set(Object.keys(PROJECTS.stages)));
});

test("days shared out to other processes hold projects too, and two sides are compared", async () => {
  const flags = ["--real", "--project-cost", "--hours", "3", "--load", "0.6", "--days", "2", "--orchestrator", ORCHESTRATOR];
  const [apart, words] = await Promise.all([run(...flags, "--alone", "--json"), run(...flags)]);
  const { projects, days } = JSON.parse(apart.stdout);
  assert.ok(days.some((each) => each.projects.length > 1) && projects.usual > 0);
  assert.match(words.stdout, /To compare runs: \$[\d.]+ for .* helper answers {2}\(was \$/);
});

test("--project-cost needs --real", async () => {
  await assert.rejects(run("--project-cost"), (error) => error.code === 2 && /not asked for/.test(error.stderr));
});
