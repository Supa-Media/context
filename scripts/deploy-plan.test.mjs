import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { baseCommits, buildGraph, isInert, previewRuns, previewRunsWithDeployJobs, recentRunsUrl, selectComponents, TARGETS } from "./deploy-plan.mjs";

const graph = buildGraph();
const plan = (...files) => selectComponents(files, graph).selected;
const on = (selected) => Object.keys(selected).filter((name) => selected[name]).sort();
const ALL = Object.keys(TARGETS.staging.components).sort();

test("a CI-only merge deploys nothing (a reference case)", () => {
  assert.deepEqual(on(plan(".github/workflows/ci.yml", "scripts/check-ci-path-gates.mjs", "docs/testing.md")), []);
});

test("a router-only change deploys the router and not the app", () => {
  assert.deepEqual(on(plan("infra/router/src/route.ts")), ["router"]);
});

test("a mobile change deploys the app and its staging assets Worker", () => {
  assert.deepEqual(on(plan("apps/mobile/features/console/NoteEditor.tsx")), ["app", "router"]);
});

test("a shared package fans out to every consumer", () => {
  // Tex's contract is shared code like any other here: Tex's Worker takes it from npm, in Supa-Media/tex.
  assert.deepEqual(on(plan("packages/shared/src/texShared/fileKinds.cjs")), ["app", "convex", "email", "mcp", "router"]);
  assert.deepEqual(on(plan("packages/shared/src/storageLayout.cjs")), ["app", "convex", "email", "mcp", "router"]);
  // The app runs it for notes kept on the computer it is on (`files/device/together.ts`).
  assert.deepEqual(on(plan("packages/collaboration/src/index.js")), ["app", "convex", "mcp", "router"]);
});

test("a gateway file the app and Convex import by relative path deploys them too", () => {
  assert.deepEqual(on(plan("apps/mcp/src/lists.js")), ["app", "convex", "mcp", "router"]);
});

test("a gateway file nobody else imports deploys only the gateway", () => {
  const onlyGateway = [...graph.mcp.files].find(
    (file) => file.startsWith("apps/mcp/src/") && !graph.convex.files.has(file) && !graph.app.files.has(file) && !graph.email.files.has(file),
  );
  assert.ok(onlyGateway, "expected at least one gateway-only source file");
  assert.deepEqual(on(plan(onlyGateway)), ["mcp"]);
});

// Tex's Workers deploy from Supa-Media/tex (the clean split, 2026-11-29): staging and production have no component
// for them, and their folders and workflows deploy nothing here.
test("staging and production never deploy Tex's Workers", () => {
  for (const target of ["staging", "production"]) {
    for (const name of ["agent", "computer", "runner", "photon"]) assert.ok(!Object.hasOwn(TARGETS[target].components, name), `${target} deploys ${name}`);
  }
  assert.deepEqual(promote(".github/workflows/deploy-agent-worker.yml"), []);
  for (const file of [".github/workflows/deploy-staging.yml", ".github/workflows/deploy-production.yml"]) {
    assert.doesNotMatch(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), /TEX_DEPLOYS_FROM/, `${file} still reads the old switch`);
  }
});

// Tex's store stays in Context (non-negotiable #1): its gateway code deploys the gateway.
test("Tex's store deploys the gateway", () => {
  for (const file of ["apps/mcp/src/texStore.js", "apps/mcp/src/texStore/wire.js"]) {
    assert.ok(on(plan(file)).includes("mcp"), file);
    assert.ok(promote(file).includes("gateway"), file);
  }
});

test("a Convex-only change leaves the app alone: it reaches Convex only through what it imports", () => {
  // A new Convex function and its generated types rebuilt the web
  // export and published an OTA update the phone did not need.
  const convexOnly = ["apps/convex/functions/textPhones.ts", "apps/convex/_generated/api.d.ts", "apps/convex/http.ts"];
  assert.deepEqual(on(plan(...convexOnly)), ["convex"]);
  assert.deepEqual(promote(...convexOnly), ["convex"]);
  assert.ok(!graph.app.dirs.includes("apps/convex"), "Convex is not claimed whole");
});

