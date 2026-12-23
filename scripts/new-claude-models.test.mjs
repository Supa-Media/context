import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import botRunner from "../packages/shared/src/botRunner.cjs";
import { modelsOnPage, newModels, reportOf } from "./new-claude-models.mjs";

const page = (...rows) => [
  "## Model pricing",
  "",
  "| Model | Base input tokens | 5m cache writes | 1h cache writes | Cache hits and refreshes | Output tokens |",
  "| :---- | :---- | :---- | :---- | :---- | :---- |",
  ...rows.map(([name, input, output]) => `| ${name} | $${input} / MTok | $1 / MTok | $1 / MTok | $1 / MTok<sup>1</sup> | $${output} / MTok |`),
  "",
  "| Model | Batch input | Batch output |",
  "| :---- | :---- | :---- |",
  "| Claude Opus 9 | $1 / MTok | $1 / MTok |",
].join("\n");
const listed = (...ids) => ids.map((id) => ({ id, provider: "anthropic" }));
const idsOf = (models) => models.map((model) => model.id);

test("a later version is new, with its ID and price; an older one left out on purpose is not", () => {
  const missing = newModels(modelsOnPage(page(["Claude Opus 5.6", 4, 20], ["Claude Opus 5.5", 4, 20], ["Claude Opus 5", 5, 25])), listed("claude-opus-5-5"));
  assert.deepEqual(idsOf(missing), ["claude-opus-5-6"]);
  assert.match(reportOf(missing), /Claude Opus 5\.6 \(`claude-opus-5-6`\), \$4 in \/ \$20 out/);
});

test("versions compare as numbers, and a whole number is a version", () => {
  const onPage = modelsOnPage(page(["Claude Opus 5.9", 4, 20], ["Claude Opus 5.10", 4, 20], ["Claude Sonnet 6", 2, 10]));
  assert.deepEqual(idsOf(newModels(onPage, listed("claude-opus-5-9", "claude-sonnet-5-6"))), ["claude-opus-5-10", "claude-sonnet-6"]);
});

test("a family the picker has never listed is new", () => {
  assert.deepEqual(idsOf(newModels(modelsOnPage(page(["Claude Opus 5.6", 4, 20], ["Claude Ballad 1", 1, 2])), listed("claude-opus-5-6"))), ["claude-ballad-1"]);
});

test("retired and limited models are skipped, and a model priced by prompt length counts once at its base price", () => {
  const onPage = modelsOnPage(page(
    ["Claude Mythos 5.2 ([limited availability](https://example.test))", 8, 40],
    ["Claude Opus 4.1 ([retired, except on Bedrock](https://example.test))", 15, 75],
    ["Claude Haiku 5.5 (for prompts up to 100,000 tokens)", 0.1, 0.5],
    ["Claude Haiku 5.5 (for prompts over 100,000 tokens)", 0.5, 2.5],
  ));
  assert.deepEqual(onPage.map(({ id, inPerM, outPerM }) => [id, inPerM, outPerM]), [["claude-haiku-5-5", 0.1, 0.5]]);
});

test("a page it can't read is an error, never 'nothing new'", () => {
  assert.throws(() => modelsOnPage("<html>Moved</html>"), /no model table/);
  assert.throws(() => modelsOnPage(page(["Opus, the sixth", 4, 20])), /row this check can't read/);
  assert.throws(() => newModels(modelsOnPage(page()), listed("claude-opus-5-6")), /means nothing/);
});

test("nothing new reports nothing, and every Claude model in the real picker list can be read", () => {
  assert.equal(reportOf([]), "");
  const claude = botRunner.MODELS.filter((model) => model.provider === "anthropic");
  const rows = claude.map((model) => [model.label, model.inPerM, model.outPerM]);
  assert.deepEqual(newModels(modelsOnPage(page(...rows)), botRunner.MODELS), []);
});

/** The issue step's own shell from `new-claude-models.yml`, run with a stub `gh`; answers the `gh` calls it made. */
function issueStep({ report, open = "" }) {
  const workflow = readFileSync(new URL("../.github/workflows/new-claude-models.yml", import.meta.url), "utf8");
  const step = workflow.split("- name: Open, update or close the issue")[1];
  const script = step.split("run: |\n")[1].replace(/^ {10}/gm, "");
  const dir = mkdtempSync(join(tmpdir(), "new-claude-models-"));
  try {
    writeFileSync(join(dir, "report.md"), report);
    writeFileSync(join(dir, "calls"), "");
    writeFileSync(join(dir, "gh"), `#!/usr/bin/env bash\necho "$*" >> calls\nif [ "$1 $2" = "issue list" ]; then echo "${open}"; fi\n`, { mode: 0o755 });
    execFileSync("bash", ["-c", script], { cwd: dir, env: { PATH: `${dir}:${process.env.PATH}` } });
    return readFileSync(join(dir, "calls"), "utf8").split("\n").filter((call) => call && !call.startsWith("issue list"));
  } finally {
    rmSync(dir, { recursive: true });
  }
}

test("the workflow opens one issue, updates the open one, and closes it once the list has caught up", () => {
  const opened = issueStep({ report: "a model" });
  assert.match(opened[0], /^label create new-claude-model /);
  assert.match(opened[1], /^issue create .*--label new-claude-model .*--body-file report\.md$/);
  assert.equal(opened.length, 2);
  assert.deepEqual(issueStep({ report: "a model", open: "7" }), ["issue edit 7 --body-file report.md"]);
  const closed = issueStep({ report: "", open: "7" });
  assert.equal(closed.length, 1);
  assert.match(closed[0], /^issue close 7 /);
  assert.deepEqual(issueStep({ report: "" }), []);
});
