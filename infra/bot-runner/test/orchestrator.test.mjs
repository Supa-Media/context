/**
 * Two asks run in parallel through helpers, and mail that arrives mid-run goes to the orchestrator, not to the next
 * run (`projects/bot-runner/brief.md`, decision 5, option A). Runs the real run command in a shell with a stand-in
 * `claude` that orchestrates as the prompt asks: it reads `next-asks`, starts one background helper per ask before
 * waiting on any, and keeps reading `next-asks` until it says `none`. The helpers record when they start and end.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { inboxCommand, itemsOf, leftoverCommand, pollCommand, runCommand } from "../src/scripts.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// The real run folder belongs to the live run when this suite runs inside a bot's box: a helper running these tests
// once overwrote the run's out.jsonl and exit file, and every Workhorse run ended minutes in (2026-12-17/18). Each
// command runs against a scratch folder instead.
const RUN = mkdtempSync(join(tmpdir(), "bot-runner-run-"));
const shell = (command, env) => execFileSync(command[0], command.slice(1).map((arg) => arg.replaceAll("/tmp/botrun", RUN)), { env, stdio: ["ignore", "pipe", "ignore"] }).toString();

test("two asks run in parallel through helpers, and a mid-run ask reaches a helper in the same run", { skip: process.platform === "win32" }, async () => {
  const bin = mkdtempSync(join(tmpdir(), "bot-runner-bin-"));
  const log = mkdtempSync(join(tmpdir(), "bot-runner-log-"));
  // The stand-in orchestrator: never does an ask itself, only starts helpers and reads its inbox.
  writeFileSync(
    join(bin, "claude"),
    [
      "#!/bin/bash",
      "n=0",
      "while :; do",
      `  asks=$(${RUN}/next-asks 4)`,
      '  [ "$asks" = none ] && break',
      '  while IFS= read -r ask; do',
      '    [ -z "$ask" ] && continue',
      "    n=$((n+1))",
      `    ( echo "start $(date +%s%N) $ask" >> ${log}/helper-$n; sleep 2; echo "end $(date +%s%N)" >> ${log}/helper-$n ) &`,
      '  done <<< "$asks"',
      "done",
      "wait",
      'echo \'{"subtype":"success","is_error":false,"usage":{"input_tokens":1,"output_tokens":1}}\'',
    ].join("\n"),
  );
  chmodSync(join(bin, "claude"), 0o755);
  const env = {
    PATH: `${bin}:${process.env.PATH}`,
    HOME: tmpdir(),
    MODEL: "claude-sonnet-5-5",
    MCP_CONFIG: "{}",
    PROMPT: "orchestrate",
    AGENTS: "{}",
    ITEMS: [JSON.stringify({ type: "mail", note: "a.md" }), JSON.stringify({ type: "mail", note: "b.md" })].join("\n"),
  };

  env.HOME = mkdtempSync(join(tmpdir(), "bot-runner-home-"));
  mkdirSync(join(env.HOME, "work"));
  shell(runCommand().map(arg => arg.replaceAll("/home/bot/work", join(env.HOME, "work"))), env);
  await sleep(1000);
  // Mail that arrives while the orchestrator runs goes to its inbox.
  shell(inboxCommand(), { ...env, ITEM: JSON.stringify({ type: "comment", note: "c.md", from: "@ada" }) });

  let exit = "";
  for (let i = 0; i < 40 && exit === ""; i += 1) {
    await sleep(500);
    exit = shell(pollCommand(), env).trim();
  }
  assert.equal(exit, "0", "the run finished");

  const helpers = readdirSync(log).sort().map((name) => readFileSync(join(log, name), "utf8"));
  assert.equal(helpers.length, 3, "one helper per ask, the mid-run ask included");
  const span = (text) => {
    const [start, end] = text.trim().split("\n").map((line) => Number(line.split(" ")[1]));
    return { start, end, text };
  };
  const [a, b, c] = helpers.map(span);
  assert.ok(a.start < b.end && b.start < a.end, "the two waiting asks ran at the same time");
  assert.match(a.text + b.text, /a\.md/);
  assert.match(a.text + b.text, /b\.md/);
  assert.match(c.text, /c\.md/, "the mid-run ask went to a helper in this run");
  assert.deepEqual(itemsOf(shell(leftoverCommand(), env)), [], "nothing was left for the next run");
});