test("a Convex file the app imports still deploys the app, to staging and to production", () => {
  for (const file of ["apps/convex/_generated/api.js", "apps/convex/functions/lib/names.ts", "apps/convex/functions/lib/scaffold/run.ts"]) {
    for (const name of ["app", "router"]) assert.ok(on(plan(file)).includes(name), `${file} deploys ${name}`);
    for (const name of ["ota", "web", "router"]) assert.ok(promote(file).includes(name), `${file} promotes ${name}`);
  }
});

test("tests and READMEs inside a package do not deploy it", () => {
  assert.deepEqual(on(plan("apps/mcp/test/test.mjs", "apps/mobile/__tests__/formBlock.test.ts", "infra/router/README.md")), []);
  assert.deepEqual(on(plan("apps/mobile/e2e/webkit/panels.spec.ts")), []);
  assert.equal(isInert("apps/mobile/features/e2e/fixture.tsx"), false, "the app's runtime E2E route is bundled");
});

test("dependencies, the workflow and this planner deploy everything", () => {
  for (const file of ["pnpm-lock.yaml", "package.json", "patches/x.patch", ".github/workflows/deploy-staging.yml", "scripts/deploy-plan.mjs"]) {
    assert.deepEqual(on(plan(file)), ALL, file);
  }
});

test("an unrecognised file deploys everything", () => {
  assert.deepEqual(on(plan("supa.config.ts")), ALL);
  assert.deepEqual(on(plan("some-new-dir/thing.js")), ALL);
});

test("a full request deploys everything with no changes", () => {
  assert.deepEqual(on(selectComponents([], graph, { full: true }).selected), ALL);
});

test("files Convex bundles out of the gateway select Convex", () => {
  // Named by check-convex-deploy-paths.mjs as trees an old hand-kept list missed.
  for (const file of ["apps/mcp/src/forms.js", "apps/mcp/src/storageLayout.js"]) {
    assert.ok(plan(file).convex, file);
  }
});

test("every Worker the staging workflow deploys is a component", () => {
  const workflow = readFileSync(new URL("../.github/workflows/deploy-staging.yml", import.meta.url), "utf8");
  for (const [name, component] of Object.entries(TARGETS.staging.components)) {
    if (!component.worker) continue;
    if (name === "router") {
      assert.match(workflow, /router:\n    name: Deploy router with web assets/);
      assert.ok(workflow.includes("needs.plan.outputs.app == 'true' || needs.plan.outputs.router == 'true'"));
    } else {
      assert.ok(workflow.includes(`${name})`), `deploy-staging.yml has no case for ${name}`);
    }
  }
});

test("the base is the newest success plus every run after it", () => {
  const run = (id, sha, conclusion, status = "completed") => ({ id, head_sha: sha, status, conclusion });
  assert.deepEqual(baseCommits([run(9, "c", null, "in_progress"), run(8, "b", "failure"), run(7, "a", "success"), run(6, "z", "success")], 9), ["b", "a"]);
  assert.deepEqual(baseCommits([run(9, "c", null, "in_progress"), run(7, "a", "success")], 9), ["a"]);
  assert.equal(baseCommits([run(9, "c", null, "in_progress"), run(8, "b", "failure")], 9), null, "no success means a full deploy");
  assert.equal(baseCommits([run(10, "d", "success"), run(9, "c", null, "in_progress")], 9), null, "a rerun of an old run deploys everything");
  assert.equal(baseCommits([run(9, "c", null, "in_progress"), run(8, "b", null, "queued"), run(7, "a", "success")], 9), null);
});

test("preview bases require a successful deploy job, and keep changes since the last real deploy", () => {
  const run = (id, sha, conclusion, deploy_job) => ({ id, head_sha: sha, status: "completed", conclusion, deploy_job });
  const successfulDeploy = { status: "completed", conclusion: "success" };
  const skippedDeploy = { status: "completed", conclusion: "skipped" };
  const graph = buildGraph("preview");
  const changedSinceDeploy = ["infra/router/src/route.ts", "apps/mcp/src/lists.js"];
  const all = ["app", "convex", "mcp", "router"];
  const assertNextPlanIncludesChanges = (runs, currentId, commits) => {
    assert.deepEqual(baseCommits(runs, currentId, { requireDeployJob: true }), commits);
    assert.deepEqual(on(selectComponents(changedSinceDeploy, graph, { target: "preview" }).selected), all);
  };
  assertNextPlanIncludesChanges([
    run(12, "current", null),
    run(11, "skipped-deploy", "success", skippedDeploy),
    run(9, "deployed", "success", successfulDeploy),
  ], 12, ["skipped-deploy", "deployed"]);
  assertNextPlanIncludesChanges([
    run(12, "current", null),
    run(10, "absent-deploy", "success"),
    run(9, "deployed", "success", successfulDeploy),
  ], 12, ["absent-deploy", "deployed"]);
  assert.deepEqual(baseCommits([
    run(14, "new-deployment", "success", successfulDeploy),
    run(13, "skipped-deploy", "success", skippedDeploy),
  ], 15, { requireDeployJob: true }), ["new-deployment"], "a real deploy advances the baseline");
});

