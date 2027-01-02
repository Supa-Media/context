import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseJsonc, renderConfig } from "../packages/sandbox/src/config.mjs";
import { test } from "node:test";
import { gatewayNeedsTex, previewNamespacePlan, routerWithoutTex } from "./preview-do-route.mjs";
import { checkBPass } from "./preview-qa-github-call.mjs";

const head = "a".repeat(40);
const repository = "Supa-Media/context";
const pull = { number: 801, state: "open", head: { sha: head, repo: { full_name: repository } }, base: { repo: { full_name: repository } } };

test("the current deployment only admits isolated previews, including ordinary changes", () => {
  const route = previewNamespacePlan({ pull, head, repository, classification: { isolated: false, matched: [] } });
  assert.equal(route.mode, "isolated");
});

test("the namespace plan does not admit a stale preview build", () => {
  const route = previewNamespacePlan({ pull, head: "b".repeat(40), repository, classification: { isolated: true } });
  assert.equal(route.mode, "skip");
});

test("deploy-preview.yml routes the open pull request using main's checked-out revision", () => {
  const workflow = readFileSync(new URL("../.github/workflows/deploy-preview.yml", import.meta.url), "utf8");
  const planning = workflow.split("      - name: Plan Durable Object isolation\n")[1]?.split("      - name:")[0];
  assert.ok(planning, "expected the isolation plan in the trusted deploy job");
  assert.ok(planning.includes('gh api "repos/$GITHUB_REPOSITORY/pulls/$PR"'));
  assert.ok(planning.includes('node scripts/preview-do-route.mjs >> "$GITHUB_STEP_SUMMARY"'));
  assert.ok(workflow.indexOf("Install main's tools") < workflow.indexOf("Plan Durable Object isolation"));
  assert.ok(workflow.indexOf("Render the preview's wrangler configs") < workflow.indexOf("Plan Durable Object isolation"));
  assert.ok(workflow.indexOf("Plan Durable Object isolation") < workflow.indexOf("Check there is room"));
  assert.ok(planning.includes('git fetch --no-tags --quiet origin "$HEAD_SHA"'));
});

test("verified pool routes an unchanged fresh preview and budgets transitions safely", async () => {
  const { routeDeployment } = await import("./preview-do-route.mjs");
  const host = { bindings: [
    { type: "plain_text", name: "POOL_REVISION", text: head },
    ...["REGISTRY", "LIVE_TICKET", "GMAIL_PUSH_MAILBOX", "SEARCH_QUALITY_KEY", "SEARCH_TEST_SET", "CREDIT_REST", "PRESENCE_ROOM", "EMULATORS"]
      .map(name => ({ name, type: "durable_object_namespace" })),
  ] };
  const input = { pull, head, repository, host, existing: null, trustedRevision: head,
    classify: ({ deployedSha }) => ({ isolated: deployedSha !== head, matched: [], reason: "UI only" }) };
  assert.equal(routeDeployment(input).mode, "shared");
  assert.equal(routeDeployment({ ...input, host: null }).mode, "isolated");
  assert.equal(routeDeployment({ ...input, host: { bindings: [...host.bindings, { name: "SECRET" }] } }).mode, "isolated");
  assert.equal(routeDeployment({ ...input, existing: { bindings: [] } }).mode, "isolated");
  assert.equal(routeDeployment({ ...input, pull: { ...pull, state: "closed" } }).mode, "skip");
  const existing = { bindings: [{ name: "PREVIEW_POOL", type: "service", service: "context-preview-pool" }] };
  assert.equal(routeDeployment({ ...input, existing }).mode, "shared");
  const branch = { ...input, pull: { ...pull, body: "Tex ref: test/topic" } };
  assert.equal(routeDeployment(branch).mode, "isolated");
  assert.equal(routeDeployment({ ...branch, existing }).provision, true);
  assert.equal(routeDeployment({ ...input, pull: { ...pull, body: "Tex ref: main" } }).mode, "shared");
  const changed = routeDeployment({ ...input, existing, classify: () => ({ isolated: true, matched: ["schema"] }) });
  assert.equal(changed.mode, "isolated");
  assert.equal(changed.provision, true);
});

