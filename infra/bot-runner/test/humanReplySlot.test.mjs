// Reserved parallel human-reply slot (HUMAN_REPLY_SLOT): when a person writes while a bot is busy in an ordinary
// background run, the runner hands the signal to a single locked fast-model worker outside helper_limit, falling back
// cleanly to /tmp/botrun/inbox whenever the slot is absent, disabled, or fails.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { register } from "node:module";

register(new URL("./stubs/loader.mjs", import.meta.url).href);
const { BotRunner } = await import("../src/runner.js");
const { inboxCommand, itemsOf, leftoverCommand, orchestrationEnv, runCommand, runEnvOf } = await import("../src/scripts.js");
const { harnessOf } = await import("../src/harnesses.js");
const {
  HUMAN_ACTIVE,
  HUMAN_INBOX,
  HUMAN_LOCK,
  HUMAN_STOP,
  humanInboxCommand,
  humanReplyCommandOf,
  humanReplyModel,
  humanReplyPrompt,
  humanReplySlotOn,
  parseStreamOutcome,
  processHumanItem,
  runHumanReplyDaemon,
} = await import("../src/humanReply.mjs");
const { logReplyEnds, newEnds } = await import("../src/replyEndLog.js");
const { sentReply } = await import("../src/replyEnds.mjs");

const WHO = { workspaceId: "ws_1", bot: "torvalds", owner: "@nora", botName: "Torvalds" };
const PERSON_MAIL = { type: "mail", note: "inbox/mail/direct/pos-1--pos-3.md", thread: "t_fast1", from: "@nora", human: "1", unified: "1", version: "v1" };
const PERSON_MAIL_2 = { ...PERSON_MAIL, thread: "t_fast2", version: "v2" };
const URGENT_PERSON_MAIL = { ...PERSON_MAIL, urgency: "urgent" };
const URGENT_PERSON_MAIL_2 = { ...PERSON_MAIL_2, urgency: "urgent" };
const BOT_MAIL = { type: "mail", note: "inbox/mail/direct/pos-3--pos-9.md", thread: "t_bot1", from: "workhorse", unified: "1", version: "v3" };

