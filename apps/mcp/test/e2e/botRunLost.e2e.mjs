/**
 * End to end: a bot works on somebody's computer, the computer is switched off half way, and the work is done again
 * when it is back (Closer's QA of context#1766, item 5).
 *
 * The real `context-machine` binary, killed outright and started again on the state it left on disk, over a real
 * socket to the workspace object's real machine rows, sockets and bots' queue (`botRunner/machineRun.js`,
 * `machineRunGate.js`). Stand-ins: the control plane (`botOnMachineWorld.mjs`) and Claude Code, a script that keeps
 * what it was told and works until it is let go.
 *
 * Sabotage record (2026-12-24): `settle` without the redo → "the work is started again" times out.
 *
 * Needs the runner built, as `vmDeviceMail.e2e.mjs` does; skipped without it locally, and fails in CI.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { MACHINE_HEADER } from "../../src/workspaceStore/machineSockets.js";
import { WS, world } from "../botOnMachineWorld.mjs";
import { bridgeOf, joinBridge } from "./runnerSocket.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const BIN = process.env.CONTEXT_MACHINE_BIN ?? join(HERE, "../../../machine-runner/target/debug/context-machine");
const HAVE_BIN = existsSync(BIN);
if (!HAVE_BIN && process.env.CI) throw new Error(`the runner is not built at ${BIN}: run cargo build in apps/machine-runner first`);

const MACHINE = "mch_nora";
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");

/** Claude Code's stand-in: keeps the first line it is told in a file of its own, waits for `go`, then answers. */
const claudeIn = (dir) => `#!/bin/bash
if [ "$1" = "auth" ]; then echo '{"loggedIn": true}'; exit 0; fi
if [ "$1" = "--version" ]; then echo '2.1.358 (Claude Code)'; exit 0; fi
sid=""; prev=""
for a in "$@"; do
  if [ "$prev" = "--session-id" ] || [ "$prev" = "--resume" ]; then sid="$a"; fi
  prev="$a"
done
echo "{\\"type\\":\\"system\\",\\"subtype\\":\\"init\\",\\"session_id\\":\\"$sid\\"}"
IFS= read -r first
echo "$first" > '${dir}/told/'$$.tmp && mv '${dir}/told/'$$.tmp '${dir}/told/'$$.json
echo '{"type":"assistant","message":{"content":[{"type":"text","text":"Working on it."}]}}'
for i in $(seq 1 600); do [ -e '${dir}/go' ] && break; sleep 0.1; done
echo '{"type":"result","subtype":"success","is_error":false,"result":"all done","usage":{"input_tokens":5,"output_tokens":7}}'
`;

async function until(what, check, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

test("a computer switched off during a bot's run: the status says so, and the work is done again when it is back", { skip: !HAVE_BIN && "the runner is not built" }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bot-lost-"));
  for (const each of ["state", "bin", "told", "home"]) mkdirSync(join(dir, each), { mode: 0o700 });
  const claude = join(dir, "bin/claude");
  writeFileSync(claude, claudeIn(dir));
  chmodSync(claude, 0o755);
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  // The last 32 bytes of the PKCS#8 form are the seed the runner keeps in its key file.
  const seed = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).slice(-32);
  const keep = (name, text) => writeFileSync(join(dir, "state", name), text, { mode: 0o600 });
  keep("key", b64url(seed));
  keep("grant", "machine-grant-0123456789");
  keep("machine.json", JSON.stringify({ machineId: MACHINE, name: "Nora's laptop" }));

  let next = null;
  const w = world({ clock: { get at() { return Date.now(); } }, pair: () => [null, next], upgraded: () => ({ status: 101 }) });
  await w.add(MACHINE, "user_nora", {}, { publicKey: b64url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))) });

  const wires = new Set();
  const server = createServer((_req, res) => res.writeHead(404).end());
  server.on("upgrade", (req, socket) => {
    wires.add(socket);
    next = bridgeOf(socket);
    const bridge = next;
    const response = w.sockets.accept({ headers: new Headers({ [MACHINE_HEADER]: JSON.stringify({ machineId: MACHINE, workspaceId: WS }) }) });
    assert.equal(response.status, 101);
    joinBridge(bridge, socket, req, w.sockets);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  let runner = null;
  const start = () => {
    runner = spawn(BIN, ["--data-dir", join(dir, "state"), "run", "--no-keep-awake", "--socket-url", `ws://127.0.0.1:${server.address().port}/machines/socket`], {
      env: { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}`, HOME: join(dir, "home"), CONTEXT_MACHINE_WORK: join(dir, "work"), CONTEXT_MACHINE_TEST_KEY_APART: "1", NO_PROXY: "127.0.0.1", no_proxy: "127.0.0.1" },
      stdio: "ignore",
    });
  };
  const off = async () => {
    if (runner === null || runner.exitCode !== null || runner.signalCode !== null) return;
    const gone = new Promise((resolve) => runner.once("exit", resolve));
    runner.kill("SIGKILL");
    await gone;
  };
  // What the object does by itself: the queue's own background work, and its alarm.
  const pump = setInterval(() => void w.settle(), 50);
  t.after(async () => {
    writeFileSync(join(dir, "go"), "");
    clearInterval(pump);
    await off();
    for (const wire of wires) wire.destroy();
    server.close();
    await new Promise((resolve) => setTimeout(resolve, 300));
    rmSync(dir, { recursive: true, force: true });
  });
  const told = () => readdirSync(join(dir, "told")).filter((name) => name.endsWith(".json")).map((name) => readFileSync(join(dir, "told", name), "utf8"));
  const status = () => w.computers.status("ledger");

  start();
  await until("the computer to be ready", () => w.sockets.online(MACHINE) && w.machines.get(MACHINE).status?.ready === true, 70_000);
  await w.deliver();
  const [first] = await until("the bot to be at work", () => (told().length === 1 && w.machines.run(w.row()?.run)?.state === "running" ? told() : null));
  assert.doesNotMatch(first, /cut off/);
  const lost = w.row().run;
  assert.equal(status().waiting, null);

  await off();
  const gone = await until("the status to say it went away", () => (status().waiting ? status() : null));
  assert.equal(gone.waiting.reason, "wentAway");
  assert.equal(gone.computer.id, MACHINE);
  assert.equal(w.row().run, lost, "nothing is started while it is gone");

  start();
  // Its first status can say "not ready" for up to a minute.
  await until("the work is started again", () => told().length === 2, 80_000);
  assert.ok(told().some((words) => /last run was cut off when its computer went away/.test(words)));
  assert.notEqual(w.row().run, lost);
  assert.equal(w.machines.run(lost).result.outcome, "lost");
  assert.equal(status().waiting, null);

  writeFileSync(join(dir, "go"), "");
  await until("the bot to be done", () => w.row() === null);
  assert.equal(status().state, "idle");
  assert.equal(status().last.outcome, "finished");
  assert.equal(told().length, 2, "done again once, not for ever");
});