test("a namespace fallback cannot switch a new or converted preview to staging keys", async () => {
  const { useScopedAuth } = await import("./preview-do-route.mjs");
  const route = { mode: "isolated" };
  const marker = { name: "POOL_AUTH", type: "plain_text", text: "v1" };
  assert.equal(useScopedAuth({ existing: null, route }), true);
  assert.equal(useScopedAuth({ existing: { bindings: [marker] }, route }), true);
  assert.throws(() => useScopedAuth({ existing: { bindings: [] }, route }), /requires migration/);
  for (const bindings of [[marker, marker], [{ ...marker, text: "v2" }]]) {
    assert.throws(() => useScopedAuth({ existing: { bindings }, route }));
  }
  assert.throws(() => useScopedAuth({ existing: { bindings: [] }, route: { ...route, provision: true } }));
});

test("only scoped credentials reach a preview and old gateway secrets are scrubbed before code upload", () => {
  const workflow = readFileSync(new URL("../.github/workflows/deploy-preview.yml", import.meta.url), "utf8");
  assert.doesNotMatch(workflow, /secrets\.(GATEWAY_SECRET|AGENT_WORKER_SECRET|JWT_PRIVATE_KEY|STORAGE_SECRET_ENCRYPTION_KEY|TRANSCRIBE_WORKER_SECRET|AI_GATEWAY_TOKEN|GOOGLE_OAUTH_CLIENT_SECRET|SLACK_CLIENT_SECRET|PLUGIN_EGRESS_SECRET)\b/);
  const prepare = workflow.indexOf("node packages/sandbox/src/gateway-credentials.mjs");
  assert.ok(prepare > 0 && prepare < workflow.indexOf("pnpm --dir apps/mcp exec wrangler deploy"));
  assert.ok(workflow.includes("env.PREVIEW_FORCE_GATEWAY == 'yes'"));
});

test("adding Tex to a preview that went up without it redeploys the gateway", () => {
  const alone = { bindings: [{ name: "PRESENCE", type: "durable_object_namespace" }] };
  const joined = { bindings: [...alone.bindings, { name: "TEXTING", type: "service" }] };
  assert.equal(gatewayNeedsTex({ body: "Tex ref: main", existing: alone }), true);
  assert.equal(gatewayNeedsTex({ body: "Tex ref: main", existing: joined }), false);
  assert.equal(gatewayNeedsTex({ body: "Follows: none", existing: alone }), false);
  assert.equal(gatewayNeedsTex({ body: "Tex ref: main", existing: null }), false);
});

const repoFile = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("a preview without Tex has a router that binds no Tex Worker, and keeps everything else", () => {
  const router = renderConfig(repoFile("infra/router/wrangler.jsonc"), { pr: 42, subdomain: "example-sub" });
  const before = parseJsonc(router);
  const after = parseJsonc(routerWithoutTex(router, "42"));
  assert.doesNotMatch(JSON.stringify(after.env.preview), /context-agent/);
  before.env.preview.services = [{ binding: "GATEWAY", service: "context-mcp-pr42" }];
  assert.deepEqual(after, before);
  assert.throws(() => routerWithoutTex(router, "7"), /bind its Tex Worker/);
});

// The gateway has its form without Tex in packages/sandbox/src/bootstrap.mjs, the router here. A third config that
// binds the preview's Tex Worker would fail every preview without Tex, as the router's did (run 50976387322).
test("only the gateway and the router bind a preview's Tex Worker", () => {
  const files = execFileSync("git", ["ls-files", "*wrangler*.toml", "*wrangler*.jsonc"], { cwd: new URL("..", import.meta.url), encoding: "utf8" });
  const naming = files.split("\n").filter(Boolean).filter((path) => repoFile(path).includes("context-agent-__PREVIEW__"));
  assert.deepEqual(naming.sort(), ["apps/mcp/wrangler.toml", "infra/router/wrangler.jsonc"]);
});

