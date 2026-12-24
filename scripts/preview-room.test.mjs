/**
 * One new preview at a time: which runs take the place, that they hold it before they count, and that nothing else
 * can be held up by it. What GitHub does with the group itself (order, a failed run, a cancelled run) was checked on
 * GitHub; the simulation here checks the arithmetic on top of it. Every value is fake.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BUDGET_SLACK, NAMESPACE_LIMIT, PREVIEW_NAMESPACES, RESERVED_NAMESPACES, TEX_NAMESPACES, headroomFor, summarize } from "../packages/sandbox/src/namespaces.mjs";
import { parseJsonc } from "../packages/sandbox/src/config.mjs";
import { needsPlace, usesHost } from "./preview-room.mjs";

const WORKFLOWS = new URL("../.github/workflows/", import.meta.url);
const DEPLOY = readFileSync(new URL("deploy-preview.yml", WORKFLOWS), "utf8");
const PLACE = "preview-namespace-place";
const head = "a".repeat(40);
const repository = "Supa-Media/context";
const pullOf = (number, body = "") => ({ number, body, state: "open", head: { sha: head, repo: { full_name: repository } }, base: { repo: { full_name: repository } } });
const ns = (script, count) => Array.from({ length: count }, (_, i) => ({ script, class: `C${i}` }));
/** What a finished preview without Tex really makes: the gateway's classes and the emulators' one. */
const REAL = 12;
const finished = (n) => [...ns(`context-mcp-pr${n}`, REAL - 1), ...ns(`context-emulators-pr${n}`, 1)];
const OWN = { bindings: [{ type: "plain_text", name: "POOL_AUTH", text: "v1" }] };
const SHARED = { bindings: [{ type: "service", name: "PREVIEW_POOL", service: "context-preview-pool" }] };

const ask = (over = {}) => needsPlace({
  pull: pullOf(7), head, repository, pr: "7",
  read: async (name) => (name === "context-mcp-pr7" ? OWN : null),
  namespaces: async () => finished(7),
  ...over,
});

test("a new, recreated or half-made preview takes the place; a finished one never waits", async () => {
  assert.equal((await ask({ read: async () => null })).place, true, "new");
  assert.equal((await ask({ recreate: true })).place, true, "made again");
  assert.equal((await ask({ namespaces: async () => ns("context-emulators-pr7", 1) })).place, true, "half made");
  assert.equal((await ask()).place, false, "finished");
});

test("adding Tex to a finished preview takes the place", async () => {
  const pull = pullOf(7, "Tex ref: main");
  assert.equal((await ask({ pull })).place, true);
  assert.equal((await ask({ pull, namespaces: async () => [...finished(7), ...ns("context-agent-pr7", TEX_NAMESPACES)] })).place, false);
});

test("a finished preview from before BotStore never waits, in either older layout, until it adds Tex", async () => {
  const V1 = { bindings: [...OWN.bindings, { type: "plain_text", name: "PREVIEW_OBJECTS", text: "v1" }] };
  for (const [existing, gateway] of [[OWN, 10], [V1, 7]]) {
    const older = {
      read: async (name) => (name === "context-mcp-pr7" ? existing : null),
      namespaces: async () => [...ns("context-mcp-pr7", gateway), ...ns("context-emulators-pr7", 1)],
    };
    assert.deepEqual(await ask(older), { place: false, why: "it already has its namespaces" });
    assert.equal((await ask({ ...older, pull: pullOf(7, "Tex ref: main") })).place, true, "adding Tex");
    assert.equal((await ask({ ...older, recreate: true })).place, true, "made again");
  }
});

test("a preview on the shared host waits only when this commit cannot be shown to stay there", async () => {
  // This revision must be in main's history for the host to be trusted.
  const revision = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
  const host = { bindings: [{ type: "plain_text", name: "POOL_REVISION", text: revision },
    ...["REGISTRY", "LIVE_TICKET", "GMAIL_PUSH_MAILBOX", "SEARCH_QUALITY_KEY", "SEARCH_TEST_SET", "CREDIT_REST", "PRESENCE_ROOM", "EMULATORS"].map((name) => ({ name, type: "durable_object_namespace" }))] };
  const read = async (name) => ({ "context-mcp-pr7": SHARED, "context-preview-pool": host })[name] ?? null;
  const pull = pullOf(7, "Tex ref: main");
  const namespaces = async () => [...ns("context-mcp-pr7", 5), ...ns("context-agent-pr7", TEX_NAMESPACES)];
  const stays = () => ({ isolated: false, matched: [], reason: "UI only" });
  assert.equal((await ask({ pull, read, namespaces, classify: stays })).place, false);
  assert.equal((await ask({ pull, read, namespaces, classify: () => ({ isolated: true, matched: ["x"] }) })).place, true, "moves off the host");
  assert.equal((await ask({ pull, read, namespaces, classify: () => { throw new Error("no TypeScript"); } })).place, true);
  assert.equal(usesHost(SHARED), true);
  assert.equal(usesHost(OWN), false);
  assert.equal(usesHost(null), false);
});

