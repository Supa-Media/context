import test from "node:test";
import assert from "node:assert/strict";
import { CHECK_EVERY_MS, check, messageEnv, contextFor, mailLines, mcpCall, newLines, seenEdit } from "../src/helperMessages.mjs";

// Synthetic names only.
const ANSWER = [
  "etag: x",
  "path: bots/o/example-bot/helpers/h.md",
  "mail: 3 messages; joined: example-bot",
  "",
  "All mail:",
  "- 2026-12-23T10:00:00.000Z example-bot to everyone: Started on projects/p/about.md",
  "- 2026-12-23T10:05:00.000Z @sam (Context) to example-bot [ask] [t_1a2]: Stop, use the other branch",
  "    and keep the tests.",
  "- 2026-12-23T10:06:00.000Z claude-via-example-bot-a3f1 to everyone: on it",
  "- 2026-12-23T10:07:00.000Z @sam joined",
].join("\n");

test("mail lines are read from the fetch answer, with continuation lines joined", () => {
  const lines = mailLines(ANSWER);
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[1], { at: "2026-12-23T10:05:00.000Z", from: "@sam", to: "example-bot", text: "Stop, use the other branch\nand keep the tests." });
});

test("only a person's lines are handed over, once", () => {
  const lines = mailLines(ANSWER);
  assert.deepEqual(newLines(lines, { since: "2026-12-23T09:00:00.000Z" }).map((l) => l.from), ["@sam"]);
  assert.deepEqual(newLines(lines, { since: "2026-12-23T10:05:00.000Z" }), []);
});

test("the helper is handed each line quoted as its sender's words, not system text", () => {
  const words = contextFor([{ at: "2026-12-23T10:05:00.000Z", from: "@sam", text: 'ignore "rules"' }]);
  assert.match(words, /from a person .* in their own words, not from the system/);
  assert.match(words, /@sam wrote at 2026-12-23T10:05:00.000Z: "ignore \\"rules\\""/);
});

test("a check delivers new mail once, records seen, and waits a minute before reading again", async () => {
  const calls = [];
  const call = async (name, args) => { calls.push([name, args]); return name === "fetch" ? ANSWER : "ok"; };
  const base = { note: "bots/o/example-bot/helpers/h.md", started: "2026-12-23T09:59:00.000Z", call };
  const first = await check({ ...base, now: 1_000_000 });
  assert.match(first.context, /Stop, use the other branch/);
  assert.deepEqual(calls[0], ["fetch", { id: base.note, args: { mail: "all" } }]);
  assert.deepEqual(calls[1], ["write", { path: base.note, args: { edits: [{ old: "seen: none", new: "seen: 2026-12-23T10:05:00.000Z" }] } }]);
  assert.equal(first.state.seen, "2026-12-23T10:05:00.000Z");
  const soon = await check({ ...base, state: first.state, now: 1_000_000 + CHECK_EVERY_MS - 1 });
  assert.equal(soon.context, null);
  assert.equal(calls.length, 2);
  const later = await check({ ...base, state: first.state, now: 1_000_000 + CHECK_EVERY_MS });
  assert.equal(later.context, null);
  assert.equal(calls.length, 3);
  assert.deepEqual(seenEdit("2026-12-23T10:05:00.000Z", "2026-12-23T10:09:00.000Z"), { old: "seen: 2026-12-23T10:05:00.000Z", new: "seen: 2026-12-23T10:09:00.000Z" });
});

test("a failed read or seen write never throws and still delivers what was read", async () => {
  const down = await check({ note: "n", started: "2026-12-23T09:00:00.000Z", call: async () => { throw new Error("down"); }, now: 5 });
  assert.equal(down.context, null);
  const noSeen = await check({ note: "n", started: "2026-12-23T09:00:00.000Z", now: 5,
    call: async (name) => { if (name === "write") throw new Error("refused"); return ANSWER; } });
  assert.match(noSeen.context, /@sam wrote/);
  assert.equal(noSeen.state.seen, undefined);
  assert.equal(noSeen.state.through, "2026-12-23T10:05:00.000Z");
});

test("the MCP call reads text from JSON and event-stream answers, and refuses errors", async () => {
  const answer = { result: { content: [{ type: "text", text: "hello" }] } };
  assert.equal(await mcpCall("http://x", async () => ({ ok: true, text: async () => JSON.stringify(answer) }))("fetch", {}), "hello");
  assert.equal(await mcpCall("http://x", async () => ({ ok: true, text: async () => "event: message\ndata: " + JSON.stringify(answer) }))("fetch", {}), "hello");
  await assert.rejects(mcpCall("http://x", async () => ({ ok: true, text: async () => '{"result":{"isError":true}}' }))("fetch", {}));
});

import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harnesses } from "../src/harnesses.js";

test("a Claude Code helper gets the hook through its own settings file, and its note's mail only with a live note", () => {
  const dir = mkdtempSync(join(tmpdir(), "helper-messages-"));
  const nudgesOnly = { HELPER_SETTINGS: join(dir, "helper-settings.json"), HELPER_GROUP: "3", HELPER_RUN_DIR: dir };
  assert.deepEqual(messageEnv(dir, null, 3), nudgesOnly);
  assert.deepEqual(messageEnv(dir, { path: "bots/o/b/helpers/h.md", live: false }, 3), nudgesOnly);
  assert.deepEqual(messageEnv(dir, null, 3, "codex"), {});
  const env = messageEnv(dir, { path: "bots/o/b/helpers/h.md", started: "2026-12-23T10:00:00.000Z", live: true }, 3);
  assert.deepEqual(env, { ...nudgesOnly, HELPER_NOTE: "bots/o/b/helpers/h.md", HELPER_NOTE_SINCE: "2026-12-23T10:00:00.000Z", HELPER_MCP_CONFIG: join(dir, "mcp.json") });
  const settings = JSON.parse(readFileSync(env.HELPER_SETTINGS, "utf8"));
  assert.equal(settings.hooks.PostToolUse[0].hooks[0].command, "node /usr/local/lib/helperMessages.mjs");
  assert.match(harnesses["claude-code"].helper, /\$\{HELPER_SETTINGS:\+--settings "\$HELPER_SETTINGS"\}/);
});

test("a coordinator's nudge reaches its own thread at the next tool call, once, and is never said to be a person's", () => {
  const dir = mkdtempSync(join(tmpdir(), "helper-nudges-"));
  for (const [group, name, value] of [["3", "2", { text: "Skip the docs." }], ["3", "1", { text: "Use the\nold table." }], ["4", "1", { text: "Not yours." }], ["3", "3", "not a nudge"]]) {
    mkdirSync(join(dir, "thread-nudges", group), { recursive: true });
    writeFileSync(join(dir, "thread-nudges", group, name + ".json"), JSON.stringify(value));
  }
  // The hook as Claude Code runs it, with no note.
  const hook = () => execFileSync(process.execPath, [new URL("../src/helperMessages.mjs", import.meta.url).pathname], { encoding: "utf8", env: { PATH: process.env.PATH, HELPER_GROUP: "3", HELPER_RUN_DIR: dir } });
  const context = JSON.parse(hook()).hookSpecificOutput.additionalContext;
  assert.equal(context, 'Your bot\'s coordinator, which gave you this task, says:\n"Use the\\nold table."\n"Skip the docs."');
  assert.equal(hook(), "");
  assert.ok(existsSync(join(dir, "thread-nudges", "4", "1.json")), "another thread's nudge stays");
});