test("preview run inspection treats missing and skipped deploy jobs as non-deploys", async () => {
  const sha = (letter) => letter.repeat(40);
  const requests = [];
  const runs = [
    { id: 7, status: "completed", conclusion: "success", display_title: `Preview: feature/x ${sha("a")}` },
    { id: 6, status: "completed", conclusion: "success", display_title: `Preview: feature/x ${sha("b")}` },
    { id: 5, status: "completed", conclusion: "success", display_title: `Preview: feature/x ${sha("c")}` },
    { id: 4, status: "completed", conclusion: "failure", display_title: `Preview: feature/x ${sha("d")}` },
  ];
  const inspected = await previewRunsWithDeployJobs(runs, "feature/x", "owner/repo", "token", async (url, options) => {
    requests.push([String(url), options.headers.Authorization]);
    const id = Number(String(url).match(/runs\/(\d+)\/jobs/)[1]);
    const jobs = id === 7
      ? [{ name: "Deploy preview 2186", status: "completed", conclusion: "skipped" }]
      : id === 6
        ? []
        : [{ name: "Find the pull request and choose what to deploy", status: "completed", conclusion: "success" }, { name: "Deploy preview 2186", status: "completed", conclusion: "success" }];
    return { ok: true, json: async () => ({ jobs }) };
  });
  assert.deepEqual(inspected.map((run) => run.deploy_job), [
    { status: "completed", conclusion: "skipped" }, undefined, { status: "completed", conclusion: "success" }, undefined,
  ]);
  assert.equal(requests.length, 3, "failed workflow runs need no job lookup");
  assert.ok(requests.every(([url, authorization]) => url.includes("/owner/repo/actions/runs/") && authorization === "Bearer token"));
  assert.deepEqual(baseCommits(inspected, 8, { requireDeployJob: true }), [sha("a"), sha("b"), sha("c")]);
  const workflow = readFileSync(new URL("../.github/workflows/deploy-preview.yml", import.meta.url), "utf8");
  assert.match(workflow, /name: Deploy preview \$\{\{ needs\.resolve\.outputs\.pr \}\}/);
});

const production = buildGraph("production");
const promote = (...files) => on(selectComponents(files, production, { target: "production" }).selected);

test("preview job lookup errors warn without exposing errors and retain conservative bases", async () => {
  const sha = (letter) => letter.repeat(40);
  const runs = [12, 11, 10].map((id, index) => ({ id, status: "completed", conclusion: "success", display_title: `Preview: feature/x ${sha("abc"[index])}` }));
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    const inspected = await previewRunsWithDeployJobs(runs, "feature/x", "owner/repo", "token", async (url) => {
      const id = Number(String(url).match(/runs\/(\d+)\/jobs/)[1]);
      if (id === 12) return { ok: false, status: 403 };
      if (id === 11) throw new Error("secret-token");
      return { ok: true, json: async () => ({ jobs: [{ name: "Deploy preview 2186", status: "completed", conclusion: "success" }] }) };
    });
    assert.deepEqual(baseCommits(inspected, 13, { requireDeployJob: true }), [sha("a"), sha("b"), sha("c")]);
    assert.match(warnings.join("\n"), /12.*HTTP 403.*unverified/);
    assert.match(warnings.join("\n"), /11.*request or response failed.*unverified/);
    assert.doesNotMatch(warnings.join("\n"), /secret-token/);
  } finally {
    console.warn = originalWarn;
  }
});