function tempDirs(t) {
  const base = mkdtempSync(join(tmpdir(), "human-reply-slot-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const dirs = {
    base,
    inbox: join(base, "human-inbox"),
    active: join(base, "human-active"),
    done: join(base, "human-done"),
    mainInbox: join(base, "inbox"),
    readyPath: join(base, "human-slot.ready"),
    stopPath: join(base, "human-slot.stop"),
    statsPath: join(base, "human-stats.json"),
  };
  for (const d of [dirs.inbox, dirs.active, dirs.done, dirs.mainInbox]) mkdirSync(d, { recursive: true });
  return dirs;
}

function readJsonDir(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")));
}

function fakeRunner(env = {}, { slotExit = 0, slotThrows = false, harness = "claude-code", minutesAgo = 5, scope = null } = {}) {
  const data = new Map();
  let alarm = null;
  const toSlot = [];
  const toMain = [];
  const storage = {
    get: async (key) => structuredClone(data.get(key)),
    put: async (key, value) => {
      if (typeof key === "object") for (const [k, v] of Object.entries(key)) data.set(k, structuredClone(v));
      else data.set(key, structuredClone(value));
    },
    delete: async (key) => data.delete(key),
    getAlarm: async () => alarm,
    setAlarm: async (at) => { alarm = at; },
  };
  const container = {
    running: true,
    start() { this.running = true; },
    setInactivityTimeout: async () => undefined,
    exec: async (argv, options = {}) => {
      if (argv[2] === humanInboxCommand()[2]) {
        if (slotThrows) throw new Error("exec failed");
        if (slotExit === 0) toSlot.push(JSON.parse(options.env.ITEM));
        return { exitCode: slotExit };
      }
      if (argv[2] === inboxCommand()[2]) {
        toMain.push(JSON.parse(options.env.ITEM));
        return { exitCode: 0 };
      }
      return { exitCode: 0, output: async () => ({ stdout: new Uint8Array(), exitCode: 0 }) };
    },
    destroy: async function () { this.running = false; },
  };
  const ctx = {
    storage,
    container,
    waitUntil: () => undefined,
    blockConcurrencyWhile: (fn) => fn(),
    exports: { InjectSecrets: () => ({}), AllowHost: () => ({}) },
  };
  const runner = new BotRunner(ctx, { ...env, GATEWAY: { fetch: async () => Response.json({ ok: true }) } });
  data.set("who", WHO);
  data.set("state", "running");
  data.set("generation", "g1");
  data.set("run", {
    generation: "g1",
    unified: true,
    harness,
    model: "claude-opus-5-5",
    startedAt: Date.now() - minutesAgo * 60_000,
    asks: [],
    ...(scope ? { scope } : {}),
  });
  return { runner, data, toSlot, toMain, alarm: () => alarm };
}

async function quietly(fn) {
  const old = console.log;
  console.log = () => undefined;
  try { return await fn(); } finally { console.log = old; }
}

test("flag, model choice, commands, and prompt stay minimal and safe", () => {
  assert.equal(humanReplySlotOn(undefined), true);
  assert.equal(humanReplySlotOn("1"), true);
  assert.equal(humanReplySlotOn("0"), false);
  assert.equal(humanReplySlotOn("off"), false);
  assert.equal(runEnvOf({ harness: "claude-code" }, {}, {}).HUMAN_REPLY_SLOT, "1");
  assert.equal(runEnvOf({ harness: "claude-code" }, {}, { HUMAN_REPLY_SLOT: "0" }).HUMAN_REPLY_SLOT, "0");
  assert.equal(runEnvOf({ harness: "claude-code" }, {}, { HUMAN_REPLY_SLOT: "off" }).HUMAN_REPLY_SLOT, "0");

  // The card's own model answers a person, whatever its small one is.
  const small = JSON.stringify({ small: "claude-haiku-5-5", large: "claude-opus-5-5" });
  assert.equal(humanReplyModel({ HELPER_MODELS: small, MODEL: "claude-opus-5-6" }), "claude-opus-5-6");
  assert.equal(humanReplyModel({ MODEL: "bad model;rm" }), "");
  // Switched off, it goes back to the small one, or the run's own with none it can use.
  assert.equal(humanReplyModel({ CARD_MODEL_REPLIES: "0", HELPER_MODELS: small, MODEL: "claude-opus-5-6" }), "claude-haiku-5-5");
  for (const HELPER_MODELS of [JSON.stringify({ small: "bad model;rm" }), "not-json", "null", undefined]) {
    assert.equal(humanReplyModel({ CARD_MODEL_REPLIES: "0", HELPER_MODELS, MODEL: "claude-sonnet-5-5" }), "claude-sonnet-5-5");
  }

  const claudeCmd = humanReplyCommandOf("claude-code");
  assert.match(claudeCmd, /--max-turns 8/);
  assert.match(claudeCmd, /--no-session-persistence/);
  assert.match(claudeCmd, /--disallowedTools Agent Task Bash Edit Write NotebookEdit/);
  const codexCmd = humanReplyCommandOf("codex");
  assert.match(codexCmd, /sandbox_mode="read-only"/);
  assert.match(codexCmd, /multi_agent=false/);
  assert.equal(humanReplyCommandOf("antigravity"), null);

  const prompt = humanReplyPrompt(
    { ...PERSON_MAIL, text: "SECRET_SHOULD_NOT_APPEAR" },
    { bot: "torvalds", botName: "Torvalds", cardPath: "bots/nora/torvalds/about.md" },
  );
  assert.match(prompt, /Skip orient/);
  assert.match(prompt, /never dispatch helpers/);
  assert.match(prompt, /pos-1--pos-3\.md/);
  assert.match(prompt, /t_fast1/);
  assert.match(prompt, /never repeat a reply/);
  assert.doesNotMatch(prompt, /SECRET_SHOULD_NOT_APPEAR/);

  const claudeRun = runCommand("claude-code")[2];
  assert.match(claudeRun, /HUMAN_REPLY_SLOT/);
  assert.ok(claudeRun.includes(HUMAN_LOCK));
  assert.ok(claudeRun.includes(HUMAN_STOP));
  assert.match(claudeRun, /flock -n 9/);
  const codexRun = runCommand("codex")[2];
  assert.match(codexRun, /codex exec/);
  assert.doesNotMatch(codexRun, /claude -p/);
  assert.match(codexRun, /humanReply\.mjs/);
  const agyRun = runCommand("antigravity")[2];
  assert.doesNotMatch(agyRun, /humanReply\.mjs/);

  const env = orchestrationEnv(harnessOf("claude-code"), WHO, { helperLimit: 6, botName: "Torvalds", cardPath: "bots/nora/torvalds/about.md" }, true);
  assert.equal(env.INBOX_BOT_NAME, "Torvalds");
  assert.equal(env.INBOX_CARD_PATH, "bots/nora/torvalds/about.md");

  const leftover = leftoverCommand()[2];
  assert.ok(leftover.includes(`${HUMAN_INBOX}/*.json`));
  assert.ok(leftover.includes(`${HUMAN_ACTIVE}/*.json`));
  assert.ok(!leftover.includes("human-done"));

  const wrangler = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
  assert.equal((wrangler.match(/"HUMAN_REPLY_SLOT":\s*"1"/g) ?? []).length, 2);
});

test("parseStreamOutcome classifies Claude and Codex results strictly", () => {
  assert.equal(parseStreamOutcome({ harness: "claude-code", code: 0, stdout: 'noise\n{"type":"result","is_error":false}\n' }).ok, true);
  assert.equal(parseStreamOutcome({ harness: "claude-code", code: 0, stdout: '{"type":"result","is_error":true}\n' }).ok, false);
  assert.equal(parseStreamOutcome({ harness: "claude-code", code: 0, stdout: '{"type":"result","subtype":"error_max_turns"}\n' }).ok, false);
  assert.equal(parseStreamOutcome({ harness: "claude-code", code: 0, stdout: '{"type":"assistant"}\n' }).ok, false);
  assert.equal(parseStreamOutcome({ harness: "claude-code", code: 1, stdout: '{"type":"result","is_error":false}\n' }).ok, false);
  assert.equal(parseStreamOutcome({ harness: "claude-code", code: 0, killed: true, stdout: '{"type":"result","is_error":false}\n' }).ok, false);
  assert.equal(parseStreamOutcome({ harness: "claude-code", code: null, spawnError: true, stdout: "" }).ok, false);

  assert.equal(parseStreamOutcome({ harness: "codex", code: 0, stdout: '{"type":"turn.completed"}\n' }).ok, true);
  assert.equal(parseStreamOutcome({ harness: "codex", code: 0, stdout: '{"type":"turn.failed"}\n' }).ok, false);
  assert.equal(parseStreamOutcome({ harness: "codex", code: 0, stdout: '{"type":"item.completed"}\n' }).ok, false);
});

test("runner: human message while busy routes to reserved slot without double-delivering to main inbox", async () => {
  const bot = fakeRunner({ HUMAN_REPLY_SLOT: "1" });
  const result = await quietly(() => bot.runner.deliver({ ...WHO, item: PERSON_MAIL, urgent: true }));
  assert.deepEqual(result, { ok: true, live: true });
  assert.deepEqual(bot.toSlot, [URGENT_PERSON_MAIL]);
  assert.deepEqual(bot.toMain, [], "must not double-deliver to /tmp/botrun/inbox");
  assert.deepEqual(bot.data.get("queue"), []);
  assert.deepEqual(bot.data.get("run").asks, [URGENT_PERSON_MAIL]);
});

test("runner: non-human mail while busy still goes to main inbox", async () => {
  const bot = fakeRunner({ HUMAN_REPLY_SLOT: "1" });
  await quietly(() => bot.runner.deliver({ ...WHO, item: BOT_MAIL, urgent: false }));
  assert.deepEqual(bot.toSlot, []);
  assert.deepEqual(bot.toMain, [BOT_MAIL]);
});

test("runner: human mail at minute 16 goes to reserved slot while bot mail stays queued", async () => {
  const bot = fakeRunner({ PERSON_FIRST: "1", HUMAN_REPLY_SLOT: "1" }, { minutesAgo: 16 });
  await quietly(() => bot.runner.deliver({ ...WHO, item: BOT_MAIL, urgent: false }));
  assert.deepEqual(bot.toSlot, []);
  assert.deepEqual(bot.toMain, []);
  assert.deepEqual(bot.data.get("queue"), [BOT_MAIL]);
  await quietly(() => bot.runner.deliver({ ...WHO, item: PERSON_MAIL, urgent: true }));
  assert.deepEqual(bot.toSlot, [URGENT_PERSON_MAIL]);
  assert.deepEqual(bot.toMain, []);
  assert.deepEqual(bot.data.get("queue"), [BOT_MAIL]);
});

test("runner: slot failure (exit code 1 or thrown error) falls back cleanly to main inbox", async () => {
  const exited = fakeRunner({ HUMAN_REPLY_SLOT: "1" }, { slotExit: 1 });
  await quietly(() => exited.runner.deliver({ ...WHO, item: PERSON_MAIL, urgent: true }));
  assert.deepEqual(exited.toSlot, []);
  assert.deepEqual(exited.toMain, [URGENT_PERSON_MAIL]);

  const threw = fakeRunner({ HUMAN_REPLY_SLOT: "1" }, { slotThrows: true });
  await quietly(() => threw.runner.deliver({ ...WHO, item: PERSON_MAIL_2, urgent: true }));
  assert.deepEqual(threw.toSlot, []);
  assert.deepEqual(threw.toMain, [URGENT_PERSON_MAIL_2]);
});

test("runner: HUMAN_REPLY_SLOT=0 preserves legacy main-inbox behavior", async () => {
  const bot = fakeRunner({ HUMAN_REPLY_SLOT: "0" });
  await quietly(() => bot.runner.deliver({ ...WHO, item: PERSON_MAIL, urgent: true }));
  assert.deepEqual(bot.toSlot, []);
  assert.deepEqual(bot.toMain, [URGENT_PERSON_MAIL]);
});

test("runner: Antigravity uses main inbox only", async () => {
  const bot = fakeRunner({ HUMAN_REPLY_SLOT: "1" }, { harness: "antigravity" });
  await quietly(() => bot.runner.deliver({ ...WHO, item: PERSON_MAIL, urgent: true }));
  assert.deepEqual(bot.toSlot, []);
  assert.deepEqual(bot.toMain, [URGENT_PERSON_MAIL]);
});

test("runner: scoped fast run defers mid-run arrivals so it never double-replies its active thread", async () => {
  const bot = fakeRunner({ HUMAN_REPLY_SLOT: "1" }, { scope: { people: ["@nora"], threads: [[PERSON_MAIL.note, PERSON_MAIL.thread]] } });
  await quietly(() => bot.runner.deliver({ ...WHO, item: PERSON_MAIL, urgent: true }));
  assert.deepEqual(bot.toSlot, []);
  assert.deepEqual(bot.toMain, []);
  assert.deepEqual(bot.data.get("queue"), [URGENT_PERSON_MAIL]);
});

test("daemon: serializes bursts in one slot, moves success to human-done, and never touches main inbox", async (t) => {
  const dirs = tempDirs(t);
  const activeCountFile = join(dirs.base, "active");
  const maxFile = join(dirs.base, "max");
  const modelsFile = join(dirs.base, "models");
  writeFileSync(activeCountFile, "0");
  writeFileSync(maxFile, "0");

  const fakeCmd = `node -e '
    const fs = require("fs");
    const c = Number(fs.readFileSync("${activeCountFile}","utf8")) + 1;
    fs.writeFileSync("${activeCountFile}", String(c));
    const m = Math.max(Number(fs.readFileSync("${maxFile}","utf8")), c);
    fs.writeFileSync("${maxFile}", String(m));
    fs.appendFileSync("${modelsFile}", (process.env.MODEL || "") + "\\n");
    setTimeout(() => {
      const n = Number(fs.readFileSync("${activeCountFile}","utf8")) - 1;
      fs.writeFileSync("${activeCountFile}", String(n));
      console.log(JSON.stringify({ type: "result", is_error: false }));
    }, 80);
  '`;

  writeFileSync(join(dirs.inbox, "01.json"), JSON.stringify(PERSON_MAIL));
  writeFileSync(join(dirs.inbox, "02.json"), JSON.stringify(PERSON_MAIL_2));

  let loops = 0;
  const stats = await runHumanReplyDaemon({
    harness: "claude-code",
    command: fakeCmd,
    dirs,
    readyPath: dirs.readyPath,
    stopPath: dirs.stopPath,
    statsPath: dirs.statsPath,
    env: { ...process.env, HELPER_MODELS: JSON.stringify({ small: "claude-haiku-5-5" }), MODEL: "claude-opus-5-5", INBOX_BOT: "torvalds" },
    pollMs: 20,
    shouldStop: () => ++loops > 5 && readdirSync(dirs.inbox).length === 0,
  });

  assert.equal(stats.replied, 2);
  assert.equal(stats.failed, 0);
  assert.equal(stats.fellBack, 0);
  assert.equal(Number(readFileSync(maxFile, "utf8")), 1, "burst must be serialized in one reserved slot");
  assert.deepEqual(readFileSync(modelsFile, "utf8").trim().split("\n"), ["claude-opus-5-5", "claude-opus-5-5"]);
  assert.equal(readJsonDir(dirs.done).length, 2);
  assert.equal(readJsonDir(dirs.mainInbox).length, 0);
  assert.equal(readJsonDir(dirs.active).length, 0);
  assert.equal(existsSync(dirs.readyPath), false, "ready marker cleaned up on exit");
});

test("processHumanItem: failing, erroring, or timed-out slot falls back atomically to main inbox", async (t) => {
  const dirs = tempDirs(t);
  const f1 = join(dirs.inbox, "fail.json");
  writeFileSync(f1, JSON.stringify(PERSON_MAIL));
  const r1 = await processHumanItem(f1, { command: "exit 1", dirs, timeoutMs: 2000 });
  assert.equal(r1.status, "fallback");

  const f2 = join(dirs.inbox, "err.json");
  writeFileSync(f2, JSON.stringify(PERSON_MAIL_2));
  const r2 = await processHumanItem(f2, { command: 'echo \'{"type":"result","is_error":true}\'', dirs, timeoutMs: 2000 });
  assert.equal(r2.status, "fallback");

  const f3 = join(dirs.inbox, "timeout.json");
  writeFileSync(f3, JSON.stringify({ ...PERSON_MAIL, thread: "t_slow", version: "v9" }));
  const r3 = await processHumanItem(f3, { command: "sleep 5", dirs, timeoutMs: 100, killGraceMs: 100 });
  assert.equal(r3.status, "fallback");
  assert.equal(r3.reason, "timeout");

  const recovered = readJsonDir(dirs.mainInbox).map((item) => item.thread).sort();
  assert.deepEqual(recovered, ["t_fast1", "t_fast2", "t_slow"]);
  assert.equal(readJsonDir(dirs.active).length, 0);
  assert.equal(readJsonDir(dirs.done).length, 0);
});

test("daemon: stop marker drains unstarted human items to main inbox so none are lost", async (t) => {
  const dirs = tempDirs(t);
  writeFileSync(join(dirs.inbox, "pending.json"), JSON.stringify(PERSON_MAIL));
  writeFileSync(dirs.stopPath, "");
  const stats = await runHumanReplyDaemon({
    harness: "claude-code",
    command: "exit 1",
    dirs,
    readyPath: dirs.readyPath,
    stopPath: dirs.stopPath,
    statsPath: dirs.statsPath,
    pollMs: 10,
  });
  assert.equal(stats.started, 0);
  assert.equal(stats.fellBack, 1);
  assert.equal(readJsonDir(dirs.inbox).length, 0);
  assert.deepEqual(readJsonDir(dirs.mainInbox), [PERSON_MAIL]);
});

test("humanInboxCommand checks daemon liveness and stop marker before writing", (t) => {
  const base = mkdtempSync(join(tmpdir(), "human-cmd-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const local = (cmd) => cmd.replaceAll("/tmp/botrun", base);
  const run = (cmd) => execFileSync("bash", ["-c", local(cmd)], { env: { PATH: process.env.PATH, ITEM: JSON.stringify(PERSON_MAIL) } });

  assert.throws(() => run(humanInboxCommand()[2]), "must fail when ready file is missing");
  writeFileSync(join(base, "human-slot.ready"), "999999");
  assert.throws(() => run(humanInboxCommand()[2]), "must fail when daemon PID is dead");

  writeFileSync(join(base, "human-slot.ready"), String(process.pid));
  run(humanInboxCommand()[2]);
  assert.deepEqual(readJsonDir(join(base, "human-inbox")), [PERSON_MAIL]);

  writeFileSync(join(base, "human-slot.stop"), "");
  assert.throws(() => run(humanInboxCommand()[2]), "must fail when stop marker is set");

  mkdirSync(join(base, "human-active"), { recursive: true });
  mkdirSync(join(base, "human-done"), { recursive: true });
  writeFileSync(join(base, "human-active", "a.json"), JSON.stringify(PERSON_MAIL_2));
  writeFileSync(join(base, "human-done", "d.json"), JSON.stringify(BOT_MAIL));
  const leftover = execFileSync("bash", ["-c", local(leftoverCommand()[2])], { env: { PATH: process.env.PATH }, encoding: "utf8" });
  assert.deepEqual(itemsOf(leftover).map((x) => x.thread).sort(), ["t_fast1", "t_fast2"]);
});

// Torvalds, 2026-12-24: the main session ended at 00:27, two helpers worked on, and a person who wrote at 00:39 and
// 00:44 was still unanswered at 00:46, because the slot had stopped with the main session.
test("run script: the slot answers a person after the main session ends while a helper runs, and stops before the run does",
  { skip: process.platform !== "linux", timeout: 30000 }, async (t) => {
    const base = mkdtempSync(join(tmpdir(), "human-late-"));
    const dir = join(base, "run");
    const bin = join(base, "bin");
    for (const d of [dir, bin, join(dir, "inbox")]) mkdirSync(d, { recursive: true });
    const at = (name) => join(dir, name);
    const until = async (ready, what) => {
      for (const end = Date.now() + 10_000; !ready(); await sleep(25)) assert.ok(Date.now() < end, "timed out: " + what);
    };
    // The fixture harness: the main session ends at once; a reply (8 turns) answers and hands back a directive.
    const init = JSON.stringify({ type: "system", subtype: "init", session_id: "11111111-2222-4333-8444-555555555555" });
    const reply = JSON.stringify({ type: "result", is_error: false, result: "Told them.\nSTEER: pause the export" });
    writeFileSync(join(bin, "claude"), `#!/bin/bash\ncase "$*" in\n  *"--max-turns 8"*) cat > /dev/null; echo x >> ${at("replies")}; echo '${reply}' ;;\n  *) echo '${init}' ;;\nesac\n`, { mode: 0o755 });
    // The fixture pool: one helper that works until the test lets it finish.
    writeFileSync(at("helperPool.mjs"), `import { existsSync } from "node:fs";\nwhile (!existsSync(${JSON.stringify(at("helper-done"))})) await new Promise((r) => setTimeout(r, 25));\n`);
    writeFileSync(at("prompt.txt"), "main");
    const src = fileURLToPath(new URL("../src/", import.meta.url));
    const local = (text) => text.replaceAll("/usr/local/lib/helperPool.mjs", at("helperPool.mjs"))
      .replaceAll("/usr/local/lib/humanReply.mjs", join(base, "lib", "humanReply.mjs")).replaceAll("/tmp/botrun", dir);
    mkdirSync(join(base, "lib"));
    for (const file of ["humanReply.mjs", "humanReplyPlan.mjs", "personFirst.mjs", "replyEnds.mjs"]) writeFileSync(join(base, "lib", file), local(readFileSync(join(src, file), "utf8")));
    const env = { PATH: bin + ":" + process.env.PATH, HOME: base, UNIFIED_INBOX: "1", HUMAN_REPLY_SLOT: "1", MODEL: "claude-opus-5-5", AGENTS: "{}" };
    const run = spawn("bash", ["-c", local(harnessOf("claude-code").command(60))], { env, stdio: "ignore" });
    let exit = null;
    const ended = new Promise((resolve) => run.once("close", (code) => { exit = code; resolve(); }));
    t.after(async () => {
      writeFileSync(at("helper-done"), "");
      writeFileSync(at("human-slot.stop"), "");
      await ended;
      rmSync(base, { recursive: true, force: true });
    });

    await until(() => existsSync(at("model-exit")) && existsSync(at("human-slot.ready")), "the main session's end");
    assert.equal(readFileSync(at("model-exit"), "utf8").trim(), "0");
    execFileSync("bash", ["-c", local(humanInboxCommand()[2])], { env: { ...env, ITEM: JSON.stringify(PERSON_MAIL) } });
    await until(() => readJsonDir(at("human-done")).length === 1, "the slot's reply");
    assert.equal(exit, null, "the helper is still running");

    writeFileSync(at("helper-done"), "");
    await ended;
    assert.equal(exit, 0);
    assert.equal(existsSync(at("human-slot.stop")), true);
    assert.equal(existsSync(at("human-slot.ready")), false, "the slot stopped before the run ended");
    assert.equal(readFileSync(at("replies"), "utf8"), "x\n", "one reply");
    const leftover = itemsOf(execFileSync("bash", ["-c", local(leftoverCommand()[2])], { env, encoding: "utf8" }));
    const steers = leftover.filter((item) => item.type === "steer");
    assert.deepEqual(steers.map((item) => item.directive), ["pause the export"], "the next run gets the directive once");
    assert.equal(leftover.some((item) => item.thread === PERSON_MAIL.thread && item.type === "mail"), false, "never the answered message again");
  });

test("each reply's end is kept in the box and logged once by the runner, with no content", async (t) => {
  const dirs = tempDirs(t);
  const line = (value) => `echo '${JSON.stringify(value)}'`;
  const write = (input, isError) => [
    line({ type: "assistant", message: { content: [{ type: "tool_use", id: "tu_1", name: "mcp__context__write", input }] } }),
    line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu_1", is_error: isError }] } }),
    line({ type: "result", is_error: false, result: "Told Nora about the launch." }),
  ].join("; ");
  const mailed = { action: "mail", args: { text: "secret words", reply_to: "t_fast1" } };
  const stats = { started: 0, replied: 0, failed: 0, fellBack: 0, running: 0, lastDurationMs: 0, model: "" };
  const cases = [
    [write(mailed, false), "answered", "ok", false],
    [write(mailed, true), "no_reply", "ok", false],
    [write({ action: "mail", args: { close: "t_fast1" } }, false), "no_reply", "ok", false],
    ["sleep 5", "timed_out", "timeout", true],
    ["exit 3", "model_error", "exit-3", true],
  ];
  for (const [index, [command]] of cases.entries()) {
    const file = join(dirs.inbox, `${index}.json`);
    writeFileSync(file, JSON.stringify(PERSON_MAIL));
    await processHumanItem(file, { command, dirs, stats, timeoutMs: 1000, killGraceMs: 100 });
  }
  assert.deepEqual(stats.ends.map(({ outcome, reason, toInbox }) => [outcome, reason, toInbox]), cases.map(([, ...rest]) => rest));
  assert.ok(stats.ends[3].durationMs >= 1000);

  const { container, storage, lines, log } = logStage(JSON.stringify(stats));
  const run = { startedAt: 5, asks: [PERSON_MAIL] };
  await logReplyEnds({ container, storage, run, log });
  await logReplyEnds({ container, storage, run, log });
  assert.equal(lines.length, 5, "each end once");
  assert.deepEqual(Object.keys(lines[0]).sort(), ["durationMs", "event", "mode", "outcome", "reason", "sent", "toInbox", "waitMs"]);
  assert.doesNotMatch(JSON.stringify(lines), /secret|Nora|nora|t_fast1|inbox\//);
  await logReplyEnds({ container, storage, run: { ...run, startedAt: 6 }, log });
  assert.equal(lines.length, 10, "the next run counts from one again");
});

test("a Codex reply counts as answered only when its mail was sent", () => {
  const done = (item) => JSON.stringify({ type: "item.completed", item: { type: "mcp_tool_call", tool: "write", arguments: { action: "mail", args: { text: "x" } }, ...item } });
  assert.equal(sentReply(done({ status: "completed" })), true);
  assert.equal(sentReply(done({ status: "failed" })), false);
  assert.equal(sentReply(done({ status: "completed", tool: "fetch" })), false);
});

test("ends the box wrote wrongly are dropped, and nothing is read for a run no person wrote to", async () => {
  const good = { n: 1, outcome: "answered", reason: "ok", sent: true, toInbox: false, mode: "forked", durationMs: 9, waitMs: 1 };
  const bad = [{ ...good, n: 2, outcome: "what Nora said" }, { ...good, n: 3, reason: "what Nora said" }, { ...good, n: "4" }, null];
  assert.deepEqual(newEnds(JSON.stringify({ ends: [{ ...good, note: "inbox/mail/x.md" }, ...bad] })), [good]);
  assert.deepEqual(newEnds("not json"), []);
  const stage = logStage(JSON.stringify({ ends: [good] }));
  await logReplyEnds({ ...stage, run: { startedAt: 5, asks: [BOT_MAIL] } });
  assert.equal(stage.reads(), 0);
  const failing = { ...stage, container: { exec: async () => { throw new Error("gone"); } } };
  await logReplyEnds({ ...failing, run: { startedAt: 5, asks: [PERSON_MAIL] } });
  assert.equal(stage.lines.length, 0);
});

/** A box holding `text` as its stats file, storage, and where the log lines go. */
function logStage(text) {
  const data = new Map();
  const lines = [];
  let reads = 0;
  return {
    lines,
    reads: () => reads,
    log: (fields) => lines.push(fields),
    storage: { get: async (key) => data.get(key), put: async (key, value) => void data.set(key, value) },
    container: { exec: async () => { reads += 1; return { output: async () => ({ stdout: new TextEncoder().encode(text) }) }; } },
  };
}

test("a coordinator's answers are logged with the wait and the turn, from a run nobody had written to when it started", async () => {
  const { coordinatorEnds } = await import("../src/replyEnds.mjs");
  const first = new Map([["a:1", 1_000], ["b:1", 40_000]]);
  const before = { people: [{ key: "a:1", from: "@ada", note: "inbox/mail/x.md" }, { key: "b:1" }, { key: "c:1" }] };
  const stats = coordinatorEnds({ stats: null, before, after: { people: [{ key: "c:1" }] }, first, asked: new Map([["a:1", 2], ["b:1", 1]]), at: 61_000, durationMs: 12_345.6 });
  assert.deepEqual(stats.ends, [
    { n: 1, outcome: "answered", reason: "ok", sent: true, toInbox: false, mode: "coordinator", durationMs: 12_346, waitMs: 60_000, turns: 2 },
    { n: 2, outcome: "answered", reason: "ok", sent: true, toInbox: false, mode: "coordinator", durationMs: 12_346, waitMs: 21_000, turns: 1 },
  ]);
  assert.deepEqual([...first.keys()], [], "answered people are forgotten, so a new message from them is timed afresh");
  assert.doesNotMatch(JSON.stringify(stats), /ada|inbox|a:1/);
  assert.equal(coordinatorEnds({ stats, before: { people: [{ key: "c:1" }] }, after: { people: [{ key: "c:1" }] }, first, asked: new Map(), at: 70_000, durationMs: 5 }), null, "still waiting: no end");
  const more = coordinatorEnds({ stats, before: { people: [{ key: "c:1" }] }, after: { people: [] }, first: new Map(), asked: new Map(), at: 70_000, durationMs: 5 });
  assert.deepEqual(more.ends.map((end) => end.n), [1, 2, 3]);
  // The runner logs them from a coordinator's run, whoever woke it, each once.
  const stage = logStage(JSON.stringify(more));
  const run = { startedAt: 5, asks: [BOT_MAIL], coordinator: true };
  await logReplyEnds({ ...stage, run });
  await logReplyEnds({ ...stage, run });
  assert.deepEqual(stage.lines.map((line) => [line.event, line.mode, line.waitMs, line.turns]), [["human_reply_end", "coordinator", 60_000, 2], ["human_reply_end", "coordinator", 21_000, 1], ["human_reply_end", "coordinator", 0, 0]]);
  assert.equal(newEnds(JSON.stringify({ ends: [{ ...more.ends[0], turns: "what Nora said" }] }))[0].turns, 0);
});
