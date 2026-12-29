// A coordinator's run in a scratch folder: the shipped run command, ledger, helper pool, loop and thread tools, with a
// stand-in `claude` and a stand-in Context (`coordinator.test.mjs`, `threadKeeper.test.mjs`).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { harnesses } from "../src/harnesses.js";
import { mcpConfigOf, orchestrationEnv } from "../src/scripts.js";
process.env.BOX_MEMORY_MIB ??= "12288";

const src = fileURLToPath(new URL("../src/", import.meta.url));
export const linux = { skip: process.platform !== "linux", timeout: 60_000 };
export const scratch = (t, name) => {
  const base = mkdtempSync(join(tmpdir(), name));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  return base;
};
export async function until(ready, what, ms = 20_000) {
  for (const end = Date.now() + ms; !ready(); await sleep(25)) assert.ok(Date.now() < end, "timed out: " + what);
}

/**
 * The box of a real run: a Context that lists `tasks`, and a stand-in `claude` whose turns are `turnSource`. A thread
 * keeps its conversation where Claude Code does and, like it, refuses to resume one that isn't there.
 */
export async function box(t, tasks, turnSource, { people = null } = {}) {
  const base = scratch(t, "coordinator-run-");
  const dir = join(base, "run"), home = join(base, "home"), lib = join(base, "lib"), bin = join(base, "bin");
  for (const d of [join(home, "work"), lib, bin]) mkdirSync(d, { recursive: true });
  const world = { tasks, reads: 0 };
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { name, arguments: ask } = JSON.parse(body).params;
    if (name === "fetch") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ result: { isError: people === null, content: [{ type: "text", text: people ?? "not found" }] } }));
    }
    if (ask.answer) world.tasks = world.tasks.filter((x) => x.id !== ask.answer);
    if (ask.ack) for (const x of world.tasks) if (x.id === ask.ack) x.state = "accepted";
    world.reads += 1;
    const list = { snapshot: "s" + world.reads, total: world.tasks.length, tasks: world.tasks };
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ result: { content: [{ type: "text", text: JSON.stringify(list) }] } }));
  });
  server.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/mcp`;
  const local = (text) => text.replaceAll("/tmp/botrun", dir).replaceAll("/home/bot", home).replaceAll("/usr/local/lib/", lib + "/")
    .replace("burst: 3_000, gap: 15_000", "burst: 50, gap: 100").replace("poll: 500", "poll: 50");
  for (const file of readdirSync(src).filter((name) => name.endsWith(".mjs") || name.endsWith(".sh") || name === "helperWorktrees.cjs")) writeFileSync(join(lib, file), local(readFileSync(join(src, file), "utf8")));
  writeFileSync(join(lib, "context-work.mjs"), local(readFileSync(join(src, "work.mjs"), "utf8")));
  writeFileSync(join(bin, "claude"), local(`#!/usr/bin/env node
const fs = require("node:fs"), { execFileSync } = require("node:child_process"), { spawn } = require("node:child_process");
const args = process.argv.slice(2), input = fs.readFileSync(0, "utf8"), base = __FIXTURE_BASE__;
const emit = (row) => console.log(JSON.stringify(row));
const used = (name) => emit({ type: "assistant", message: { content: [{ type: "tool_use", name }] } });
const context = (ask) => (used("mcp__context__write"), fetch(${JSON.stringify(url)}, { method: "POST", body: JSON.stringify({ params: { arguments: ask } }) }));
const usage = { input_tokens: 10, output_tokens: 1 };
(async () => {
  if (!args.includes("--tools")) {
    const [resumed, session] = [args.includes("--resume"), args[args.indexOf(args.includes("--resume") ? "--resume" : "--session-id") + 1]];
    const file = process.env.HOME + "/.claude/projects/" + process.cwd().replace(/[^A-Za-z0-9]/g, "-") + "/" + session + ".jsonl";
    if (resumed && !fs.existsSync(file)) throw Error("No conversation found with session ID " + session);
    fs.mkdirSync(require("node:path").dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify({ type: "user", message: { role: "user", content: input } }) + "\\n");
    fs.appendFileSync(base + "/threads", JSON.stringify({ session, resumed, input, said: fs.readFileSync(file, "utf8") }) + "\\n");
    fs.writeFileSync(base + "/thread-input", input);
    while (!fs.existsSync(base + "/thread-done")) await new Promise((r) => setTimeout(r, 25));
    emit({ type: "result", result: "Opened pull request 7", is_error: false, usage });
    return;
  }
  const mcp = JSON.parse(fs.readFileSync(args[args.indexOf("--mcp-config") + 1], "utf8")).mcpServers.threads;
  const server = spawn(mcp.command, mcp.args, { env: mcp.env, stdio: ["pipe", "pipe", "inherit"] });
  const lines = require("node:readline").createInterface({ input: server.stdout })[Symbol.asyncIterator]();
  let n = 0;
  const tool = async (name, args) => {
    used("mcp__threads__" + name);
    server.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: ++n, method: "tools/call", params: { name, arguments: args } }) + "\\n");
    const { result } = JSON.parse((await lines.next()).value);
    fs.appendFileSync(base + "/tools", name + ": " + result.content[0].text + "\\n");
    return result;
  };
  fs.appendFileSync(base + "/wakes", JSON.stringify({ input, model: args[args.indexOf("--model") + 1], resumed: args.includes("--resume") }) + "\\n");
  emit({ type: "system", subtype: "init", session_id: args[args.indexOf(args.includes("--resume") ? "--resume" : "--session-id") + 1] });
  emit({ type: "assistant", message: { id: "m" + Date.now(), content: [{ type: "text", text: "ok" }], usage } });
  emit({ type: "user", message: { content: [{ type: "tool_result", content: "ok" }] } });
  ${turnSource}
  server.kill();
  emit({ type: "result", result: "Answered.", is_error: false, usage });
})();
`).replace("__FIXTURE_BASE__", JSON.stringify(base)), { mode: 0o755 });
  const env = {
    PATH: bin + ":" + process.env.PATH, HOME: home, MODEL: "claude-opus-5-6", BOX_MEMORY_MIB: "12288",
    ITEMS: '{"type":"mail","unified":"1"}', MCP_CONFIG: mcpConfigOf(url), RESTART_RETRY: "0", RELIABLE_ASKS: "1", PERSON_FIRST: "1", HUMAN_REPLY_SLOT: "1",
    ...orchestrationEnv(harnesses["claude-code"], { bot: "worker" }, { coordinator: true, modelClasses: { small: "claude-haiku-5-5", medium: "claude-sonnet-5-5", large: "claude-opus-5-6" }, cardPath: "bots/ada/worker/about.md" }, true),
    COORDINATOR_HOME: join(home, ".coordinator"),
  };
  const shell = (command, extra = {}) => execFileSync("bash", ["-c", local(command[2])], { env: { ...env, ...extra }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const log = (name) => (existsSync(join(base, name)) ? readFileSync(join(base, name), "utf8").trim().split("\n") : []);
  return { base, dir, home, lib, world, shell, log, wakes: () => log("wakes").map((line) => JSON.parse(line)) };
}
export const mail = (id, from, extra = {}) => ({ id, version: "1", kind: "mail", note: "inbox/direct.md", thread: "t_" + id, from, disposition: "actionable", ...extra });
