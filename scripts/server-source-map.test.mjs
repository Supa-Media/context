/** What the deploy uploads so a server error reads back as our source, and the line list it hands the Worker (SUPA-256). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ourLines, prepare, repoPath, sourcesByLine, upload } from "./server-source-map.mjs";

/** Six bundled lines: two of ours with an unmapped one between, two of a dependency, one with no mapping, one of ours. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "server-map-test-"));
  const out = join(root, "out");
  mkdirSync(out);
  writeFileSync(join(out, "index.js"), "a();\n// apps/mcp/src/a.js\nb();\ndep();\ndep();\n\nc();\n//# sourceMappingURL=index.js.map\n");
  writeFileSync(join(out, "index.js.map"), JSON.stringify({
    version: 3,
    sources: ["../apps/mcp/src/a.js", "../node_modules/.pnpm/dep@1/node_modules/dep/index.js"],
    sourcesContent: ["our source", "their source"],
    names: [],
    mappings: "AAAA;;AACA;ACDA;AACA;;ADCA",
  }));
  return { root, bundle: join(out, "index.js") };
}

test("only lines that are wholly ours are listed", () => {
  const lines = sourcesByLine("AAAA;;AACA;ACDA;AACA;;ADCA");
  assert.deepEqual(lines.map((named) => [...named]), [[0], [], [0], [1], [1], [], [0]]);
  assert.deepEqual(ourLines(lines, (index) => index === 0), [[1, 3], [7, 7]]);
  assert.deepEqual(ourLines(sourcesByLine("AAAA,ICAA"), (index) => index === 0), [], "a line shared with a dependency is not ours");
  assert.throws(() => sourcesByLine("A*A"), /unreadable/);
});

test("sources are named from the repository's root, never this machine's", () => {
  assert.equal(repoPath("../src/a.js", "/home/someone/repo/apps/mcp/out", "/home/someone/repo"), "apps/mcp/src/a.js");
  assert.equal(repoPath("/home/someone/repo/node_modules/dep/i.js", "/x", "/home/someone/repo"), "node_modules/dep/i.js");
  assert.equal(repoPath("/home/someone/repo/apps/mcp/node_modules/dep/i.js", "/x", "/home/someone/repo"), "node_modules/dep/i.js");
  assert.equal(repoPath("/home/someone/elsewhere/a.js", "/x", "/home/someone/repo"), "generated");
});

test("the uploaded copies carry the id the setting names, and no line moves", () => {
  const { root, bundle } = fixture();
  const made = prepare(bundle, root);
  const [, id] = /^index\.js\/([0-9a-f-]{36})\/1-3,7-7$/.exec(made.setting);
  assert.ok(made.bundle.includes(`\n//# chunkId=${id}\n`));
  assert.deepEqual(made.bundle.split("\n").slice(0, 7), readFileSync(bundle, "utf8").split("\n").slice(0, 7));
  const map = JSON.parse(made.map);
  assert.equal(map.chunk_id, id);
  assert.deepEqual(map.sources, ["apps/mcp/src/a.js", "node_modules/dep/index.js"]);
  assert.deepEqual(map.sourcesContent, ["our source", null]);
  assert.ok(!made.map.includes(root));
  assert.equal(prepare(bundle, root).setting, made.setting, "the same build has the same id");
});

test("the setting is handed over only after the upload worked, and the copies are cleaned up", () => {
  const { root, bundle } = fixture();
  let directory;
  const options = { cli: "cli", host: "https://us.posthog.com", name: "context-gateway", release: "abc", env: {}, root };
  const setting = upload(bundle, { ...options, run: (cli, args) => {
    directory = args[args.indexOf("--directory") + 1];
    assert.deepEqual(args.slice(0, 4), ["--host", "https://us.posthog.com", "sourcemap", "upload"]);
    assert.ok(existsSync(join(directory, "index.js")) && existsSync(join(directory, "index.js.map")));
  } });
  assert.match(setting, /^index\.js\//);
  assert.equal(existsSync(directory), false);
  assert.throws(() => upload(bundle, { ...options, run() { throw new Error("refused"); } }), /refused/);
});

for (const { file, name, release } of [
  { file: "deploy-mcp.yml", name: "gateway", release: "context-gateway" },
  { file: "deploy-sentry-worker.yml", name: "worker", release: "context-incident-inbox" },
]) {
  test(`${file} uploads before it deploys, and a failed upload never holds the deploy`, () => {
    const workflow = readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), "utf8");
    const at = workflow.indexOf(`- name: Upload the ${name}'s private source map\n`);
    const deploy = workflow.indexOf(`- name: Deploy ${name}\n`);
    assert.ok(at > 0 && at < deploy);
    const step = workflow.slice(at, deploy);
    assert.match(step, /^ +continue-on-error: true$/m);
    assert.match(step, /^ +timeout-minutes: \d$/m);
    assert.match(step, /wrangler deploy --dry-run --outdir/);
    assert.match(step, new RegExp(`server-source-map\\.mjs "\\$out/\\w+\\.js" ${release} >> "\\$GITHUB_OUTPUT"`));
    assert.match(workflow.slice(deploy), /ERROR_SOURCE_MAP: \$\{\{ steps\.frames\.outputs\.setting \}\}/);
  });
}