test("production selects the same way, per reusable workflow", () => {
  assert.deepEqual(promote("docs/staging.md", ".github/workflows/ci.yml"), []);
  assert.deepEqual(promote("infra/router/src/route.ts"), ["router", "web"]);
  assert.deepEqual(promote("apps/mobile/features/console/NoteEditor.tsx"), ["ota", "router", "web"]);
  assert.deepEqual(promote("infra/sentry-worker/src/index.js"), ["sentry"]);
  assert.deepEqual(promote("apps/mcp/src/lists.js"), ["convex", "gateway", "ota", "router", "web"]);
});

test("a production component's own workflow redeploys it", () => {
  assert.deepEqual(promote(".github/workflows/deploy-mcp.yml"), ["bot_runner", "gateway"]);
  assert.deepEqual(promote(".github/workflows/upload-server-source-map.yml"), ["gateway", "sentry"]);
  assert.deepEqual(promote(".github/workflows/build-mobile-ota.yml"), ["ota"]);
  assert.deepEqual(promote(".github/workflows/deploy-production-ota.yml"), ["ota"]);
  assert.deepEqual(promote(".github/workflows/build-web.yml"), ["router", "web"]);
  assert.deepEqual(promote(".github/workflows/deploy-router.yml"), ["router", "web"]);
  const all = Object.keys(TARGETS.production.components).sort();
  assert.deepEqual(promote(".github/workflows/deploy-production.yml"), all);
  assert.deepEqual(promote("pnpm-lock.yaml"), all);
});

test("the bot runner deploys only when what it is built from changes", () => {
  // A gateway-only merge leaves the runner's image alone.
  assert.deepEqual(promote("apps/mcp/src/botRunner/gate.js").filter((name) => name === "bot_runner"), []);
  assert.ok(promote("apps/mcp/src/botRunner/gate.js").includes("gateway"));
  assert.deepEqual(promote("infra/bot-runner/sim/run.mjs", "infra/bot-runner/test/warm.test.mjs"), []);
  // The Worker's code, the scripts its image copies, and everything either imports from elsewhere.
  const dockerfile = readFileSync(new URL("../infra/bot-runner/Dockerfile", import.meta.url), "utf8");
  const copied = [...dockerfile.matchAll(/^COPY (.+) \S+$/gm)].flatMap(([, paths]) => paths.split(" ")).map((path) => `infra/bot-runner/${path}`);
  assert.ok(copied.length > 5);
  const shared = [...production.bot_runner.files].filter((file) => file.startsWith("packages/shared/"));
  assert.ok(shared.includes("packages/shared/src/botRunner.cjs"));
  assert.ok(![...production.bot_runner.files].some((file) => file.startsWith("infra/bot-runner/sim/")));
  for (const file of ["infra/bot-runner/Dockerfile", "infra/bot-runner/wrangler.jsonc", "infra/bot-runner/src/runner.js", ...copied, ...shared]) {
    const chosen = promote(file);
    // The runner's step is inside the gateway's job, so the job must run too.
    assert.ok(chosen.includes("bot_runner") && chosen.includes("gateway"), file);
  }
});

test("the runner's steps follow the plan, and a full deploy or a direct call still runs them", () => {
  const read = (name) => readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), "utf8");
  assert.match(read("deploy-production"), /phase: deploy\n(?:\s+#.*\n)*\s+bot_runner: \$\{\{ needs\.validate\.outputs\.bot_runner == 'true' \}\}\n/);
  const mcp = read("deploy-mcp");
  assert.match(mcp, /bot_runner:\n\s+description: .*\n\s+type: boolean\n\s+default: true\n/);
  for (const step of ["Choose a base image registry that answers", "Deploy the gateway's bot runner Worker"])
    assert.ok(mcp.includes(`- name: ${step}\n        if: steps.config.outputs.found == 'true' && inputs.bot_runner\n`), step);
  assert.equal((mcp.match(/inputs\.bot_runner/g) ?? []).length, 2, "nothing else in the gateway's job is skipped with it");
  assert.equal(selectComponents([], production, { full: true, target: "production" }).selected.bot_runner, true);
});

test("every component the production workflow calls is gated by its plan output", () => {
  const workflow = readFileSync(new URL("../.github/workflows/deploy-production.yml", import.meta.url), "utf8");
  for (const name of Object.keys(TARGETS.production.components)) {
    assert.ok(workflow.includes(`needs.validate.outputs.${name} == 'true'`), `deploy-production.yml does not gate ${name}`);
  }
});

