import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { artifactProblems, convexJsonProblems, fill, stage, texContractVersion } from "./build-artifact.mjs";

const SHA = "a".repeat(40);

/** A preview-build artifact as the keyless build lays it out, with `extra` files on top. */
function artifact(extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), "preview-build-"));
  const files = {
    "build.json": JSON.stringify({ sha: SHA }),
    "mcp/index.js": 'const emulators = "https://ctxph-emulators.invalid";',
    "emulators/worker.js": "export default {};",
    "router/index.js": "export default {};",
    "router/426bba7d-og-card.png": "png",
    "web/index.html": '<script>const c = "https://ctxph-convex.invalid"; const r = "https://ctxph-router.invalid";</script>',
    "web/_expo/static/js/web/entry-1.js": 'fetch("https://ctxph-mcp.invalid/mcp")',
    "web/assets/__node_modules/.pnpm/font.ttf": "font",
    ...extra,
  };
  for (const [path, text] of Object.entries(files)) {
    if (text === null) continue;
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

const ORIGINS = {
  PREVIEW_CONVEX_URL: "https://example-deployment.convex.cloud",
  PREVIEW_MCP_ORIGIN: "https://context-mcp-pr7.example.workers.dev",
  PREVIEW_ROUTER_ORIGIN: "https://context-router-pr7.example.workers.dev",
  EMULATORS_ORIGIN: "https://context-emulators-pr7.example.workers.dev",
};

test("a well-formed artifact stages every part where main's configs expect it, and fills every host", () => {
  const dir = artifact();
  assert.deepEqual(artifactProblems(dir, { sha: SHA }), []);
  const root = mkdtempSync(join(tmpdir(), "main-"));
  assert.deepEqual(stage(dir, root), { web: true });
  assert.ok(existsSync(join(root, "apps/mcp/.preview-build/index.js")));
  assert.ok(existsSync(join(root, "infra/router/.preview-build/426bba7d-og-card.png")));
  assert.ok(existsSync(join(root, "apps/mobile/dist/assets/__node_modules/.pnpm/font.ttf")));
  assert.deepEqual(fill(ORIGINS, root), []);
  assert.match(readFileSync(join(root, "apps/mcp/.preview-build/index.js"), "utf8"), /context-emulators-pr7\.example\.workers\.dev/);
  const html = readFileSync(join(root, "apps/mobile/dist/index.html"), "utf8");
  assert.ok(html.includes(ORIGINS.PREVIEW_CONVEX_URL) && html.includes(ORIGINS.PREVIEW_ROUTER_ORIGIN));
  assert.match(readFileSync(join(root, "apps/mobile/dist/_expo/static/js/web/entry-1.js"), "utf8"), /context-mcp-pr7\.example\.workers\.dev\/mcp/);
});

test("the web export is optional, and staging without it says so", () => {
  const dir = artifact({ "web/index.html": null, "web/_expo/static/js/web/entry-1.js": null, "web/assets/__node_modules/.pnpm/font.ttf": null });
  assert.deepEqual(artifactProblems(dir, { sha: SHA }), []);
  assert.deepEqual(stage(dir, mkdtempSync(join(tmpdir(), "main-"))), { web: false });
});

test("an artifact that is not the build's shape is refused before anything is copied", () => {
  assert.notDeepEqual(artifactProblems(artifact(), { sha: "b".repeat(40) }), [], "another commit");
  assert.notDeepEqual(artifactProblems(artifact({ "mcp/index.js": null }), { sha: SHA }), [], "no gateway bundle");
  assert.notDeepEqual(artifactProblems(artifact({ "scripts/evil.mjs": "x" }), { sha: SHA }), [], "a part the build never makes");
  assert.notDeepEqual(artifactProblems(artifact({ "mcp/.env": "CLOUDFLARE_API_BASE_URL=x" }), { sha: SHA }), [], "an env file");
  assert.notDeepEqual(artifactProblems(artifact({ "web/a b.js": "x" }), { sha: SHA }), [], "an odd name");
  const linked = artifact();
  symlinkSync("/etc/passwd", join(linked, "web/passwd"));
  assert.notDeepEqual(artifactProblems(linked, { sha: SHA }), [], "a symbolic link");
  assert.notDeepEqual(artifactProblems(join(tmpdir(), "no-such-artifact"), { sha: SHA }), []);
});

test("fill refuses an origin that is not https, and a placeholder it could not replace", () => {
  const root = mkdtempSync(join(tmpdir(), "main-"));
  stage(artifact({ "web/escaped.js": '"https:\\/\\/ctxph-convex.invalid"' }), root);
  assert.notDeepEqual(fill({ ...ORIGINS, PREVIEW_CONVEX_URL: "http://x" }, root), []);
  const problems = fill(ORIGINS, root);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /escaped\.js: a placeholder was left/);
});

test("a branch's convex.json may only point main's CLI at apps/convex", () => {
  const ours = readFileSync(new URL("../../../convex.json", import.meta.url), "utf8");
  assert.deepEqual(convexJsonProblems(ours), []);
  assert.notDeepEqual(convexJsonProblems(JSON.stringify({ functions: "../../" })), []);
  assert.notDeepEqual(convexJsonProblems(JSON.stringify({ functions: "apps/convex", bundler: {} })), []);
  assert.notDeepEqual(convexJsonProblems(JSON.stringify({ functions: "apps/convex", node: { install: "x" } })), []);
  assert.notDeepEqual(convexJsonProblems("not json"), []);
});

test("the tex-contract version is read as a plain version or not at all", () => {
  assert.equal(texContractVersion('{"version":"0.5.6"}'), "0.5.6");
  assert.equal(texContractVersion('{"version":"0.5.6\\" --var X:y"}'), null);
  assert.equal(texContractVersion("{}"), null);
});
