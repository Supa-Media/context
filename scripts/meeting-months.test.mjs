import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

test("meeting-months.yml defaults to preview, pages counts only and stops on failure", () => {
  const dir = mkdtempSync(join(tmpdir(), "meeting-months-"));
  const output = join(dir, "out");
  writeFileSync(join(dir, "npx"), `#!/bin/sh
case "$4" in
  '{"meetingMonths":true,"dryRun":true}') echo '{"files":3,"changed":1,"review":0,"skipped":0,"failed":0,"cursor":"hidden","done":false}';;
  '{"meetingMonths":true,"dryRun":true,"cursor":"hidden"}') echo '{"files":2,"changed":1,"review":1,"skipped":0,"failed":0,"done":true}';;
  '{"meetingMonths":true,"dryRun":false}') echo '{"files":0,"changed":0,"review":0,"skipped":0,"failed":1,"done":false}';;
  *) exit 1;;
esac`, { mode: 0o755 });
  const run = dry => spawnSync(process.execPath, [new URL("./meeting-months.mjs", import.meta.url).pathname], {
    encoding: "utf8", env: { PATH: dir, DRY_RUN: dry, GITHUB_OUTPUT: output },
  });
  const preview = run(undefined);
  assert.equal(preview.status, 0);
  assert.equal(readFileSync(output, "utf8"), "counts=changed 2, files 5, skipped 0, review 1, failed 0\n");
  assert.equal(run("false").status, 1);
});