test("a preview selects its own components, and its scripts redeploy every one", () => {
  const preview = buildGraph("preview");
  const previewPlan = (...files) => on(selectComponents(files, preview, { target: "preview" }).selected);
  const every = Object.keys(TARGETS.preview.components).sort();
  assert.deepEqual(previewPlan("infra/router/src/route.ts"), ["router"]);
  assert.deepEqual(previewPlan("apps/mobile/features/console/NoteEditor.tsx"), ["app", "router"]);
  assert.deepEqual(previewPlan("packages/sandbox/src/guards.mjs"), every);
  assert.deepEqual(previewPlan("packages/sandbox/src/config.mjs"), every);
  assert.deepEqual(previewPlan("packages/sandbox/src/bootstrap.mjs"), every);
  assert.deepEqual(previewPlan("packages/sandbox/src/tex-home.mjs"), every);
  assert.deepEqual(previewPlan(".github/workflows/deploy-preview.yml"), every);
  assert.deepEqual(previewPlan(".github/workflows/preview-build.yml"), every);
  assert.deepEqual(previewPlan("docs/staging.md"), []);
});

test("a preview's base is the newest deploy run for its own branch, read from the run's title", () => {
  const url = recentRunsUrl({ GITHUB_REPOSITORY: "a/b", PLAN_BRANCH: "feature/x" }, "preview");
  assert.equal(url.pathname, "/repos/a/b/actions/workflows/deploy-preview.yml/runs");
  // workflow_run files every run under main, so the branch is not a query parameter.
  assert.equal(url.searchParams.get("event"), "workflow_run");
  assert.equal(url.searchParams.has("branch"), false);
  assert.equal(url.searchParams.has("exclude_pull_requests"), false);
  const a = "a".repeat(40);
  const b = "b".repeat(40);
  const runs = previewRuns([
    { id: 5, head_sha: "f".repeat(40), display_title: `Preview: feature/x ${a}` },
    { id: 4, head_sha: "f".repeat(40), display_title: `Preview: feature/xy ${b}` },
    { id: 3, head_sha: "f".repeat(40), display_title: "Preview: feature/x not-a-sha" },
    { id: 2, head_sha: "f".repeat(40), display_title: `Preview: feature/x ${b}` },
  ], "feature/x");
  // Only this branch's runs, each with the commit it deployed rather than main's.
  assert.deepEqual(runs.map((run) => [run.id, run.head_sha]), [[5, a], [2, b]]);
  assert.throws(() => recentRunsUrl({ GITHUB_REPOSITORY: "a/b" }, "preview"), /PLAN_BRANCH/);
  // Staging keeps its query: main only, pull requests excluded.
  assert.equal(recentRunsUrl({ GITHUB_REPOSITORY: "a/b" }, "staging").searchParams.get("exclude_pull_requests"), "true");
  assert.equal(recentRunsUrl({ GITHUB_REPOSITORY: "a/b" }, "staging").searchParams.has("branch"), false);
});

test("a preview's Tex Worker deploys from Tex's repository, not from this plan", () => {
  const preview = selectComponents([], buildGraph("preview"), { full: true, target: "preview" });
  assert.equal(preview.selected.agent, undefined);
  const workflow = readFileSync(new URL("../.github/workflows/deploy-preview.yml", import.meta.url), "utf8");
  // Tex's main, or the tex branch a `Tex ref:` line names, as scripts/tex-preview-ref.mjs checked it.
  assert.match(workflow, /tex_ref="\$\(node scripts\/tex-preview-ref\.mjs "\$PR"\)"/);
  assert.match(workflow, /node scripts\/tex-run\.mjs --workflow deploy-agent-preview\.yml .* --input tex_ref="\$tex_ref" \|\| code=\$\?\n/);
  // A failed Tex run fails the preview; only GitHub's rate limit (exit 75) leaves it pending.
  assert.match(workflow, /if \[ "\$code" = "75" \]; then\n\s+echo "PREVIEW_PENDING=true" >> "\$GITHUB_ENV"/);
  assert.doesNotMatch(workflow, /apps\/agent/);
});

