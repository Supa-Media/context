/**
 * The auto-merge sweep's own decisions (`.github/workflows/auto-merge-on-ready.yml`), run as the workflow runs them.
 *
 * The sweep holds `GH_ADMIN_TOKEN` and turns auto-merge on for every ready pull request into main that is not held, so
 * what counts as held is a control a person relies on (CLAUDE.md: "Skip a pull request Nora said to hold"). That rule
 * was rewritten twice in one evening — #272 ignored switch-offs by the sweep's own login, #276 found that the token
 * shares an account with people and agents and decided by the **label state at each switch-off** instead — and it had
 * no test either time. This is that test.
 *
 * It pins four things, one of them a non-decision: **a timeline read that fails must not read as "nobody held it"**.
 * The sweep's shape makes that true by having no `|| true` on the read, so a failure aborts the job under
 * `set -euo pipefail`; a later edit that adds one back would switch auto-merge on against a person's hold.
 *
 * The step's own shell is extracted and run with a stub `gh` on PATH, so this tests the workflow's text rather than a
 * copy of it. Every value here is obviously fake.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const WORKFLOW = ".github/workflows/auto-merge-on-ready.yml";

/** The sweep step's `run: |` block, dedented. */
function sweepScript() {
  const text = read(WORKFLOW);
  const at = text.indexOf("run: |");
  assert.notEqual(at, -1, "the sweep step must have a run block");
  const lines = text.slice(text.indexOf("\n", at) + 1).split("\n");
  const indent = lines[0].length - lines[0].trimStart().length;
  const body = [];
  for (const line of lines) {
    if (line.trim() !== "" && line.length - line.trimStart().length < indent) break;
    body.push(line.slice(indent));
  }
  return body.join("\n");
}

/** One timeline event as the sweep asks for it (`--jq '.[] | {event, label}'`). */
const event = (name, label = "") => JSON.stringify({ event: name, label });

/**
 * The sweep run with a stub `gh`, over one open pull request (#7: ready, unheld, auto-merge off).
 * `timeline` is the lines the timeline read answers, or "fails" for a read that errors.
 */
function sweep(timeline, { token = "fake-token" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "sweep-"));
  const gh = join(dir, "gh");
  writeFileSync(
    gh,
    [
      "#!/usr/bin/env bash",
      'if [[ "$*" == *"/pulls?"* ]]; then',
      // The held-by-label loop asks first and finds nothing; then the ready list answers #7.
      '  if [[ "$*" == *"auto_merge != null"* ]]; then exit 0; fi',
      "  echo 7; exit 0",
      "fi",
      'if [[ "$*" == *"/timeline?"* ]]; then',
      '  if [ "$TIMELINE" = "fails" ]; then echo "gh: could not read the timeline" >&2; exit 1; fi',
      '  printf "%s" "$TIMELINE"; exit 0',
      "fi",
      'if [ "$1 $2" = "pr merge" ]; then echo "MERGE-CALLED $*"; exit 0; fi',
      'echo "unexpected gh $*" >&2; exit 1',
    ].join("\n"),
    "utf8",
  );
  chmodSync(gh, 0o755);
  const script = join(dir, "sweep.sh");
  writeFileSync(script, sweepScript(), "utf8");
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, GH_TOKEN: token, GITHUB_REPOSITORY: "owner/repo", TIMELINE: timeline };
  try {
    return { out: execFileSync("bash", [script], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }), failed: false };
  } catch (error) {
    return { out: `${error.stdout ?? ""}`, failed: true };
  }
}

test("a switch-off with no hold label on holds the pull request", () => {
  const { out, failed } = sweep(`${event("auto_merge_disabled")}\n`);
  assert.equal(failed, false);
  assert.match(out, /#7: auto-merge was switched off before; left alone\./);
  assert.doesNotMatch(out, /MERGE-CALLED/);
});

test("a switch-off made while a hold label was on does not count, so the sweep turns auto-merge on", () => {
  // #276: the sweep's own switch-off happens with the hold label on, and removing the label brings the PR back.
  const timeline = [event("labeled", "hold:billy:2026-12-05"), event("auto_merge_disabled"), event("unlabeled", "hold:billy:2026-12-05")].join("\n");
  const { out, failed } = sweep(`${timeline}\n`);
  assert.equal(failed, false);
  assert.match(out, /MERGE-CALLED pr merge 7 .*--auto --squash/);
  assert.match(out, /#7: auto-merge on/);
});

test("a label that is not a hold does not excuse a switch-off", () => {
  const timeline = [event("labeled", "documentation"), event("auto_merge_disabled")].join("\n");
  const { out } = sweep(`${timeline}\n`);
  assert.match(out, /left alone/);
  assert.doesNotMatch(out, /MERGE-CALLED/);
});

test("a timeline read that fails stops the sweep rather than counting as nobody holding it", () => {
  // The read carries no `|| true`, so the failure aborts the job: a pull request a person switched off is never
  // switched back on because an API call errored. Adding `|| true` back here would reverse that.
  const { out, failed } = sweep("fails");
  assert.equal(failed, true, "the sweep must not finish on a failed timeline read");
  assert.doesNotMatch(out, /MERGE-CALLED/, "and it must not have switched auto-merge on");
});

test("no token at all leaves auto-merge to the authors", () => {
  const { out, failed } = sweep("", { token: "" });
  assert.equal(failed, false);
  assert.match(out, /no GH_ADMIN_TOKEN; auto-merge left to authors/);
});
