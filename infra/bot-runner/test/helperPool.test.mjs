// Exercise the shipped commands, CLI adapters, ledger and supervisor. No
// credentials or model requests. A serial implementation deadlocks the barrier.
import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  mkdirSync,
} from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { harnesses } from "../src/harnesses.js";
import { resultCommand } from "../src/scripts.js";
// SUPA-317: a fixed box size (Standard-4), so the light-helper count never depends on the machine running the tests.
process.env.BOX_MEMORY_MIB ??= "12288";

// `work helpers` holds its answer while every group runs (HELPERS_HOLD_MS); tests answer at once unless they set it.
process.env.WORK_HELPERS_HOLD_MS = "0";

const fixture = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {setTimeout: sleep} = require("node:timers/promises");
const dir = process.env.DIR;
const cli = path.basename(process.argv[1]);
const input = cli === "agy" ? process.argv.find(v => v.startsWith("--print=")).slice(8)
  : cli === "claude" && ["parent", "quitter"].includes(process.argv[3]) ? process.argv[3] : fs.readFileSync(0, "utf8");
const emit = value => console.log(JSON.stringify(value));
const work = (...args) => JSON.parse(execFileSync("flock",
  ["-w","5",dir+"/work.lock","node",dir+"/context-work.mjs",...args]));