test("any question left unanswered waits for a turn", async () => {
  const fails = async () => { throw new Error("HTTP 500"); };
  assert.equal((await ask({ read: fails })).place, true);
  assert.equal((await ask({ namespaces: fails })).place, true);
  assert.equal((await ask({ pull: {} })).place, true, "GitHub did not answer");
  assert.equal((await ask({ pull: { ...pullOf(7), state: "closed" } })).place, true);
});

test("the slack is what the budget exceeds a finished preview by, counted from the configs", () => {
  const toml = readFileSync(new URL("../apps/mcp/wrangler.toml", import.meta.url), "utf8");
  const preview = toml.split("[[env.preview.durable_objects.bindings]]").slice(1).map((part) => part.split(/^\[/m)[0]);
  const own = preview.filter((part) => !/^script_name/m.test(part)).length;
  const emulators = parseJsonc(readFileSync(new URL("../packages/emulators/wrangler.jsonc", import.meta.url), "utf8")).env.preview.durable_objects.bindings.length;
  assert.equal(own + emulators, REAL, "a class was added or removed: check PREVIEW_NAMESPACES and BUDGET_SLACK");
  assert.equal(PREVIEW_NAMESPACES - TEX_NAMESPACES - REAL, BUDGET_SLACK, "or every push to a finished preview would wait");
});

/** `namespaces.mjs check`, as the workflow runs it, against a fake Cloudflare holding `list`. */
function check(list, pr, env) {
  const fake = `globalThis.fetch = async () => new Response(${JSON.stringify(JSON.stringify({ success: true, result: list }))}, { status: 200 });`;
  return spawnSync(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(fake)}`, fileURLToPath(new URL("../packages/sandbox/src/namespaces.mjs", import.meta.url)), "check", String(pr)], {
    encoding: "utf8", env: { PATH: process.env.PATH, CLOUDFLARE_API_TOKEN: "fake", CLOUDFLARE_ACCOUNT_ID: "fake", PREVIEW_TEX: "no", ...env },
  });
}

test("the room check refuses a run that would add namespaces without the place", () => {
  const without = check([], 7, { PREVIEW_HOLDS_PLACE: "false" });
  assert.equal(without.status, 1);
  assert.match(without.stderr, /did not wait for its turn/);
  assert.equal(check([], 7, {}).status, 1, "no answer is not a place");
  assert.equal(check([], 7, { PREVIEW_HOLDS_PLACE: "true" }).status, 0);
  assert.equal(check(finished(7), 7, { PREVIEW_HOLDS_PLACE: "false" }).status, 0, "a finished preview redeploys without one");
  assert.equal(check(finished(7).slice(1), 7, { PREVIEW_HOLDS_PLACE: "false" }).status, 0, "so does one from before BotStore");
});

/** The deploy job's text, and one named step of it. */
const deployJob = DEPLOY.split(/^ {2}deploy:$/m)[1];
const at = (name) => {
  const index = deployJob.indexOf(`      - name: ${name}\n`);
  assert.ok(index > 0, name);
  return index;
};

/**
 * The deploy jobs run through the group the way GitHub documents `queue: max`: one at a time, in the order they
 * began waiting, the next starting when the one before ends for any reason. Returns each run's room check and the
 * highest count reached. With `hold` off, every run counts first and deploys after: the bug.
 */
function simulate(start, runs, { hold = true } = {}) {
  let list = [...start];
  let highest = list.length;
  const results = {};
  const count = (run) => { results[run.pr] = headroomFor(summarize(list), run.pr, { tex: false }).ok; };
  const deploy = (run) => {
    if (!results[run.pr]) return;
    // A failed or cancelled run stops after the emulators: one namespace.
    list = [...list, ...(run.ends === "success" ? finished(run.pr) : ns(`context-emulators-pr${run.pr}`, 1))];
    highest = Math.max(highest, list.length);
  };
  if (hold) for (const run of runs) { count(run); deploy(run); }
  else { runs.forEach(count); runs.forEach(deploy); }
  return { results, highest };
}

test("two runs at once: only the first gets room there is one of, and the reserve is never used", () => {
  const start = ns("context-mcp", NAMESPACE_LIMIT - 33);
  const runs = [{ pr: 1580, ends: "success" }, { pr: 1639, ends: "success" }];
  const before = simulate(start, runs, { hold: false });
  assert.deepEqual(before.results, { 1580: true, 1639: true }, "without a place both count the same 33 free");
  assert.ok(NAMESPACE_LIMIT - before.highest < RESERVED_NAMESPACES, "and the reserve is spent");
  const after = simulate(start, runs);
  assert.deepEqual(after.results, { 1580: true, 1639: false });
  assert.ok(NAMESPACE_LIMIT - after.highest >= RESERVED_NAMESPACES);
});

test("a failed or a cancelled run gives its room to the next", () => {
  const start = ns("context-mcp", NAMESPACE_LIMIT - 34);
  for (const ends of ["failure", "cancelled"]) {
    const { results, highest } = simulate(start, [{ pr: 1, ends }, { pr: 2, ends: "success" }]);
    assert.deepEqual(results, { 1: true, 2: true }, ends);
    assert.ok(NAMESPACE_LIMIT - highest >= RESERVED_NAMESPACES, ends);
  }
});

test("the deploy job holds the place for its whole length, and waiting runs are kept", () => {
  assert.match(deployJob, /\n {4}concurrency:\n {6}group: \$\{\{ needs\.resolve\.outputs\.place == 'true' && 'preview-namespace-place' \|\| format\('preview-no-place-\{0\}', github\.run_id\) \}\}\n {6}queue: max\n/);
  assert.match(DEPLOY, /\n {6}place: \$\{\{ steps\.place\.outputs\.place \}\}\n/);
  // Counted and deployed inside the job, in that order; the only delete before the count is of its own preview.
  assert.ok(at("Check there is room for this preview's Durable Objects") < at("Deploy the emulators"));
  assert.match(deployJob.slice(at("Check there is room for this preview's Durable Objects")).split("      - name: ")[1], /PREVIEW_HOLDS_PLACE: \$\{\{ needs\.resolve\.outputs\.place \}\}/);
});

test("a cancelled or failed run stops Tex's deploy before it gives the place up", () => {
  const step = deployJob.slice(at("Stop Tex's deploy if this one was cancelled or failed")).split("      - name: ")[1];
  assert.match(step, /if: \$\{\{ env\.PREVIEW_TEX == 'yes' && always\(\) && \(steps\.tex\.outcome == 'cancelled' \|\| steps\.tex\.outcome == 'failure' \|\| env\.PREVIEW_PENDING == 'true'\) \}\}/);
  assert.match(step, /tex-run\.mjs --stop --workflow deploy-agent-preview\.yml --key "\$GITHUB_RUN_ID-\$GITHUB_RUN_ATTEMPT"/);
  assert.match(deployJob.slice(at("Deploy the texting assistant from Tex's repository")).split("      - name: ")[1], /\n {8}id: tex\n/);
});

test("a pending run, whose Tex step ends as a success, also stops Tex's deploy before it cancels itself", () => {
  const tex = deployJob.slice(at("Deploy the texting assistant from Tex's repository")).split("      - name: ")[1];
  assert.match(tex, /if \[ "\$code" = "75" \]; then\n\s+echo "PREVIEW_PENDING=true" >> "\$GITHUB_ENV"[\s\S]*?\n\s+exit 0\n/);
  const stop = at("Stop Tex's deploy if this one was cancelled or failed");
  assert.match(deployJob.slice(stop).split("      - name: ")[1], /\n {8}if: .*env\.PREVIEW_PENDING == 'true'/);
  assert.ok(stop < at("Leave the preview pending while GitHub's rate limit resets"));
});

test("no other workflow, production's and staging's included, can wait for the place", () => {
  for (const file of readdirSync(WORKFLOWS).filter((name) => /\.ya?ml$/.test(name) && name !== "deploy-preview.yml")) {
    const text = readFileSync(new URL(file, WORKFLOWS), "utf8");
    assert.ok(!text.includes(PLACE) && !text.includes("preview-no-place"), file);
  }
  assert.equal(DEPLOY.split("\n").filter((line) => !/^\s*#/.test(line) && line.includes(PLACE)).length, 1);
});
