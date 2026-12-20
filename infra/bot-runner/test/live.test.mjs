import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

import { askOf } from "../src/asks.js";
import { HEARTBEAT_MS, liveCommand, parseLive, parseProbe, scrubLive } from "../src/live.js";
import { pollCommand } from "../src/scripts.js";

test("asks: /live accepts workspaceId and bot and rejects unknown keys", () => {
  assert.deepEqual(askOf("/live", JSON.stringify({ workspaceId: "ws_1", bot: "workhorse" })), { workspaceId: "ws_1", bot: "workhorse" });
  assert.equal(askOf("/live", JSON.stringify({ workspaceId: "ws_1", bot: "workhorse", extra: 1 })), null);
});

test("scrubLive: redacts bearer tokens, api keys, auth headers and url credentials", () => {
  const dirty = [
    "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secretpayload",
    `key=${["sk", "ant", "api03", "1234567890abcdef"].join("-")}`,
    "ghp_1234567890abcdef1234567890",
    "https://bot:supersecret@example.test/Supa-Media/context.git",
    "api_key=my_secret_value_12345",
  ].join("\n");
  const clean = scrubLive(dirty);
  assert.doesNotMatch(clean, /secretpayload|1234567890abcdef|supersecret|my_secret_value_12345/);
  assert.match(clean, /[REDACTED]/);
});

test("parseLive: filters Claude's missing .claude.json cleanup warning from stderr", () => {
  const parsed = parseLive(JSON.stringify({ errTail: "Warning: could not read ~/.claude.json: ENOENT: no such file or directory\nreal failure" }));
  assert.equal(parsed.errTail, "real failure");
});

test("parseProbe: parses probe line emitted by pollCommand(true)", () => {
  const cmd = pollCommand(true);
  assert.equal(cmd[0], "bash");
  assert.match(cmd[2], /probe %s %s %s/);
  assert.deepEqual(parseProbe("executing\nhelpers {}\nprobe 4096 1797547000 128"), {
    outBytes: 4096,
    outMtimeMs: 1797547000 * 1000,
    errBytes: 128,
  });
  assert.equal(parseProbe("executing\n"), null);
});

test("parseLive: computes elapsedMs/idleMs and scrubs all nested fields", () => {
  const now = 1797547200_000;
  const payload = JSON.stringify({
    phase: "executing",
    outBytes: 8192,
    outMtimeMs: now - 15_000,
    errBytes: 64,
    errMtimeMs: now - 60_000,
    setupBytes: 0,
    recentEvents: [
      { who: "tool", helper: false, name: "Bash", result: "Authorization: Bearer secret_token_12345", error: false },
      { who: "bot", helper: true, text: `Using ${["sk", "ant", "api03", "secretkey999999"].join("-")}` },
    ],
    errTail: "fatal: https://user:pass123@example.test/org/repo.git",
    setupTail: "",
    helpers: {
      started: 4,
      running: 2,
      peak: 3,
      failed: 1,
      models: { "claude-opus-5-5": 2 },
      failures: [{ code: 1, stderr: "token=ghp_abcdef1234567890abcdef12" }],
    },
    processes: ["123 1 420 S claude -p --token=secret_abc123"],
  });
  const parsed = parseLive(payload, {
    state: "running",
    run: { startedAt: now - 300_000, harness: "claude-code", model: "claude-opus-5-5" },
    queueLength: 2,
    now,
  });
  assert.equal(parsed.running, true);
  assert.equal(parsed.phase, "executing");
  assert.equal(parsed.elapsedMs, 300_000);
  assert.equal(parsed.idleMs, 15_000);
  assert.equal(parsed.lastOutputAt, now - 15_000);
  assert.equal(parsed.queueLength, 2);
  assert.doesNotMatch(JSON.stringify(parsed), /secret_token_12345|secretkey999999|pass123|abcdef1234567890|secret_abc123/);
  assert.equal(parsed.helpers.running, 2);
  assert.equal(parsed.processes.length, 1);
});

test("parseLive: handles unreadable probe stdout gracefully", () => {
  const parsed = parseLive("not json", { state: "running", run: { startedAt: 1000, harness: "claude-code", model: "m" }, queueLength: 0, now: 5000 });
  assert.equal(parsed.running, true);
  assert.equal(parsed.error, "live_probe_unreadable");
  assert.equal(parsed.elapsedMs, 4000);
});

test("liveCommand: executes cleanly under node and returns valid JSON", () => {
  const [bin, flag, script] = liveCommand("claude-code");
  assert.equal(bin, "node");
  assert.equal(flag, "-e");
  const out = execFileSync(process.execPath, ["-e", script], { encoding: "utf8", timeout: 5000 });
  const parsed = JSON.parse(out);
  assert.equal(typeof parsed.phase, "string");
  assert.equal(typeof parsed.outBytes, "number");
  assert.ok(Array.isArray(parsed.recentEvents));
  assert.ok(Array.isArray(parsed.processes));
  assert.ok(HEARTBEAT_MS >= 60_000);
});
