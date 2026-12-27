// What a finished project costs in the simulator (`sim/projects.mjs`): which project each model answer is put on, and
// that whole projects run from their plan to their closing on the real gateway's work list.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { CHAINS, Ledger, projectCosts, projectWords, projectsOf, stagesOf } from "../sim/projects.mjs";
import { noUsage, totalOf } from "../sim/tokens.mjs";

const use = (output, requests = 1) => ({ ...noUsage(), output, requests });
const on = (project, stage = "build") => ({ project, stage });

test("a conversation about several pieces of work is shared evenly, and the share of no project stays out", () => {
  const ledger = new Ledger();
  ledger.place("turn", use(90), [on("a"), on("b", "plan"), { project: null, stage: null }]);
  ledger.place("helper", use(10), [on("a")]);
  ledger.place("helper", use(50), [null]);
  ledger.place("turn", use(50), []);
  assert.deepEqual([...ledger.placed].map(([name, each]) => [name, each.output]), [["a build turn", 30], ["b plan turn", 30], ["a build helper", 10]]);
  // One project's name may begin another's.
  ledger.place("helper", use(7), [on("a2")]);
  assert.deepEqual(projectsOf({ ledger, projects: [{ name: "a", size: "S", finishedAt: 1 }, { name: "c", size: "L" }] }).map(({ finished, used }) => [finished, used.length]), [[true, 2], [false, 0]]);
});

test("finished projects are priced by size, and what went on unfinished ones and on none is told apart", () => {
  const project = (size, output, finished = true) => ({ size, finished, used: [["build helper", use(output)]] });
  const costs = projectCosts([project("S", 1e6), project("S", 3e6), project("L", 4e6, false)], use(20e6));
  assert.deepEqual(costs.sizes.S, { started: 2, finished: 2, usd: 1.2, tokens: 2e6, requests: 1 });
  assert.equal(costs.sizes.L.finished, 0);
  assert.ok(Math.abs(costs.direct - 1.2) < 1e-9 && Math.abs(costs.withShared - 6) < 1e-9);
  assert.deepEqual(Object.values(costs.share).map((share) => Math.round(share * 100)), [20, 20, 60]);
  assert.match(projectWords(costs).join("\n"), /Large: none finished, 0 of 1/);
  assert.match(projectWords(projectCosts([], use(1))).join("\n"), /100% on no project/);
});

test("a project's asks follow its size", () => {
  assert.deepEqual(stagesOf("S"), [...CHAINS.before, ...CHAINS.each, ...CHAINS.after]);
  assert.equal(stagesOf("L").filter((stage) => stage === "build").length, CHAINS.pulls.L);
});

const run = (...args) => promisify(execFile)(process.execPath, ["--no-warnings", fileURLToPath(new URL("../sim/run.mjs", import.meta.url)), ...args], { maxBuffer: 64e6 });
const ORCHESTRATOR = fileURLToPath(new URL("../sim/exampleOrchestrator.mjs", import.meta.url));

test("whole projects finish among the other asks, with helpers and main chats on them, and never more than was used", async () => {
  const day = async (...args) => JSON.parse((await run("--real", "--project-cost", "--hours", "4", "--load", "0.5", "--seed", "1", "--alone", "--json", ...args)).stdout);
  const [orchestrated, boxed] = await Promise.all([day("--orchestrator", ORCHESTRATOR), day()]);
  for (const { projects, days, tokens } of [orchestrated, boxed]) {
    assert.ok(projects.finished > 0);
    assert.ok(projects.share.finished > 0 && projects.share.shared > 0);
    const placed = days[0].projects.flatMap(({ used }) => used.map(([, each]) => totalOf(each))).reduce((sum, each) => sum + each, 0);
    assert.ok(placed > 0 && placed < totalOf(tokens.all));
  }
  assert.deepEqual(Object.keys(orchestrated.projects.kinds).sort(), ["helper", "turn"]);
  assert.deepEqual(Object.keys(boxed.projects.kinds).sort(), ["helper", "wake"]);
  assert.deepEqual(new Set(Object.keys(orchestrated.projects.stages)), new Set([...CHAINS.before, ...CHAINS.each, ...CHAINS.after]));
});

test("--project-cost needs --real", async () => {
  await assert.rejects(run("--project-cost"), (error) => error.code === 2 && /not asked for/.test(error.stderr));
});