// Dev, 2026-12-21: "let's separate that, and allow context previews to run on its own". Tex's daily CI cap had left
// every Context preview pending, because each one deployed Tex and waited for it.
test("a preview starts and waits for Tex only when its pull request asks", () => {
  const workflow = readFileSync(new URL("../.github/workflows/deploy-preview.yml", import.meta.url), "utf8");
  const deploy = workflow.slice(workflow.indexOf("\n  deploy:\n"));
  const steps = deploy.split(/\n {6}- (?=name: |uses: )/).slice(1);
  const touchesTex = /scripts\/tex-run\.mjs|TEX_DISPATCH_TOKEN|PREVIEW_AGENT_ORIGIN\/health|--name "context-agent-pr\$PR"/;
  const code = (step) => step.split("\n").filter((line) => !/^\s*#/.test(line)).join("\n");
  const found = steps.filter((step) => touchesTex.test(code(step)));
  assert.deepEqual(found.map((step) => step.split("\n")[0]), [
    "name: Deploy the texting assistant from Tex's repository",
    "name: Stop Tex's deploy if this one was cancelled or failed",
    "name: Wait for the texting assistant",
    "name: Check the texting assistant holds no line, mail or payment key",
    "name: Give the preview's pin Tex's setup",
  ]);
  for (const step of found) assert.match(step.split("\n")[1], /^\s+if: \$\{\{ env\.PREVIEW_TEX == 'yes' && /, step.split("\n")[0]);
  // The gateway keeps its Tex-less form, and "live" asks nothing of a Tex that is not there.
  assert.match(workflow, /env\.GATEWAY_REDEPLOY == 'true' && env\.PREVIEW_TEX == 'yes'/);
  assert.match(workflow, /\{ \[ "\$PREVIEW_TEX" != "yes" \] \|\| node packages\/sandbox\/src\/guards\.mjs agent-health/);
  // The web app never depends on it.
  const router = steps.find((step) => step.startsWith("name: Deploy the router with the web app"));
  assert.doesNotMatch(router.split("\n")[1], /PREVIEW_TEX/);
});

test("a preview copies Tex's setup again when its pull request is labelled refresh-tex-setup", () => {
  const workflow = readFileSync(new URL("../.github/workflows/deploy-preview.yml", import.meta.url), "utf8");
  // The label is read in the resolve job (main's workflow), and the copy step runs on it as well as on a missing setup:
  // without it a pin that already had a setup kept its first copy (#443, 2026-12-09: onboarding step 6 changed).
  assert.match(workflow, /index\("refresh-tex-setup"\) != null/);
  assert.match(workflow, /refresh_setup: \$\{\{ steps\.pr\.outputs\.refresh_setup \}\}/);
  const step = workflow.split("- name: Give the preview's pin Tex's setup")[1].split("\n")[1];
  assert.match(step, /env\.PREVIEW_SETUP_MISSING == '1' \|\| needs\.resolve\.outputs\.refresh_setup == 'true'/);
});

// The root also installs TypeScript 7 (`typescript-native`, for the quick check), and both packages name their command
// `tsc`. The deploy ran the root's, got the wrong one and stopped every Convex deploy (2026-12-26, run 51999451319).
test("the Convex deploy typechecks with apps/convex's own compiler, the one CI checks with", () => {
  const workflow = readFileSync(new URL("../.github/workflows/deploy-convex.yml", import.meta.url), "utf8");
  const runs = workflow.split("\n").filter((line) => /^\s*(- )?run:.*\btsc\b/.test(line)).map((line) => line.trim());
  assert.deepEqual(runs, ["run: pnpm --dir apps/convex exec tsc --project tsconfig.json"]);
});

// Both run the worker's whole suite, and the deploy's tests gate the deploy. The check installed the gateway's
// packages and the deploy did not, so a change green on every check could not ship (2027-01-01, run 53089838216).
test("the email worker's deploy installs the packages its check installs", () => {
  const filters = (name) => {
    const workflow = readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), "utf8");
    const installs = workflow.split("\n").filter((line) => /^\s*run: pnpm install\b/.test(line));
    assert.equal(installs.length, 1, name);
    return [...installs[0].matchAll(/--filter "?([^\s"]+)/g)].map(([, name]) => name.replace("./infra/email-worker", "@context/email-worker")).sort();
  };
  assert.deepEqual(filters("deploy-email-worker"), filters("email-worker"));
});
