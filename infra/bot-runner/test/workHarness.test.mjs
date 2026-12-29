// Exercise the actual shell, permission-shaped work replies, run command and
// continuation signal together. Keep these tests isolated from /tmp/botrun.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { workList } from "../../../apps/mcp/src/orient/workList.js";
import { resultCommand, runCommand, mcpConfigOf, leftoverCommand, itemsOf } from "../src/scripts.js";
// SUPA-317: a fixed box size (Standard-4), so the light-helper count never depends on the machine running the tests.
process.env.BOX_MEMORY_MIB ??= "12288";

for (const scenario of ["withdrawn", "complete", "skipped", "failed", "combined", "poolFailed", "restarted"]) {
  test("managed bot launch with " + scenario + " work", { skip: process.platform !== "linux" }, async (t) => {
    const base = mkdtempSync(join(tmpdir(), "check-fleet-"));
    const dir = join(base, "run");
    let checks = 0;
    const server = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      const { params } = JSON.parse(body);
      const items = scenario === "withdrawn" ? [] : [{ kind: "doc", note: "project.md", thread: "lifecycle:code" }];
      const result = await workList("worker", { items, cursor: 10 }, params.arguments);
      checks++;
      // "restarted": a deploy restarts the gateway as the run starts, so its first read fails (SUPA-242, piece 4).
      const down = scenario === "failed" || (scenario === "combined" && checks > 1) || (scenario === "restarted" && checks === 1);
      res.writeHead(down ? 503 : 200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ result }));
    });
    server.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    t.after(() => {
      server.close();
      rmSync(base, { recursive: true, force: true });
    });
    const url = "http://127.0.0.1:" + server.address().port + "/mcp";
    const env = {
      PATH: base + ":" + process.env.PATH,
      HOME: base,
      MODEL: "fake",
      ITEMS: '{"type":"wake","unified":"1"}',
      MCP_CONFIG: mcpConfigOf(url),
      PROMPT: "test",
      AGENTS: JSON.stringify({ helper: { prompt: "test helper" } }),
      INBOX_BOT: "worker",
      UNIFIED_INBOX: "1",
      // Only "restarted" waits out a restart; the others keep the switch off to prove the exit 75 fallback quickly.
      RESTART_RETRY: scenario === "restarted" ? "1" : "0",
    };
    const local = (text) =>
      text
        .replaceAll("/tmp/botrun", dir)
        .replaceAll("/home/bot/work", base)
        .replaceAll("/usr/local/lib/helperPool.mjs", base + "/helperPool.mjs")
        .replaceAll("/usr/local/lib/context-work.mjs", base + "/context-work.mjs");
    writeFileSync(join(base, "helperPool.mjs"), scenario === "poolFailed" ? "process.exit(1)" : local(readFileSync(new URL("../src/helperPool.mjs", import.meta.url), "utf8")));
    writeFileSync(join(base, "managedHelperNote.mjs"), readFileSync(new URL("../src/managedHelperNote.mjs", import.meta.url), "utf8"));
    writeFileSync(join(base, "helperMessages.mjs"), readFileSync(new URL("../src/helperMessages.mjs", import.meta.url), "utf8"));
    writeFileSync(join(base, "context-work.mjs"), local(readFileSync(new URL("../src/work.mjs", import.meta.url), "utf8")));
    writeFileSync(join(base, "personFirst.mjs"), readFileSync(new URL("../src/personFirst.mjs", import.meta.url), "utf8"));
    // SUPA-317: work.mjs counts light helpers through budget.mjs and the box's lock script, installed beside it.
    for (const file of ["budget.mjs", "heavy-lock.sh", "steers.mjs", "coordinatorLedger.mjs", "keepBusy.mjs", "blockers.mjs", "workHints.mjs", "threads.mjs", "scrub.mjs", "oomVictims.mjs", "threadRecords.mjs", "threadMore.mjs", "codexUsage.mjs", "threadSteps.mjs", "waits.mjs", "threadWaits.mjs", "threadMessages.mjs", "peopleNote.mjs", "worktrees.mjs", "helperWorktrees.cjs"]) writeFileSync(join(base, file), readFileSync(new URL("../src/" + file, import.meta.url), "utf8"));
    writeFileSync(
      join(base, "claude"),
      local(
        [
          "#!/bin/bash",
          "set -e",
          "touch /tmp/botrun/model-started",
          'key=$(/tmp/botrun/work list | node -p \'JSON.parse(require("fs").readFileSync(0,"utf8"))[0].claim\')',
          '/tmp/botrun/work claim "$key"',
          scenario === "combined" ? "exit 1" : ["complete", "restarted"].includes(scenario) ? '/tmp/botrun/work verified "$key" "test report passed"' : "true",
        ].join("\n"),
      ),
      { mode: 0o755 },
    );
    const shell = (command) => execFileSync("bash", ["-c", local(command[2])], { env, stdio: ["ignore", "pipe", "ignore"] }).toString();
    shell(runCommand());
    for (let i = 0; i < 300 && !existsSync(dir + "/exit"); i++) await wait(50);
    assert.equal(readFileSync(dir + "/exit", "utf8").trim(), ["failed","poolFailed"].includes(scenario) ? "75" : scenario === "combined" ? "1" : "0");
    const details = JSON.parse(shell(resultCommand()));
    if (scenario === "poolFailed") {
      assert.equal(details.modelExit, 0);
      assert.equal(details.poolFailed, true);
      assert.equal(details.inboxStage, undefined);
    } else if (scenario === "combined") {
      assert.equal(details.modelExit, 1);
      assert.equal(details.inboxStage, "end");
      assert.equal(details.inboxCode, "http-503");
    } else if (scenario === "failed") {
      assert.equal(details.inboxStage, "start");
      assert.equal(details.modelExit, undefined);
    } else {
      assert.equal(details.inboxStage, undefined);
    }
    assert.equal(existsSync(dir + "/model-started"), ["complete", "skipped", "combined", "poolFailed", "restarted"].includes(scenario));
    assert.equal(
      itemsOf(shell(leftoverCommand())).some((item) => item.type === "continuation"),
      ["failed", "skipped", "combined", "poolFailed"].includes(scenario),
    );
  });
}
