import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import shared from "../../../packages/shared/src/botRunner.cjs";
import { harnessOf, harnesses } from "../src/harnesses.js";
import { lifecycle, reportExecution } from "../src/lifecycle.js";
import { pollCommand } from "../src/scripts.js";
import { keepWorkspace } from "../src/workspace.js";

test("every supported harness registers a launcher, prompt and standalone reader", () => {
  assert.deepEqual(Object.keys(harnesses).sort(), [...shared.CLOUD_HARNESSES].sort());
  for (const id of shared.CLOUD_HARNESSES) {
    for (const method of ["command", "prompt", "readEvents"]) assert.equal(typeof harnessOf(id)[method], "function");
  }
  assert.equal(harnessOf(), harnessOf("claude-code"));
  for (const id of ["constructor", "__proto__", null, "", ["codex"]]) assert.equal(harnessOf(id), null);
});

test("poll reports only progress codes until the exit marker appears", t => {
  const dir = mkdtempSync(join(tmpdir(), "runner-stage-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const read = () => execFileSync("bash", ["-c", pollCommand(true)[2].replaceAll("/tmp/botrun", dir)], { encoding: "utf8" }).trim();
  assert.equal(read(), "");
  writeFileSync(join(dir, "preparing"), "");
  assert.equal(read(), "preparing");
  writeFileSync(join(dir, "prepare"), "private-setup-output");
  assert.equal(read(), "executing");
  writeFileSync(join(dir, "exit"), "75");
  assert.equal(read(), "75");
});

test("background failures, skipped work and missing markers are distinct and redacted", () => {
  for (const [prep, result, exit, phase, expected] of [
    ["repos", { modelExit: 1 }, 1, null, ["repo_failed", "cli_error"]],
    ["setup:124", { modelExit: 0 }, 0, null, ["setup_timeout", "completed"]],
    ["setup:2", { modelExit: 137 }, 137, null, ["setup_failed", "timeout"]],
    ["ok", { codexFailure: "private-output", modelExit: 0 }, 1, null, ["prepared", "cli_error"]],
    ["idle", {}, 0, null, ["idle", "idle"]],
    ["", { inboxStage: "start" }, 75, null, ["inbox_failed", "inbox_failed"]],
    ["private-output", {}, 0, null, ["missing_marker", "missing_marker"]],
    ["", {}, null, "preparing", ["timeout", "timeout"]],
  ]) {
    const events = [];
    const report = lifecycle(e => events.push(e), "codex");
    reportExecution(report, prep, result, exit, true, phase);
    report("execute", "failed", "private-output");
    lifecycle(e => events.push(e), "private-output")("execute", "ok", "completed");
    assert.deepEqual(events.map(e => e.reason), expected);
    assert.doesNotMatch(JSON.stringify(events), /private-output/);
  }
});

test("credential cleanup and snapshot failures are distinct, even when the sink throws", async () => {
  for (const failure of ["secret", "sweep", "snapshot", "none"]) {
    const events = [];
    const report = lifecycle(event => { events.push(event); throw Error("private-sink"); }, "codex");
    let snapshots = 0;
    const box = {
      images: { base: "fixture" }, running: true,
      exec: async () => {
        if (failure === "sweep") throw Error("private-sweep");
        return { exitCode: failure === "secret" ? 3 : 0 };
      },
      snapshotContainer: async () => {
        snapshots++;
        if (failure === "snapshot") throw Error("private-snapshot");
        return { id: "private-handle" };
      },
    };
    const result = await keepWorkspace(box, { get: async (key) => key === "boxImage" ? "fixture" : null, put: async () => {} }, { harness: "codex", report });
    assert.equal(result.kept, failure === "none");
    assert.equal(snapshots, ["secret", "sweep"].includes(failure) ? 0 : 1);
    assert.deepEqual(events.filter(e => e.outcome !== "started").map(e => e.reason), {
      secret: ["secret_check", "cleanup_failed"], sweep: ["sweep_failed", "cleanup_failed"],
      snapshot: ["clean", "snapshot_failed"], none: ["clean", "saved"],
    }[failure]);
    assert.doesNotMatch(JSON.stringify(events), /private/);
  }
});