async function run() {
  const n = Number(process.env.INBOX_HELPER_LIMIT);
  if (input === "quitter") {
    // An orchestrator that dispatches, then ends its turn while every helper still runs.
    work("dispatch", "small", ...Array.from({length:n}, (_,i) => [i+":v", "+"]).flat().slice(0,-1));
    for (let i=0;i<100 && fs.readdirSync(dir).filter(f => f.startsWith("started-")).length < n;i++) await sleep(50);
    return "parent quit";
  }
  if (input === "parent") {
    work("dispatch", "small", ...Array.from({length:n}, (_,i) => [i+":v", "+"]).flat().slice(0,-1));
    for (let i=0;i<80;i++) {
      const helpers = work("helpers");
      if (helpers.some(h => h.status === "failed")) throw Error("helper failed");
      if (helpers.length === n && helpers.every(h => h.report === "verified "+h.group)) return "parent done";
      await sleep(75);
    }
    throw Error("helper deadline");
  }
  const group = Number(input.match(/assignments for group (\\d+)/)[1]);
  fs.writeFileSync(dir+"/model-"+group, String(process.env.MODEL));
  fs.writeFileSync(dir+"/work-"+group, String(process.env.ANTHROPIC_CUSTOM_HEADERS));
  fs.writeFileSync(dir+"/started-"+group, String(process.pid));
  if (fs.existsSync(dir+"/slow-helpers")) {
    for (let i=0;i<100 && !fs.existsSync(dir+"/model-exit");i++) await sleep(50);
    await sleep(500);
    return "verified "+group;
  }
  for (let i=0;i<100;i++) {
    if (fs.readdirSync(dir).filter(n => n.startsWith("started-")).length === n) {
      const stats = JSON.parse(fs.readFileSync(dir+"/helper-stats.json","utf8"));
      if (stats.running === n) fs.writeFileSync(dir+"/overlap",String(stats.running));
      if (fs.existsSync(dir+"/overlap")) return "verified "+group;
    }
    await sleep(50);
  }
  throw Error("serial helpers");
}
run().then(response => {
  const usage = {input_tokens: 5, output_tokens: 2};
  if (cli === "agy") emit({event:"result",result:{status:"SUCCESS",response,usage}});
  if (cli === "claude") emit({type:"result",result:response,usage});
  if (cli === "codex") {
    emit({type:"item.completed",item:{type:"agent_message",text:response}});
    emit({type:"turn.completed",usage});
  }
});
`;

for (const [name, adapter] of Object.entries(harnesses)) {
  for (const limit of [1, 2, 6])
    test(
      name + " overlaps " + limit + " configured helpers",
      {
        skip: process.platform !== "linux",
        timeout: 30000,
      },
      async (t) => {
        const base = mkdtempSync(join(tmpdir(), "managed-helpers-"));
        t.after(() => rmSync(base, { recursive: true, force: true }));
        const dir = join(base, "run");
        mkdirSync(dir);
        const local = (s) =>
          s
            .replaceAll("/tmp/botrun", dir)
            .replaceAll("/tmp/agy-private", base + "/private")
            .replaceAll(
              "/usr/local/lib/context-work.mjs",
              dir + "/context-work.mjs",
            )
            .replaceAll(
              "/usr/local/lib/helperPool.mjs",
              dir + "/helperPool.mjs",
            )
            .replaceAll(
              "sudo -n -u agy /usr/local/bin/agy-run",
              "node " + dir + "/agy-headless.mjs",
            );
        for (const file of ["work.mjs", "personFirst.mjs", "steers.mjs", "coordinatorLedger.mjs", "keepBusy.mjs", "blockers.mjs", "workHints.mjs", "helperPool.mjs", "worktrees.mjs", "helperWorktrees.cjs", "managedHelperNote.mjs", "helperMessages.mjs", "threads.mjs", "scrub.mjs", "oomVictims.mjs", "threadRecords.mjs", "threadMore.mjs", "codexUsage.mjs", "threadSteps.mjs", "waits.mjs", "threadWaits.mjs", "threadMessages.mjs", "peopleNote.mjs", "agy-headless.mjs", "budget.mjs", "heavy-lock.sh"])
          writeFileSync(
            join(dir, file === "work.mjs" ? "context-work.mjs" : file),
            local(
              readFileSync(new URL("../src/" + file, import.meta.url), "utf8"),
            ),
          );
        for (const cli of ["claude", "codex", "agy"])
          writeFileSync(join(base, cli), fixture, { mode: 0o755 });
        const config = JSON.stringify({
          mcpServers: { context: { url: "https://test.invalid" } },
        });
        writeFileSync(dir + "/mcp.json", config);
        writeFileSync(dir + "/prompt.txt", "parent");
        const tasks = Array.from({ length: limit }, (_, i) => ({
          id: String(i),
          version: "v",
          kind: "doc",
          note: "projects/card-" + i + "/about.md",
          disposition: "actionable",
        }));
        writeFileSync(
          dir + "/tasks.json",
          JSON.stringify({
            view: { tasks },
            jobs: {},
            forms: {},
            urgent: [],
            helperLimit: limit,
          }),
        );
        const env = {
          PATH: base + ":" + process.env.PATH,
          HOME: base,
          DIR: dir,
          MODEL: "fixture",
          HELPER_MODELS: JSON.stringify({ small: "fixture-small", medium: "fixture-medium", large: "fixture-large" }),
          UNIFIED_INBOX: "1",
          INBOX_HELPER_LIMIT: String(limit),
          MCP_CONFIG: config,
          AGENTS: JSON.stringify({ helper: { prompt: "fixture helper" } }),
        };
        const shell = (script) =>
          promisify(execFile)("bash", ["-c", local(script)], {
            env,
            cwd: base,
            timeout: 25000,
          });
        await shell(adapter.command(20));
        const result = JSON.parse((await shell(resultCommand()[2])).stdout);
        assert.equal(Number(readFileSync(dir+"/overlap","utf8")), limit);
        // What its answers are counted on goes with its own requests (`answerCount.js`).
        assert.equal(readFileSync(dir+"/work-1","utf8"), "x-context-work: t-1 card-0");
        // The first group was dispatched small, the rest with no class (medium), each on that class's model.
        assert.equal(readFileSync(dir+"/model-1","utf8"), "fixture-small");
        if (limit > 1) assert.equal(readFileSync(dir+"/model-2","utf8"), "fixture-medium");
        assert.deepEqual(JSON.parse(readFileSync(dir+"/helper-stats.json","utf8")).models, limit > 1 ? { "fixture-small": 1, "fixture-medium": limit - 1 } : { "fixture-small": 1 });
        const { usageByModel } = JSON.parse(readFileSync(dir+"/helper-stats.json","utf8"));
        assert.deepEqual(Object.entries(usageByModel).map(([model, used]) => [model, used.input_tokens, used.output_tokens]).sort(),
          limit > 1 ? [["fixture-medium", 5 * (limit - 1), 2 * (limit - 1)], ["fixture-small", 5, 2]] : [["fixture-small", 5, 2]]);
        assert.equal(JSON.parse(readFileSync(dir+"/helper-stats.json","utf8")).running, 0);
        assert.deepEqual(result.helpers, [limit, limit, 0]);
        // The model's own output is counted, so a run with no transcript still shows whether it wrote anything.
        assert.ok(result.outRows >= 1 && result.outBytes > 0);
        // Which kinds of rows the model wrote, by type and subtype only.
        assert.ok(Array.isArray(result.outTypes) && result.outTypes.length >= 1);
        // A short output names its fields (identifiers only), and the error log gives its size and category.
        assert.ok(Array.isArray(result.outKeys) && result.outKeys.includes("type"));
        assert.equal(typeof result.errBytes, "number");
        assert.equal(typeof result.errClass, "string");
        assert.equal(result.usage.input_tokens, 5 * (limit + 1));
        assert.equal(
          new Set(
            tasks.map((_, i) =>
              readFileSync(dir + "/started-" + (i + 1), "utf8"),
            ),
          ).size,
          limit,
        );
      },
    );
}

for (const [name, adapter] of Object.entries(harnesses))
  test(
    name + " lets running helpers finish when the orchestrator ends its turn early",
    { skip: process.platform !== "linux", timeout: 30000 },
    async (t) => {
      const limit = 2;
        const base = mkdtempSync(join(tmpdir(), "managed-helpers-"));
        t.after(() => rmSync(base, { recursive: true, force: true }));
        const dir = join(base, "run");
        mkdirSync(dir);
        const local = (s) =>
          s
            .replaceAll("/tmp/botrun", dir)
            .replaceAll("/tmp/agy-private", base + "/private")
            .replaceAll(
              "/usr/local/lib/context-work.mjs",
              dir + "/context-work.mjs",
            )
            .replaceAll(
              "/usr/local/lib/helperPool.mjs",
              dir + "/helperPool.mjs",
            )
            .replaceAll(
              "sudo -n -u agy /usr/local/bin/agy-run",
              "node " + dir + "/agy-headless.mjs",
            );
        for (const file of ["work.mjs", "personFirst.mjs", "steers.mjs", "coordinatorLedger.mjs", "keepBusy.mjs", "blockers.mjs", "workHints.mjs", "helperPool.mjs", "worktrees.mjs", "helperWorktrees.cjs", "managedHelperNote.mjs", "helperMessages.mjs", "threads.mjs", "scrub.mjs", "oomVictims.mjs", "threadRecords.mjs", "threadMore.mjs", "codexUsage.mjs", "threadSteps.mjs", "waits.mjs", "threadWaits.mjs", "threadMessages.mjs", "peopleNote.mjs", "agy-headless.mjs", "budget.mjs", "heavy-lock.sh"])
          writeFileSync(
            join(dir, file === "work.mjs" ? "context-work.mjs" : file),
            local(
              readFileSync(new URL("../src/" + file, import.meta.url), "utf8"),
            ),
          );
        for (const cli of ["claude", "codex", "agy"])
          writeFileSync(join(base, cli), fixture, { mode: 0o755 });
        const config = JSON.stringify({
          mcpServers: { context: { url: "https://test.invalid" } },
        });
        writeFileSync(dir + "/mcp.json", config);
        writeFileSync(dir + "/prompt.txt", "quitter");
        writeFileSync(dir + "/slow-helpers", "");
        const tasks = Array.from({ length: limit }, (_, i) => ({
          id: String(i),
          version: "v",
          kind: "doc",
          note: i + ".md",
          disposition: "actionable",
        }));
        writeFileSync(
          dir + "/tasks.json",
          JSON.stringify({
            view: { tasks },
            jobs: {},
            forms: {},
            urgent: [],
            helperLimit: limit,
          }),
        );
        const env = {
          PATH: base + ":" + process.env.PATH,
          HOME: base,
          DIR: dir,
          MODEL: "fixture",
          HELPER_MODELS: JSON.stringify({ small: "fixture-small", medium: "fixture-medium", large: "fixture-large" }),
          UNIFIED_INBOX: "1",
          INBOX_HELPER_LIMIT: String(limit),
          MCP_CONFIG: config,
          AGENTS: JSON.stringify({ helper: { prompt: "fixture helper" } }),
        };
        const shell = (script) =>
          promisify(execFile)("bash", ["-c", local(script)], {
            env,
            cwd: base,
            timeout: 25000,
          });
        await shell(adapter.command(20));
      const stats = JSON.parse(readFileSync(dir + "/helper-stats.json", "utf8"));
      assert.equal(stats.started, limit);
      assert.equal(stats.failed, 0);
      assert.equal(stats.running, 0);
      for (let group = 1; group <= limit; group++)
        assert.equal(JSON.parse(readFileSync(dir + "/helper-" + group + ".json", "utf8")).status, "done");
      // The next run reconciles what the helpers did after the orchestrator left.
      readFileSync(dir + "/continue");
    },
  );
