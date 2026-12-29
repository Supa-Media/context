/**
 * Repository pulls and the setup script run beside the bot, not before it (Dev, 2026-12-21: a chat reply waited ~60s
 * on them), and the run still ends only after they finish, with their outcome in `prepare`. Runs the real run command
 * in a shell with a stand-in `claude` that records whether preparation had finished when it started.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { pollCommand, runCommand } from "../src/scripts.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// A scratch run folder, never the live one (see orchestrator.test.mjs).
const RUN = mkdtempSync(join(tmpdir(), "bot-runner-prep-"));
const shell = (command, env) => execFileSync(command[0], command.slice(1).map((arg) => arg.replaceAll("/tmp/botrun", RUN)), { env, stdio: ["ignore", "pipe", "ignore"] }).toString();

test("the bot starts while setup runs, and the run ends after setup finishes", { skip: process.platform === "win32" }, async () => {
  const bin = mkdtempSync(join(tmpdir(), "bot-runner-bin-"));
  const seen = join(bin, "seen");
  writeFileSync(
    join(bin, "claude"),
    [
      "#!/bin/bash",
      `if [ -e ${RUN}/prepare ]; then echo prepared > ${seen}; else echo starting > ${seen}; fi`,
      'echo \'{"subtype":"success","is_error":false,"usage":{"input_tokens":1,"output_tokens":1}}\'',
    ].join("\n"),
  );
  chmodSync(join(bin, "claude"), 0o755);
  const home = mkdtempSync(join(tmpdir(), "bot-runner-home-"));
  mkdirSync(join(home, "work"));
  const env = {
    PATH: `${bin}:${process.env.PATH}`,
    HOME: home,
    MODEL: "claude-sonnet-5-5",
    MCP_CONFIG: "{}",
    PROMPT: "work",
    AGENTS: "{}",
    ITEMS: JSON.stringify({ type: "mail", note: "a.md" }),
    REPOS: "",
    SETUP: "sleep 3",
  };

  const started = Date.now();
  shell(runCommand().map((arg) => arg.replaceAll("/home/bot/work", join(home, "work"))), env);
  let exit = "";
  for (let i = 0; i < 40 && exit === ""; i += 1) {
    await sleep(250);
    exit = shell(pollCommand(), env).trim();
  }
  assert.equal(exit, "0", "the run finished");
  assert.equal(readFileSync(seen, "utf8").trim(), "starting", "the bot started before setup finished");
  assert.ok(Date.now() - started >= 3000, "the run waited for setup");
  assert.ok(existsSync(join(RUN, "repos-ready")), "the repository marker is written before setup finishes");
  assert.ok(existsSync(join(RUN, "prepare")), "setup's outcome was written");
  assert.equal(readFileSync(join(RUN, "prepare"), "utf8"), "ok");
});
