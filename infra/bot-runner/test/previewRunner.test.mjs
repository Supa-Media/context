/**
 * SUPA-432 route 2 PR A acceptance: preview config guards, trust boundary and T1-T5 (`brief-preview-runner.md`
 * sections 1b, 2c, 4b, 5, 7 and 8). Fake values throughout; nothing here deploys or reads a secret.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import { parseJsonc } from "../../../packages/sandbox/src/config.mjs";
import { workflowProblems } from "../../../packages/sandbox/src/trust.mjs";
import {
  BACKGROUND_VARS,
  manifestProblems,
  previewRunnerConfigProblems,
  renderEmulatorsPreviewConfig,
  renderPreviewRunnerConfig,
  renderStandinConfig,
  standinConfigProblems,
  validateRunnerArtifact,
  sha256Hex,
} from "../../../scripts/lib/previewRunnerTrust.mjs";
import { deleteRunnerPreview, cloudflareApi } from "../../../scripts/lib/previewRunnerTeardown.mjs";
import { resolveWorkspacePath } from "../../../scripts/preview-runner.mjs";

const REPO = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, REPO), "utf8");

const runnerTemplate = parseJsonc(read("infra/bot-runner/wrangler.jsonc"));
const emulatorsTemplate = parseJsonc(read("packages/emulators/wrangler.jsonc"));

const goodBundle = new TextEncoder().encode("export default { fetch() { return new Response('ok'); } }\n");
const goodManifest = { bytes: goodBundle.length, sha256: sha256Hex(goodBundle) };
const artifactFiles = ["worker.js", "manifest.json"];
const ok = validateRunnerArtifact({ files: artifactFiles, manifest: goodManifest, bundle: goodBundle });

test("T2: the labelled runner config carries only the allowlisted bindings, no containers, and the preview-only extras", () => {
  assert.equal(ok.ok, true, ok.problems.join("; "));
  const root = JSON.parse(renderPreviewRunnerConfig(runnerTemplate, { pr: 432, labelled: true }));
  assert.equal(root.name, "context-runner-pr432");
  assert.equal(root.containers, undefined);
  assert.equal(root.triggers, undefined);
  const labelled = root.env.preview;
  assert.deepEqual(root.containers, undefined);
  assert.deepEqual(labelled.triggers, undefined);
  assert.deepEqual(labelled.routes, undefined);
  assert.deepEqual(labelled.durable_objects.bindings, [{ name: "BOT_RUNNER_DO", class_name: "BotRunnerKept" }]);
  assert.deepEqual(labelled.services, [
    { binding: "GATEWAY", service: "context-mcp-pr432", entrypoint: "BotRunnerGate" },
    { binding: "GITHUB_STANDIN", service: "context-standin-pr432" },
  ]);
  assert.equal(labelled.vars.QA_DRIVER, "1");
  for (const name of BACKGROUND_VARS) assert.equal(labelled.vars[name], "0", name);
  assert.equal(labelled.name, "context-runner-pr432");
  assert.equal(labelled.workers_dev, false);
  assert.deepEqual(previewRunnerConfigProblems(labelled, { pr: 432, labelled: true }), []);
});

test("T2: an unlabelled runner config has no GITHUB_STANDIN and no QA_DRIVER", () => {
  const config = JSON.parse(renderPreviewRunnerConfig(runnerTemplate, { pr: 432, labelled: false })).env.preview;
  assert.deepEqual(config.services.map((entry) => entry.binding), ["GATEWAY"]);
  assert.equal(config.vars.QA_DRIVER, undefined);
  assert.doesNotMatch(JSON.stringify(config), /GITHUB_STANDIN|QA_DRIVER/);
  assert.deepEqual(previewRunnerConfigProblems(config, { pr: 432, labelled: false }), []);
  // A hand-edited config that adds either unlabelled is refused.
  const withStandin = structuredClone(config);
  withStandin.services.push({ binding: "GITHUB_STANDIN", service: "context-standin-pr432" });
  assert.ok(previewRunnerConfigProblems(withStandin, { pr: 432, labelled: false }).length > 0);
  const withDriver = structuredClone(config);
  withDriver.vars.QA_DRIVER = "1";
  assert.ok(previewRunnerConfigProblems(withDriver, { pr: 432, labelled: false }).length > 0);
});

test("T2: a missing env.preview section fails closed and never falls back to production", () => {
  const noPreview = structuredClone(runnerTemplate);
  delete noPreview.env.preview;
  assert.throws(() => renderPreviewRunnerConfig(noPreview, { pr: 432, labelled: true }), /env\.preview/);
  const bad = JSON.parse(renderPreviewRunnerConfig(runnerTemplate, { pr: 432, labelled: true })).env.preview;
  bad.containers = [{ class_name: "BotRunner", image: "./Dockerfile" }];
  assert.ok(previewRunnerConfigProblems(bad, { pr: 432, labelled: true }).some((problem) => problem.includes("containers")));
  const cron = JSON.parse(renderPreviewRunnerConfig(runnerTemplate, { pr: 432, labelled: true })).env.preview;
  cron.triggers = { crons: ["17 13 * * *"] };
  assert.ok(previewRunnerConfigProblems(cron, { pr: 432, labelled: true }).some((problem) => problem.includes("cron")));
  const extra = JSON.parse(renderPreviewRunnerConfig(runnerTemplate, { pr: 432, labelled: true })).env.preview;
  extra.services.push({ binding: "OTHER", service: "context-mcp" });
  assert.ok(previewRunnerConfigProblems(extra, { pr: 432, labelled: true }).some((problem) => problem.includes("allowlist")));
});

test("T2: the stand-in config is private, has env.preview, and carries no bindings or vars", () => {
  const template = parseJsonc(read("infra/preview-standin/wrangler.jsonc"));
  const config = JSON.parse(renderStandinConfig(template, 432));
  assert.equal(config.name, "context-standin-pr432");
  assert.equal(config.env.preview.name, "context-standin-pr432");
  assert.deepEqual(standinConfigProblems(config, { pr: 432 }), []);
  assert.equal(config.containers, undefined);
  assert.equal(config.env.preview.services, undefined);
  assert.equal(config.env.preview.vars, undefined);
});

test("T2/T5: the emulators config binds the runner only when labelled, and no checked-in config does", () => {
  const checkedIn = JSON.stringify(emulatorsTemplate);
  assert.doesNotMatch(checkedIn, /PREVIEW_RUNNER|context-runner/);
  const unlabelled = JSON.parse(renderEmulatorsPreviewConfig(emulatorsTemplate, { pr: 432, labelled: false }));
  assert.doesNotMatch(JSON.stringify(unlabelled), /PREVIEW_RUNNER|context-runner/);
  const labelled = JSON.parse(renderEmulatorsPreviewConfig(emulatorsTemplate, { pr: 432, labelled: true }));
  assert.deepEqual(labelled.env.preview.services, [{ binding: "PREVIEW_RUNNER", service: "context-runner-pr432" }]);
  const bad = structuredClone(emulatorsTemplate);
  bad.env.preview.services = [{ binding: "PREVIEW_RUNNER", service: "context-runner-pr1" }];
  assert.throws(() => renderEmulatorsPreviewConfig(bad, { pr: 432, labelled: false }), /must not declare/);
});

test("T3: a tampered bundle, an extra manifest field or an extra artifact file is refused", () => {
  const tampered = new TextEncoder().encode("export default { fetch() { return new Response('evil'); } }\n");
  assert.equal(validateRunnerArtifact({ files: artifactFiles, manifest: goodManifest, bundle: tampered }).ok, false);
  assert.ok(validateRunnerArtifact({ files: artifactFiles, manifest: goodManifest, bundle: tampered }).problems.some((p) => p.includes("sha256")));
  assert.equal(validateRunnerArtifact({ files: artifactFiles, manifest: { ...goodManifest, extra: true }, bundle: goodBundle }).ok, false);
  assert.ok(manifestProblems({ ...goodManifest, extra: true }).some((p) => p.includes("unlisted field")));
  assert.equal(validateRunnerArtifact({ files: [...artifactFiles, "extra.js"], manifest: goodManifest, bundle: goodBundle }).ok, false);
  assert.ok(validateRunnerArtifact({ files: [...artifactFiles, "extra.js"], manifest: goodManifest, bundle: goodBundle }).problems.some((p) => p.includes("extra file")));
  assert.equal(validateRunnerArtifact({ files: artifactFiles, manifest: { ...goodManifest, bytes: goodBundle.length + 1 }, bundle: goodBundle }).ok, false);
  assert.equal(validateRunnerArtifact({ files: artifactFiles, manifest: null, bundle: goodBundle }).ok, false);
});

function fakeCloudflare({ keepNamespace = false, failNamespaceDelete = false } = {}) {
  const state = {
    scripts: new Set(["context-runner-pr432", "context-standin-pr432"]),
    namespaces: [{ id: "ns1", script: "context-runner-pr432", class: "BotRunnerKept" }],
    containers: new Set(["context-runner-pr432"]),
    images: new Set(["context-runner-pr432:latest"]),
  };
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const path = new URL(url).pathname.replace(/^\/client\/v4/, "");
    const method = init.method ?? "GET";
    calls.push(`${method} ${path}`);
    const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    if (path.endsWith("/workers/scripts") && method === "GET") return json({ success: true, result: [...state.scripts].map((id) => ({ id })) });
    if (path.includes("/workers/scripts/") && method === "DELETE") {
      const name = decodeURIComponent(path.split("/workers/scripts/")[1].split("?")[0]);
      state.scripts.delete(name);
      if (!keepNamespace) state.namespaces = state.namespaces.filter((ns) => ns.script !== name);
      return json({ success: true, result: {} });
    }
    if (path.endsWith("/workers/durable_objects/namespaces") && method === "GET") {
      return json({ success: true, result: state.namespaces });
    }
    if (path.includes("/workers/durable_objects/namespaces/") && method === "DELETE") {
      if (failNamespaceDelete) return new Response(JSON.stringify({ success: false, errors: [{ message: "still bound" }] }), { status: 400 });
      const id = decodeURIComponent(path.split("/namespaces/")[1]);
      state.namespaces = state.namespaces.filter((ns) => ns.id !== id);
      return json({ success: true, result: {} });
    }
    if (path.endsWith("/workers/containers/applications") && method === "GET") return json({ success: true, result: [...state.containers].map((name) => ({ id: name, name })) });
    if (path.includes("/workers/containers/applications/") && method === "DELETE") {
      state.containers.delete(decodeURIComponent(path.split("/applications/")[1]));
      return json({ success: true, result: {} });
    }
    if (path.endsWith("/workers/containers/images") && method === "GET") return json({ success: true, result: [...state.images].map((name) => ({ id: name, name })) });
    if (path.includes("/workers/containers/images/") && method === "DELETE") {
      state.images.delete(decodeURIComponent(path.split("/images/")[1]));
      return json({ success: true, result: {} });
    }
    return new Response(JSON.stringify({ success: false, errors: [{ message: "not found" }] }), { status: 404 });
  };
  return { state, calls, api: cloudflareApi("test-token", { fetchImpl }) };
}

test("T4: teardown deletes the runner Worker, its Durable Object storage and any fallback container, and checks leftovers", async () => {
  const fake = fakeCloudflare({ keepNamespace: true });
  const logs = [];
  const { leftovers, deleted } = await deleteRunnerPreview({
    env: { CLOUDFLARE_ACCOUNT_ID: "acct" },
    pr: 432,
    api: fake.api,
    log: (line) => logs.push(line),
  });
  assert.deepEqual(leftovers, []);
  assert.equal(fake.state.scripts.size, 0);
  assert.equal(fake.state.namespaces.length, 0);
  assert.equal(fake.state.containers.size, 0);
  assert.equal(fake.state.images.size, 0);
  assert.deepEqual(deleted.workers.sort(), ["context-runner-pr432", "context-standin-pr432"]);
  assert.ok(logs.some((line) => line.includes("preview runner, stand-in, Durable Object storage and container are gone")));

  // If a namespace cannot be deleted, the check fails and names it.
  const stuck = fakeCloudflare({ keepNamespace: true, failNamespaceDelete: true });
  const failed = await deleteRunnerPreview({ env: { CLOUDFLARE_ACCOUNT_ID: "acct" }, pr: 432, api: stuck.api, log: () => {} });
  assert.ok(failed.leftovers.some((line) => line.includes("Durable Object namespace context-runner-pr432")));

  // The cleanup workflow runs teardown on label removal and on close.
  const cleanup = read(".github/workflows/preview-cleanup.yml");
  assert.match(cleanup, /pull_request:\s*\n\s*types:\s*\[[^\]]*closed[^\]]*unlabeled[^\]]*\]/);
  assert.match(cleanup, /github\.event\.label\.name == 'preview-runner'/);
  assert.match(cleanup, /scripts\/preview-runner\.mjs teardown --pr "\$PR_NUMBER"/);
  assert.match(cleanup, /PR_NUMBER: \$\{\{ github\.event\.pull_request\.number \}\}/);
  assert.match(cleanup, /cleanup\.mjs delete "\$PR_NUMBER" --unless-deploying/);
});

test("T1: the runner deploy job has one checkout of main pinned by SHA and never runs branch code", () => {
  const deploy = read(".github/workflows/deploy-preview.yml");
  const match = /\n {2}deploy-runner:\n([\s\S]*?)(?=\n {2}[A-Za-z0-9_-]+:\n|$)/.exec(deploy);
  assert.ok(match, "deploy-runner job exists");
  const job = match[1];
  const checkouts = job.split("\n").filter((line) => /uses:\s*actions\/checkout@/.test(line));
  assert.equal(checkouts.length, 1, "the runner deploy job has exactly one checkout");
  assert.match(job, /ref:\s*\$\{\{\s*github\.sha\s*\}\}/);
  assert.match(job, /persist-credentials:\s*false/);
  assert.doesNotMatch(job, /\.preview-branch/);
  assert.doesNotMatch(job, /working-directory:\s*\.preview-branch/);
  // The runner deploy job holds keys only in steps that run main's scripts; the trust guard passes on the file.
  assert.deepEqual(workflowProblems("deploy-preview.yml", deploy), []);
  assert.match(job, /scripts\/preview-runner\.mjs prepare/);
  assert.match(job, /scripts\/preview-runner\.mjs finish/);
  // Every preview Worker deploy stays a pr<N> name under --env preview, and the emulators preview waits for the
  // runner Worker before it is given the generated PREVIEW_RUNNER binding.
  assert.match(deploy, /wrangler deploy .*--env preview --name "context-runner-pr\$PR"/);
  assert.match(deploy, /wrangler deploy .*--env preview --name "context-standin-pr\$PR"/);
  assert.match(deploy, /\n {2}deploy:\n[\s\S]*?needs: \[resolve, build-runner, deploy-runner\]/);
  assert.match(deploy, /config\.mjs render .*--preview-runner/);
});

test("the preview runner build and stand-in deploy do not depend on cwd for relative paths", () => {
  // A relative path is resolved from the workspace root, never from the cwd of `pnpm --dir apps/mcp exec`.
  assert.equal(resolveWorkspacePath("infra/bot-runner/src/index.js", "/workspace"), "/workspace/infra/bot-runner/src/index.js");
  assert.equal(resolveWorkspacePath("/abs/source.js", "/workspace"), "/abs/source.js");
  const script = read("scripts/preview-runner.mjs");
  assert.match(script, /const source = resolveWorkspacePath\(args\.source \?\? "infra\/bot-runner\/src\/index\.js"\);/);
  const deploy = read(".github/workflows/deploy-preview.yml");
  const job = (name) => {
    const match = new RegExp("\\n {2}" + name + ":\\n([\\s\\S]*?)(?=\\n {2}[A-Za-z0-9_-]+:\\n|$)").exec(deploy);
    assert.ok(match, name + " job exists");
    return match[1];
  };
  assert.match(job("build-runner"), /--source "\$GITHUB_WORKSPACE\/infra\/bot-runner\/src\/index\.js"/);
  assert.match(job("build-runner"), /--template "\$GITHUB_WORKSPACE\/\.main-template\/infra\/bot-runner\/wrangler\.jsonc"/);
  assert.match(job("deploy-runner"), /wrangler deploy "\$GITHUB_WORKSPACE\/infra\/preview-standin\/index\.mjs"/);
  assert.doesNotMatch(job("deploy-runner"), /wrangler deploy infra\/preview-standin/);
});

test("T5: production and staging configs carry no QA route, no GITHUB_STANDIN and no QA_DRIVER", () => {
  const runnerText = read("infra/bot-runner/wrangler.jsonc");
  const root = parseJsonc(runnerText);
  for (const section of [root, root.env?.staging]) {
    assert.ok(section, "production and staging sections exist");
    const text = JSON.stringify({ ...section, name: section.name, env: undefined });
    assert.doesNotMatch(text, /GITHUB_STANDIN|QA_DRIVER|\/__qa/);
    assert.doesNotMatch(text, /context-runner-pr|context-standin-pr/);
  }
  assert.doesNotMatch(JSON.stringify(root.containers ?? []), /standin|preview-runner/i);
  const emulators = read("packages/emulators/wrangler.jsonc");
  assert.doesNotMatch(emulators, /PREVIEW_RUNNER|context-runner/);
  // No file under infra/bot-runner or apps/mcp/src/botRunner declares a production or staging QA route.
  const runner = readdirSync(new URL("infra/bot-runner/src/", REPO)).filter((file) => /\.(?:m?js|cjs)$/.test(file));
  for (const file of runner) {
    const source = read(`infra/bot-runner/src/${file}`);
    if (/\b__qa\b/.test(source)) {
      assert.ok(file === "index.js" || file === "runner.js" || file === "githubCalls.js" || file === "qaDriver.js", `unexpected __qa reference in ${file}`);
    }
  }
});

test("T5: BOT_LEAVE_FULL_RUNS is on in production, off in staging and preview, and preview validation rejects it on", () => {
  for (const [name, section] of [
    ["production", runnerTemplate],
    ["staging", runnerTemplate.env?.staging],
    ["preview", runnerTemplate.env?.preview],
  ]) {
    assert.ok(section, `${name} section exists`);
    assert.equal(section.vars?.BOT_LEAVE_FULL_RUNS, name === "production" ? "1" : "0", `${name} BOT_LEAVE_FULL_RUNS`);
  }
  assert.ok(BACKGROUND_VARS.includes("BOT_LEAVE_FULL_RUNS"));
  const config = JSON.parse(renderPreviewRunnerConfig(runnerTemplate, { pr: 432, labelled: true })).env.preview;
  config.vars.BOT_LEAVE_FULL_RUNS = "1";
  assert.ok(previewRunnerConfigProblems(config, { pr: 432, labelled: true }).some((problem) => problem.includes("BOT_LEAVE_FULL_RUNS")));
});

test("T5: the QA driver secret is allowlisted on preview Workers only, and the deploy script never prints it", () => {
  const guards = read("packages/sandbox/src/guards.mjs");
  assert.match(guards, /"QA_DRIVER_SECRET"/);
  const script = read("scripts/preview-runner.mjs");
  assert.match(script, /"secret", "put", "QA_DRIVER_SECRET"/);
  assert.match(script, /"secret", "list", "--format", "json"/);
  assert.match(script, /packages\/sandbox\/src\/guards\.mjs"\), "worker-secrets", name/);
  assert.doesNotMatch(script, /console\.log\([^)]*secret/);
});
