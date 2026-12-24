import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseJsonc, renderConfig } from "../packages/sandbox/src/config.mjs";
import { test } from "node:test";
import { gatewayNeedsTex, previewNamespacePlan, routerWithoutTex } from "./preview-do-route.mjs";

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
  before.env.preview.services = [];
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

test("a fresh preview keeps its own four classes in one when its build exports the class", async () => {
  const { sharedObjectsPlan } = await import("./preview-do-route.mjs");
  const bundle = "var x = 1;\nexport {\n  WorkspaceStore3 as WorkspaceStore,\n  PreviewObjects,\n  index_default as default\n};\n";
  const older = "var x = 1;\nexport {\n  WorkspaceStore3 as WorkspaceStore,\n  index_default as default\n};\n";
  const marked = { bindings: [{ name: "POOL_AUTH", type: "plain_text", text: "v1" }, { name: "PREVIEW_OBJECTS", type: "plain_text", text: "v1" }] };
  const dedicated = { bindings: [{ name: "POOL_AUTH", type: "plain_text", text: "v1" }, { name: "WORKSPACE_STORE", type: "durable_object_namespace", class_name: "WorkspaceStore" }] };

  assert.equal(sharedObjectsPlan({ existing: null, bundle }), true);
  assert.equal(sharedObjectsPlan({ existing: null, bundle: older }), false, "a branch cut before the class keeps four classes");
  assert.equal(sharedObjectsPlan({ existing: null, bundle: "" }), false);
  assert.equal(sharedObjectsPlan({ existing: null, bundle, off: true }), false, "the switch leaves a fresh preview on four classes");
  // A gateway whose four classes exist never has its bindings moved off them: its notes would be stranded.
  assert.equal(sharedObjectsPlan({ existing: dedicated, bundle }), false);
  // A gateway already on the one class stays on it, whatever the switch says, and is never deployed without it.
  assert.equal(sharedObjectsPlan({ existing: marked, bundle }), true);
  assert.equal(sharedObjectsPlan({ existing: marked, bundle, off: true }), true);
  assert.throws(() => sharedObjectsPlan({ existing: marked, bundle: older }), /Merge main into the branch/);
  for (const forged of [{ name: "PREVIEW_OBJECTS", type: "plain_text", text: "v2" }, { name: "PREVIEW_OBJECTS", type: "secret_text" }]) {
    assert.throws(() => sharedObjectsPlan({ existing: { bindings: [forged] }, bundle }), /Invalid preview shared-object marker/);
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
  assert.ok(route.includes('"PREVIEW_SHARED_OBJECTS=" + (objects ? "yes" : "no")'));
  const budget = readFileSync(new URL("../packages/sandbox/src/namespaces.mjs", import.meta.url), "utf8");
  assert.ok(budget.includes('objects: env.PREVIEW_SHARED_OBJECTS === "yes"'));
});
