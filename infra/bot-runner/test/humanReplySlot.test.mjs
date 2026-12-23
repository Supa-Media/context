// Reserved parallel human-reply slot (HUMAN_REPLY_SLOT): when a person writes while a bot is busy in an ordinary
// background run, the runner hands the signal to a single locked fast-model worker outside helper_limit, falling back
// cleanly to /tmp/botrun/inbox whenever the slot is absent, disabled, or fails.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

  assert.equal(humanReplyModel(JSON.stringify({ small: "claude-haiku-5-5", large: "claude-opus-5-5" }), "claude-opus-5-5"), "claude-haiku-5-5");
  assert.equal(humanReplyModel(JSON.stringify({ small: "gpt-6-luna" }), "gpt-6-sol"), "gpt-6-luna");
  assert.equal(humanReplyModel(JSON.stringify({ small: "bad model;rm" }), "claude-sonnet-5-5"), "claude-sonnet-5-5");
  assert.equal(humanReplyModel("not-json", "claude-sonnet-5-5"), "claude-sonnet-5-5");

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
  assert.deepEqual(readFileSync(modelsFile, "utf8").trim().split("\n"), ["claude-haiku-5-5", "claude-haiku-5-5"]);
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
