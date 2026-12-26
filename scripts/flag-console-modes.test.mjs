/** `flag-console-modes.mjs`: only an id and its mode leave the job, and a read it cannot trust fails. */

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FLAG_IDS, LIMIT, modesOf, readRows, table } from "./flag-console-modes.mjs";

const row = (flagId, mode) => ({ _id: "fake_row_id", flagId, mode, updatedAt: 1234567890123, updatedBy: "fake_user_id" });

// Spelt out here a second time: a misspelt id in the script would read as "no row", which lets a flag launch.
const ASKED = [
  "mail.in-notes",
  "notes.app-visibility-in-objects",
  "shares.shared-with-me-in-objects",
  "files.share-cards-in-objects",
  "shares.granted-in-objects",
  "shares.tokens-in-objects",
  "tex.invite-confirm",
  "tex.mail-arrived",
  "pages.context-style",
  "onboarding.text-tex",
  "urls.clean-urls",
  "mcp.mail-footer-markdown",
  "mcp.waiting-prefetch",
  "app.instant-pages",
  "tex.group-rule-a",
  "mcp.review-sheet-once",
  "mcp.review-candidates-only",
  "mcp.authority-markdown-reads",
  "mcp.orient-narrow-listing",
  "mail.agent-mail-app",
  "app.browser-copy",
  "runner.helper-classes",
  "runner.session-diagnostics",
  "files.privacy-from-object",
  "mcp.fetch-one-hop",
  "mcp.check-sweep-behind",
  "mcp.orient-batched-reads",
];

test("asks about exactly these flags", () => {
  assert.deepEqual([...FLAG_IDS], ASKED);
  assert.equal(new Set(FLAG_IDS).size, 27);
});

test("prints ids and modes and nothing else from a row", () => {
  const modes = modesOf([row("urls.clean-urls", "off"), row("other.flag", "everyone")], ["urls.clean-urls", "tex.mail-arrived"]);
  assert.deepEqual(modes, [
    { id: "urls.clean-urls", mode: "off" },
    { id: "tex.mail-arrived", mode: "no row" },
  ]);
  const out = table(modes);
  assert.doesNotMatch(out, /fake_|1234567890123|other\.flag/);
});

test("fails rather than guess a mode", () => {
  assert.throws(() => modesOf([row("a.b", "off"), row("a.b", "everyone")], ["a.b"]), /more than one row/);
  assert.throws(() => modesOf([row("a.b", "secret-value")], ["a.b"]), (error) => !error.message.includes("secret-value"));
});

test("reads the featureFlags table only", () => {
  const calls = [];
  const rows = readRows((args) => {
    calls.push(args);
    return `${JSON.stringify(row("a.b", "people"))}\n`;
  });
  assert.equal(rows.length, 1);
  assert.deepEqual(calls, [["convex", "data", "featureFlags", "--limit", String(LIMIT), "--format", "jsonLines"]]);
});

test("a failed or cut-short read fails without quoting it", () => {
  const failed = () => {
    throw new Error("fake_user_id");
  };
  assert.throws(() => readRows(failed), { message: "reading featureFlags failed" });
  assert.throws(() => readRows(() => `${JSON.stringify(row("a.b", "off"))}\n`.repeat(LIMIT)), /more rows than one read returns/);
});

const good = JSON.stringify(row("a.b", "off"));
const UNEXPECTED = {
  "nothing": "",
  "only blank lines": "\n  \n",
  "plain text": "There are no documents in this table.\n",
  "a JSON array": `[\n${good}\n]\n`,
  "a garbled line after a row": `${good}\nfake_user_id\n`,
  "a cut-off row": `${good}\n{"flagId": "fake_user_id"\n`,
  "a JSON value that is not a row": `${good}\n"fake_user_id"\n`,
  "a renamed id field": `${JSON.stringify({ flag: "a.b", mode: "off" })}\n`,
  "an id that is not text": `${JSON.stringify({ flagId: 7, mode: "off" })}\n`,
  "a row without a mode": `${JSON.stringify({ flagId: "a.b" })}\n`,
  "an unknown mode on a flag nobody asked about": `${good}\n${JSON.stringify(row("other.flag", "fake_user_id"))}\n`,
};

for (const [name, out] of Object.entries(UNEXPECTED)) {
  test(`a read that returns ${name} fails without quoting it`, () => {
    assert.throws(
      () => readRows(() => out),
      (error) => /^featureFlags returned (no rows|a line that is not a flag row)$/.test(error.message),
    );
  });
}

/** The script run as the workflow runs it, with a stand-in `npx` first on PATH. */
function runScript({ stdout, stderr = "", status = 0 }) {
  const dir = mkdtempSync(join(tmpdir(), "flag-modes-"));
  try {
    const npx = join(dir, "npx");
    writeFileSync(
      npx,
      `#!${process.execPath}\nprocess.stdout.write(${JSON.stringify(stdout)});\nprocess.stderr.write(${JSON.stringify(stderr)});\nprocess.exitCode = ${status};\n`,
    );
    chmodSync(npx, 0o755);
    const env = { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, CONVEX_DEPLOY_KEY: "fake-key" };
    delete env.GITHUB_STEP_SUMMARY;
    return spawnSync(process.execPath, [fileURLToPath(new URL("./flag-console-modes.mjs", import.meta.url))], { env, encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a good run prints the table and none of the CLI's stderr", () => {
  const run = runScript({ stdout: `${JSON.stringify(row("urls.clean-urls", "people"))}\n`, stderr: "fake_stderr_line\n" });
  assert.equal(run.status, 0);
  assert.match(run.stdout, /\| urls\.clean-urls \| people \|/);
  assert.doesNotMatch(run.stdout + run.stderr, /fake_/);
});

test("a failed run exits non-zero, prints no table and none of the CLI's stderr", () => {
  for (const answer of [
    { stdout: "", stderr: "fake_stderr_line\n" },
    { stdout: "", stderr: "fake_stderr_line\n", status: 1 },
    { stdout: "fake_user_id\n" },
  ]) {
    const run = runScript(answer);
    assert.equal(run.status, 1);
    assert.equal(run.stdout, "");
    assert.doesNotMatch(run.stderr, /fake_/);
  }
});

test("the workflow is run by hand and only runs the script", () => {
  const workflow = readFileSync(new URL("../.github/workflows/flag-console-modes.yml", import.meta.url), "utf8");
  assert.match(workflow, /^on:\n {2}workflow_dispatch:\n\n/m);
  assert.match(workflow, /environment: production/);
  assert.match(workflow, /^permissions:\n {2}contents: read\n\n/m);
  assert.equal(workflow.match(/permissions:/g).length, 1);
  assert.match(workflow, /^ {4}if: github\.ref == 'refs\/heads\/main'\n/m);
  assert.match(workflow, /run: node \.\.\/\.\.\/scripts\/flag-console-modes\.mjs\n/);
});
