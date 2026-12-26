/** What the deploy uploads so a server error reads back as our source, and the line list it hands the Worker (SUPA-256). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { check, ourLines, prepare, repoPath, sourcesByLine, upload } from "./server-source-map.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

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

test("the deploy takes the setting only for the bundle it is about to ship", () => {
  const { root, bundle } = fixture();
  const { setting } = prepare(bundle, root);
  assert.equal(check(bundle, setting, root), setting);
  assert.throws(() => check(bundle, setting.replace("1-3", "1-4"), root), /another bundle/);
  writeFileSync(bundle, readFileSync(bundle, "utf8").replace("dep();", "dep(1);"));
  assert.throws(() => check(bundle, setting, root), /another bundle/);
});

const read = (name) => readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8");
/** One step, and the shell it runs. */
function stepOf(workflow, name) {
  const text = workflow.split(`      - name: ${name}\n`)[1]?.split(/\n {6}(?:- |# )/)[0];
  // Up to the next key of the step, such as the `env:` that may follow.
  const lines = text?.split(/^ {8}run: /m)[1]?.split(/^ {8}(?=\w)/m)[0].split("\n");
  assert.ok(lines, `${name} must have a run block`);
  const script = lines[0] === "|" ? lines.slice(1).map((line) => line.slice(10)).join("\n") : lines[0];
  return { text, script };
}
const jobOf = (workflow, id) => workflow.split(new RegExp(`^  ${id}:\\n`, "m"))[1].split(/^ {2}[\w-]+:$/m)[0];
/** A folder of stub programs, first on the path. */
function stubs(programs) {
  const dir = mkdtempSync(join(tmpdir(), "server-map-bin-"));
  for (const [name, body] of Object.entries(programs)) writeFileSync(join(dir, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  return dir;
}

for (const works of [true, false]) {
  test(`nothing posthog-cli says reaches the log when it ${works ? "works" : "fails"}`, () => {
    const upload = stepOf(read("upload-server-source-map.yml"), "Upload the map");
    const { bundle } = fixture();
    const temp = mkdtempSync(join(tmpdir(), "server-map-step-"));
    const tools = join(temp, "posthog-tools/node_modules/.bin");
    mkdirSync(tools, { recursive: true });
    mkdirSync(join(temp, "bundle"));
    // From the repository's root, as the job builds it: a source of ours by its real path.
    const map = JSON.parse(readFileSync(`${bundle}.map`, "utf8"));
    map.sources[0] = join(ROOT, "apps/mcp/src/a.js");
    writeFileSync(join(temp, "bundle/index.js"), readFileSync(bundle));
    writeFileSync(join(temp, "bundle/index.js.map"), JSON.stringify(map));
    writeFileSync(join(tools, "posthog-cli"), `#!/bin/bash\ntouch "${temp}/called"\necho PRIVATE-WORDS\necho PRIVATE-WORDS >&2\nexit ${works ? 0 : 1}\n`, { mode: 0o755 });
    const output = join(temp, "output");
    writeFileSync(output, "");
    const ran = spawnSync("bash", ["-c", upload.script], { cwd: ROOT, encoding: "utf8", env: {
      PATH: process.env.PATH, RUNNER_TEMP: temp, GITHUB_OUTPUT: output, GITHUB_SHA: "abc", BUNDLE: "index.js", RELEASE: "context-gateway",
      POSTHOG_PERSONAL_API_KEY: "phx_fake", POSTHOG_PROJECT_ID: "1", EXPO_PUBLIC_POSTHOG_HOST: "",
    } });
    assert.ok(existsSync(join(temp, "called")), "the stub ran");
    assert.equal(ran.status, works ? 0 : 1);
    assert.doesNotMatch(ran.stdout + ran.stderr + readFileSync(output, "utf8"), /PRIVATE-WORDS|phx_fake/);
    assert.match(readFileSync(output, "utf8"), works ? /^setting=index\.js\/[0-9a-f-]{36}\/1-3,7-7\n$/ : /^$/);
  });
}

// An `if:` of `vars.SERVER_SOURCE_MAPS != '0'` skipped the upload whenever the variable was unset, because GitHub
// compares null equal to '0'. So the switch is read in the shell, and this runs that shell.
test("the upload runs unless the variable is 0, so also when nobody set it", () => {
  const workflow = read("upload-server-source-map.yml");
  assert.ok(!/if:.*vars\./.test(workflow), "no if: on a repository variable");
  const { text, script } = stepOf(workflow, "Is this turned on");
  // The later steps read `steps.switch`, and the shell reads this variable: rename either and every step is skipped, or
  // the variable no longer turns anything off, without a failed run to show it.
  assert.match(text, /^ {8}id: switch$/m, "the later steps find this step by its id");
  assert.match(text, /^ {10}SERVER_SOURCE_MAPS: \$\{\{ vars\.SERVER_SOURCE_MAPS \}\}$/m, "the repository variable reaches the shell");
  const on = (value) => {
    const output = join(mkdtempSync(join(tmpdir(), "server-map-switch-")), "output");
    writeFileSync(output, "");
    execFileSync("bash", ["-c", script], { env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, ...value }, stdio: "pipe" });
    return readFileSync(output, "utf8") === "on=true\n";
  };
  assert.equal(on({}), true, "not set");
  assert.equal(on({ SERVER_SOURCE_MAPS: "" }), true, "empty, as GitHub passes an unset variable");
  assert.equal(on({ SERVER_SOURCE_MAPS: "1" }), true);
  assert.equal(on({ SERVER_SOURCE_MAPS: "0" }), false);
  const after = workflow.slice(workflow.indexOf("      - uses: actions/checkout"));
  assert.equal(after.match(/^ {6}- /gm).length, after.match(/^ {8}if: steps\.switch\.outputs\.on == 'true'$/gm).length, "every later step waits for the switch");
});

// The gateway's first upload in production could not build: pnpm reads `./apps/mcp...` as that folder alone, and
// `{apps/mcp}...` as the folder and the workspace packages it bundles. (This job has no pnpm to ask.)
test("the upload installs the workspace packages the bundle holds", () => {
  const { script } = stepOf(read("upload-server-source-map.yml"), "Build the bundle");
  assert.match(script, /^pnpm install --filter "\{\$FOLDER\}\.\.\." --frozen-lockfile$/m);
});

test("the upload job holds PostHog's key and no other secret, and its failure is not the run's", () => {
  const workflow = read("upload-server-source-map.yml");
  const secrets = new Set([...workflow.matchAll(/secrets\.(\w+)/g)].map(([, name]) => name));
  assert.deepEqual([...secrets].sort(), ["EXPO_PUBLIC_POSTHOG_HOST", "POSTHOG_PERSONAL_API_KEY", "POSTHOG_PROJECT_ID"]);
  assert.doesNotMatch(workflow.split("- name: Upload the map\n")[0], /secrets\./, "the unlocked install sees no key");
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /^ {4}continue-on-error: true$/m);
  // A job over its own limit is cancelled, which continue-on-error does not cover: the steps must run out first.
  const limits = [...workflow.matchAll(/^ {8}timeout-minutes: (\d+)$/gm)].map(([, minutes]) => Number(minutes));
  assert.equal(limits.length, workflow.match(/^ {6}- /gm).length, "every step has a limit");
  assert.ok(limits.reduce((sum, minutes) => sum + minutes, 0) <= Number(/^ {4}timeout-minutes: (\d+)$/m.exec(workflow)[1]));
  assert.match(workflow, /value: \$\{\{ jobs\.upload\.outputs\.setting \}\}/);
  assert.match(workflow, /setting: \$\{\{ steps\.upload\.outputs\.setting \}\}/);
});

for (const { file, folder, bundle, name, release } of [
  { file: "deploy-mcp.yml", folder: "apps/mcp", bundle: "index.js", name: "gateway", release: "context-gateway" },
  { file: "deploy-sentry-worker.yml", folder: "infra/sentry-worker", bundle: "worker.js", name: "worker", release: "context-incident-inbox" },
]) {
  test(`${file} hands its Worker the setting, and deploys without one`, () => {
    const workflow = read(file);
    const sourceMap = jobOf(workflow, "source-map");
    assert.match(sourceMap, /uses: \.\/\.github\/workflows\/upload-server-source-map\.yml\n/);
    assert.ok(sourceMap.includes(`folder: ${folder}\n      bundle: ${bundle}\n      release: ${release}\n`));

    // The deploy waits for the map, and never asks how it went.
    const job = jobOf(workflow, "deploy");
    assert.match(job, /^ {4}needs: \[test, source-map\]$/m);
    assert.match(job, /^ {4}if: \$\{\{ !cancelled\(\) && .*needs\.test\.result == 'success'/m);
    assert.doesNotMatch(job, /needs\.source-map\.result|posthog\/cli|posthog-cli|POSTHOG_PERSONAL_API_KEY/);

    const checked = stepOf(job, "Check the uploaded source map is this bundle's");
    assert.match(checked.text, /^ +id: frames$/m);
    assert.match(checked.text, /^ +continue-on-error: true$/m);
    assert.match(checked.text, /UPLOADED: \$\{\{ needs\.source-map\.outputs\.setting \}\}/);
    assert.ok(checked.script.includes(`server-source-map.mjs check "$RUNNER_TEMP/bundle/${bundle}" >> "$GITHUB_OUTPUT"`));

    const deploy = stepOf(job, `Deploy ${name}`);
    assert.ok(job.indexOf("- name: Check the uploaded source map") < job.indexOf(`- name: Deploy ${name}\n`));
    assert.match(job.split(`- name: Deploy ${name}\n`)[1].split("\n      - name: ")[0], /ERROR_SOURCE_MAP: \$\{\{ steps\.frames\.outputs\.setting \}\}/);
    // The step's own shell, with a stub in Wrangler's place, and one for the contract version, which needs the whole git
    // history the deploy checks out and a test's clone may not have.
    const bin = stubs({ pnpm: 'echo "$*"', node: `case "$1" in *tex-contract.mjs) echo 0.16.240;; *) exec "${process.execPath}" "$@";; esac` });
    const run = (setting) => execFileSync("bash", ["-c", deploy.script], { cwd: join(ROOT, folder), encoding: "utf8", env: {
      PATH: `${bin}:${process.env.PATH}`, GITHUB_SHA: "abc", MCP_WRANGLER_CONFIG: "wrangler.toml", POSTHOG_PROJECT_TOKEN: "phc_fake", ERROR_SOURCE_MAP: setting,
    } });
    assert.match(run(`${bundle}/fake/1-9,12-40`), new RegExp(`wrangler deploy.* --var ERROR_SOURCE_MAP:${bundle}/fake/1-9,12-40\\n`));
    const without = run("");
    assert.match(without, /wrangler deploy/);
    if (file === "deploy-mcp.yml") assert.match(without, /--var TEX_CONTRACT_VERSION:0\.16\.240 /);
    assert.doesNotMatch(without, /ERROR_SOURCE_MAP/);
  });
}
