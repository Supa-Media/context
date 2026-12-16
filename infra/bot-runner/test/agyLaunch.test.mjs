import assert from "node:assert/strict";
import childProcess, { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { headless } from "../src/agy-headless.mjs";

test("Antigravity headless launches Context and inbox alongside native tools and keeps probes restricted", async (t) => {
  const scratch = mkdtempSync(join(tmpdir(), "agy-launch-"));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const servers = {
    context: { serverUrl: "https://example.invalid/mcp" },
    inbox: { command: "node", args: ["/synthetic/inbox.mjs"] },
  };

  for (const name of ["BUILD_TARGET", "NODE_ENV", "GOOGLE_CLOUD_PROJECT"]) {
    const initial = process.env[name];
    t.after(() => {
      if (initial === undefined) delete process.env[name];
      else process.env[name] = initial;
    });
  }
  process.env.BUILD_TARGET = "fixture";
  process.env.NODE_ENV = "test";
  process.env.GOOGLE_CLOUD_PROJECT = "synthetic";

  for (const probe of [false, true]) {
    const dev = !probe;
    const home = join(scratch, String(dev));
    const source = join(home, "example.js");
    const events = [];
    const spawn = t.mock.method(childProcess, "spawn", (file, args, options) => {
      assert.equal(file, "agy");
      assert.equal(options.env.HOME, home);
      assert.equal(options.env.BUILD_TARGET, dev ? "fixture" : undefined);
      assert.equal(options.env.NODE_ENV, dev ? "test" : undefined);
      assert.equal(options.env.GOOGLE_CLOUD_PROJECT, dev ? "synthetic" : undefined);
      assert.deepEqual(JSON.parse(readFileSync(join(home, ".gemini/config/mcp_config.json"), "utf8")), { mcpServers: servers });
      const { permissions, useG1Credits } = JSON.parse(args[args.indexOf("--settings") + 1]);
      assert.equal(useG1Credits, false);
      assert.ok(permissions.allow.includes("mcp(context/*)"));
      assert.ok(permissions.allow.includes("mcp(inbox/*)"));
      assert.ok(permissions.deny.includes("read_url(*)"));
      assert.ok(permissions.deny.includes("execute_url(*)"));

      // Simulate the vendor CLI honoring the launcher permissions with local fixtures.
      const calls = ["write_file(*)", "read_file(*)", "command(*)"];
      for (const call of calls) {
        assert.equal(permissions.allow.includes(call), dev);
        assert.equal(permissions.deny.includes(call), !dev);
      }
      const allowed = calls.every(call => permissions.allow.includes(call) && !permissions.deny.includes(call));
      const proc = new EventEmitter();
      proc.stdin = new PassThrough();
      proc.stdout = new PassThrough();
      setImmediate(() => {
        if (allowed) writeFileSync(source, "process.stdout.write(String(40 + 2))");
        const status = allowed && readFileSync(source, "utf8").includes("40 + 2") &&
          execFileSync(process.execPath, [source], { env: {}, encoding: "utf8" }) === "42"
          ? "SUCCESS" : "DENIED";
        proc.stdout.end(JSON.stringify({ event: "result", result: { status } }) + "\n");
        proc.emit("close", 0);
      });
      return proc;
    });
    syncBuiltinESMExports();
    try {
      assert.equal(await headless({
        home, model: "fixture-model", prompt: "Edit and check example.js", seconds: 10,
        servers, ...(probe ? { probe } : {}), onEvent: event => events.push(event),
      }), dev ? 0 : 1);
      assert.equal(existsSync(source), dev);
      assert.equal(events.at(-1)?.result.status, dev ? "SUCCESS" : "DENIED");
    } finally {
      spawn.mock.restore();
      syncBuiltinESMExports();
    }
  }
});