test("a preview keeps its object classes in the newest layout its build has, and never changes layout", async () => {
  const { deployedObjects, sharedObjectsPlan } = await import("./preview-do-route.mjs");
  const exporting = (...names) => `var x = 1;\nexport {\n${names.map((name) => `  ${name},\n`).join("")}  index_default as default\n};\n`;
  const bundle = exporting("WorkspaceStore", "PreviewObjects", "PreviewAllObjects");
  const four = exporting("WorkspaceStore", "PreviewObjects");
  const older = exporting("WorkspaceStore");
  const scoped = { name: "POOL_AUTH", type: "plain_text", text: "v1" };
  const on = (text) => ({ bindings: [scoped, { name: "PREVIEW_OBJECTS", type: "plain_text", text }] });
  const dedicated = { bindings: [scoped, { name: "WORKSPACE_STORE", type: "durable_object_namespace", class_name: "WorkspaceStore" }] };

  assert.equal(sharedObjectsPlan({ existing: null, bundle }), "v2");
  assert.equal(sharedObjectsPlan({ existing: null, bundle: four }), "v1", "a branch cut before the second layout");
  assert.equal(sharedObjectsPlan({ existing: null, bundle: older }), null, "a branch cut before either");
  assert.equal(sharedObjectsPlan({ existing: null, bundle: "" }), null);
  assert.equal(sharedObjectsPlan({ existing: null, bundle, off: true }), null, "the switch leaves a fresh preview a namespace per class");
  // A gateway whose classes exist never has its bindings moved off them: its notes would be stranded.
  assert.equal(sharedObjectsPlan({ existing: dedicated, bundle }), null);
  // A gateway already on a layout stays on it, whatever the switch says, and is never deployed without its class.
  for (const version of ["v1", "v2"]) {
    assert.equal(sharedObjectsPlan({ existing: on(version), bundle }), version);
    assert.equal(sharedObjectsPlan({ existing: on(version), bundle, off: true }), version);
    assert.throws(() => sharedObjectsPlan({ existing: on(version), bundle: older }), /Merge main into the branch/);
  }
  assert.throws(() => sharedObjectsPlan({ existing: on("v2"), bundle: four }), /Merge main into the branch/);
  assert.equal(deployedObjects(null), null);
  assert.equal(deployedObjects(dedicated), null);
  for (const forged of [on("v3"), on("constructor"), { bindings: [{ name: "PREVIEW_OBJECTS", type: "secret_text" }] }, { bindings: [...on("v1").bindings, ...on("v2").bindings] }]) {
    assert.throws(() => sharedObjectsPlan({ existing: forged, bundle }), /Invalid preview shared-object marker/);
  }
});

test("the plan reads the staged build and the switch, and the budget reads the plan", () => {
  const workflow = readFileSync(new URL("../.github/workflows/deploy-preview.yml", import.meta.url), "utf8");
  const planning = workflow.split("      - name: Plan Durable Object isolation\n")[1]?.split("      - name:")[0];
  assert.ok(planning.includes("SHARED_OBJECTS_SWITCH: ${{ vars.PREVIEW_SHARED_OBJECTS }}"));
  assert.ok(workflow.indexOf("Stage the keyless build") < workflow.indexOf("Plan Durable Object isolation"));
  const route = readFileSync(new URL("./preview-do-route.mjs", import.meta.url), "utf8");
  assert.ok(route.includes('readFileSync("apps/mcp/.preview-build/index.js", "utf8")'));
  // After the pool's transforms, so the one migration keeps its place whichever of them ran.
  assert.ok(route.indexOf("provisionLocal(readFileSync(file") < route.indexOf("sharedObjectsConfig(readFileSync(file"));
  assert.ok(route.indexOf('POOL_AUTH = "v1"') < route.indexOf("sharedObjectsConfig(readFileSync(file"));
  assert.ok(route.includes('"PREVIEW_SHARED_OBJECTS=" + (objects ?? "no")'));
  // The second layout is planned before the shared host's transform, which it replaces.
  assert.ok(route.indexOf('objects === "v2" ?') < route.indexOf("poolConfig(readFileSync(file"));
  const budget = readFileSync(new URL("../packages/sandbox/src/namespaces.mjs", import.meta.url), "utf8");
  assert.ok(budget.includes("objects: env.PREVIEW_SHARED_OBJECTS"));
});

/** Runs the plan as the workflow does, with the pull request on stdin. Any network call fails the run. */
function runPlan(answer) {
  const dir = mkdtempSync(join(tmpdir(), "preview-do-route-"));
  try {
    const envFile = join(dir, "github_env");
    writeFileSync(envFile, "");
    const offline = "data:text/javascript," + encodeURIComponent('globalThis.fetch = async () => { throw new Error("network reached"); };');
    const run = spawnSync(process.execPath, ["--import", offline, fileURLToPath(new URL("./preview-do-route.mjs", import.meta.url))], {
      input: JSON.stringify(answer), encoding: "utf8",
      env: { PATH: process.env.PATH, GITHUB_ENV: envFile, GITHUB_REPOSITORY: repository, HEAD_SHA: head, PR: "801" },
    });
    return { status: run.status, stdout: run.stdout, stderr: run.stderr, env: readFileSync(envFile, "utf8") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a pull request that closed before the plan ends the run green and plans nothing (SUPA-433)", () => {
  const run = runPlan({ ...pull, state: "closed" });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.env, "PREVIEW_PR_CLOSED=true\n");
  assert.match(run.stdout, /#801 closed/);
});

test("only a closed pull request ends the plan green: every other mismatch stays red", () => {
  const other = { sha: head, repo: { full_name: "someone/else" } };
  for (const [name, answer] of Object.entries({
    // A green run is a base for the next deploy's plan (scripts/deploy-plan.mjs), so a superseded one must not be green.
    "moved to a newer commit": { ...pull, head: { ...pull.head, sha: "b".repeat(40) } },
    "another pull request": { ...pull, number: 802, state: "closed" },
    "a foreign head": { ...pull, head: other },
    "a foreign base": { ...pull, state: "closed", base: other },
    "no state": { ...pull, state: undefined },
    "an error answer": { message: "API rate limit exceeded" },
  })) {
    const run = runPlan(answer);
    assert.notEqual(run.status, 0, name);
    assert.match(run.stderr, /Preview head changed/, name);
    assert.equal(run.env, "", name);
  }
  // An open pull request at this commit goes on to read Cloudflare.
  const open = runPlan(pull);
  assert.notEqual(open.status, 0);
  assert.match(open.stderr, /network reached/);
  assert.doesNotMatch(open.env, /PREVIEW_PR_CLOSED/);
});

test("every step after the plan skips once the pull request closed, except the cleanup and the report", () => {
  const workflow = readFileSync(new URL("../.github/workflows/deploy-preview.yml", import.meta.url), "utf8");
  // Only the deploy job\x27s own steps: later jobs in the same workflow do not follow its plan step.
  const deploy = workflow.split("      - name: Plan Durable Object isolation\n")[1].split(/\n {2}[A-Za-z0-9_-]+:\n/)[0];
  const steps = deploy.split(/\n {6}- (?=name: |uses: )/).slice(1);
  const unguarded = steps.filter((step) => !/^ {8}if: \$\{\{ .*env\.PREVIEW_PR_CLOSED != 'true'.* \}\}$/m.test(step))
    .map((step) => step.split("\n")[0].replace("name: ", ""));
  assert.deepEqual(unguarded, [
    "Stop Tex's deploy if this one was cancelled or failed",
    "Leave the preview pending while GitHub's rate limit resets",
    "Delete the preview if its pull request closed while it deployed",
    "Write the preview report",
  ]);
});

/** Runs the deploy's own cleanup step with a `gh` that answers `state` and a `node` that only records its arguments. */
function runDeleteStep(state, closedFlag) {
  const workflow = readFileSync(new URL("../.github/workflows/deploy-preview.yml", import.meta.url), "utf8");
  const step = workflow.split("      - name: Delete the preview if its pull request closed while it deployed\n")[1].split(/\n {6}(?:- |#)/)[0];
  const script = step.split("        run: |\n")[1].replace(/^ {10}/gm, "");
  const dir = mkdtempSync(join(tmpdir(), "preview-delete-step-"));
  try {
    const calls = join(dir, "calls");
    const envFile = join(dir, "github_env");
    writeFileSync(calls, "");
    writeFileSync(envFile, "");
    writeFileSync(join(dir, "gh"), state === null ? "#!/bin/sh\nexit 1\n" : `#!/bin/sh\necho ${state}\n`);
    writeFileSync(join(dir, "node"), `#!/bin/sh\necho "$@" >> "${calls}"\n`);
    for (const name of ["gh", "node"]) chmodSync(join(dir, name), 0o755);
    const run = spawnSync("bash", ["-c", script], {
      encoding: "utf8",
      env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_ENV: envFile, GITHUB_REPOSITORY: repository, PR: "801", ...(closedFlag ? { PREVIEW_PR_CLOSED: "true" } : {}) },
    });
    return { status: run.status, output: run.stdout + run.stderr, calls: readFileSync(calls, "utf8"), env: readFileSync(envFile, "utf8") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a pull request reopened after its deploy stopped ends red, so the next plan does not count it as deployed", () => {
  const reopened = runDeleteStep("open", true);
  assert.equal(reopened.status, 1, reopened.output);
  assert.match(reopened.output, /reopened/);
  assert.match(reopened.output, /push/i);
  assert.equal(reopened.calls, "");
  // The report reads this, so it does not say the kept preview was deleted.
  assert.equal(reopened.env, "PREVIEW_PR_REOPENED=true\n");
  const workflow = readFileSync(new URL("../.github/workflows/deploy-preview.yml", import.meta.url), "utf8");
  const report = workflow.split("      - name: Write the preview report\n")[1];
  assert.match(report, /if \[ "\$\{PREVIEW_PR_REOPENED:-\}" = "true" \]; then\n.*was then reopened.*\n\s+elif \[ "\$\{PREVIEW_PR_CLOSED:-\}" = "true" \]/);
});

test("the cleanup step keeps an open pull request's preview and deletes a closed one's", () => {
  const open = runDeleteStep("open", false);
  assert.equal(open.status, 0, open.output);
  assert.equal(open.calls, "");
  for (const flag of [true, false]) {
    const closed = runDeleteStep("closed", flag);
    assert.equal(closed.status, 0, closed.output);
    assert.equal(closed.calls, "packages/sandbox/src/cleanup.mjs delete 801\n");
  }
  // GitHub not answering deletes nothing and stays red.
  const unknown = runDeleteStep(null, true);
  assert.notEqual(unknown.status, 0);
  assert.equal(unknown.calls, "");
});

const qaRead = (body, overrides = {}) => ({ status: 200, standin: "present", body, ...overrides });
const qa404 = { status: 404, standin: null, body: { error: "no such emulator", emulators: ["google", "resend"] } };

test("check B on N fails when the QA route is unreachable (four 404s are not a cached log)", () => {
  assert.equal(checkBPass("N", { first: qa404, second: qa404, control1: qa404, control2: qa404 }), false);
});

test("check B on N needs HTTP 200 and the stand-in header on every read", () => {
  const same = { entry: 1 };
  assert.equal(checkBPass("N", { first: qaRead(same), second: qaRead(same), control1: qaRead(same), control2: qaRead(same) }), true);
  assert.equal(checkBPass("N", { first: qaRead(same, { status: 500 }), second: qaRead(same), control1: qaRead(same), control2: qaRead(same) }), false);
  assert.equal(checkBPass("N", { first: qaRead(same), second: qaRead(same), control1: qaRead(same, { standin: null }), control2: qaRead(same) }), false);
  assert.equal(checkBPass("N", { first: qaRead({ entry: 1 }), second: qaRead({ entry: 2 }), control1: qaRead(same), control2: qaRead(same) }), false);
});

test("check B on P needs two different log bodies, one control body, and the stand-in on all reads", () => {
  const control = { entry: 3 };
  assert.equal(checkBPass("P", {
    first: qaRead({ entry: 1 }), second: qaRead({ entry: 2 }), control1: qaRead(control), control2: qaRead(control),
  }), true);
  assert.equal(checkBPass("P", {
    first: qaRead(control), second: qaRead(control), control1: qaRead(control), control2: qaRead(control),
  }), false);
  assert.equal(checkBPass("P", {
    first: qaRead({ entry: 1 }), second: qaRead({ entry: 2 }), control1: qaRead(control), control2: qaRead(control, { status: 403 }),
  }), false);
});
