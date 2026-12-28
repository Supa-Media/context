import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { AGY_HOME, AGY_LOGIN_DIR, AGY_RUN, AGY_USER, BOT_USER } from "../src/container.js";
import { harnessOf } from "../src/harnesses.js";
import { cleanCommand, resultCommand, runCommand, sweepCommand } from "../src/scripts.js";
import { keepWorkspace } from "../src/workspace.js";

const read = (rel) => readFileSync(new URL("../" + rel, import.meta.url), "utf8");

test("Dockerfile isolates Antigravity under locked-down agy user and sudoers wrapper", () => {
  const df = read("Dockerfile");
  assert.notEqual(AGY_USER, BOT_USER);
  assert.equal(AGY_USER, "1001:1001");
  assert.ok(/\bsudo\b/.test(df));
  assert.ok(df.includes("groupadd --gid 1001 agy"));
  assert.ok(df.includes("useradd --system --uid 1001 --gid 1001 --no-create-home --shell /usr/sbin/nologin -G bot agy"));
  assert.ok(df.includes('test "$(id -u agy):$(id -g agy)" = "1001:1001"'));
  assert.ok(df.includes("chmod 0750 /home/bot"));
  assert.ok(df.includes("chmod 2775 /home/bot/work"));
  assert.ok(df.includes("/usr/local/bin/agy-run"));
  assert.ok(df.includes('export HOME="/tmp/agy-private"'));
  assert.ok(df.includes('""|probe|helper)'));
  assert.ok(df.includes("Defaults!/usr/local/bin/agy-run env_reset"));
  assert.ok(df.includes("bot ALL=(agy) NOPASSWD: /usr/local/bin/agy-run"));
  assert.ok(df.includes("visudo -cf /etc/sudoers.d/agy-run"));
  // Wrapper refuses arbitrary env vars like PROFILE_KEY, PROFILE_DATA, or PATH.
  const keepLine = df.match(/env_keep \+= "([^"]+)"/)?.[1] ?? "";
  assert.ok(keepLine.includes("MODEL"));
  assert.ok(keepLine.includes("HELPER_WORKTREE"), "Antigravity helpers keep the runner's worktree path through sudo");
  assert.doesNotMatch(keepLine, /PROFILE_KEY|PROFILE_DATA|CONTEXT_TOKEN|CLAUDE_CODE/);
  assert.ok(read("src/agy-headless.mjs").includes('"HELPER_WORKTREE"'), "agy-headless forwards HELPER_WORKTREE into agy");
  assert.ok(read("src/agy-headless.mjs").includes('"safe.directory"'), "agy git trusts runner-owned worktrees");
  assert.ok(!read("src/agy-headless.mjs").includes('VALUE_0] = "*"'), "agy trusts only the helper's worktree, never every repository");
  assert.ok(read("src/agy-headless.mjs").includes("readdirSync(worktree"), "multi-repo helpers trust each child repository too");
  assert.ok(df.includes("umask 002"), "agy creates group-writable files so the bot can sweep its worktree");
});

test("agy-box keeps AGY_HOME and AGY_LOGIN_DIR separate and runs every exec as AGY_USER", () => {
  const box = read("src/agy-box.js");
  assert.notEqual(AGY_LOGIN_DIR, AGY_HOME);
  assert.ok(box.includes("user: AGY_USER"));
  assert.ok(!box.includes("user: BOT_USER"));
  assert.ok(box.includes('mkdir -m 700 "$HOME"'));
  assert.ok(box.includes('mkdir -m 700 "$HOME" ' + "$" + "{AGY_LOGIN_DIR}"));
  assert.doesNotMatch(box, /\/tmp\/answer|\/tmp\/url|\/tmp\/ended/);
});

test("Antigravity harness invokes agy-run via sudo and cleans profile under AGY_USER", () => {
  const adapter = harnessOf("antigravity");
  assert.equal(adapter.cleanUser, AGY_USER);
  assert.equal(adapter.helper, "sudo -n -u agy " + AGY_RUN + " helper");
  const launch = runCommand("antigravity")[2];
  assert.ok(launch.includes("sudo -n -u agy " + AGY_RUN));
  assert.ok(launch.includes("chmod 0770 /tmp/botrun /tmp/botrun/inbox /tmp/botrun/taken"));
  assert.ok(!runCommand("claude-code")[2].includes("chmod 0770 /tmp/botrun"));
  const clean = cleanCommand("antigravity")[2];
  assert.ok(clean.includes("[ -e /tmp/botrun/clean ] || exit 3"));
  assert.ok(clean.includes("agy-profile.mjs clean " + AGY_HOME));
  assert.equal(cleanCommand("claude-code"), null);
  assert.equal(cleanCommand("codex"), null);
  const sweep = sweepCommand("antigravity")[2];
  assert.ok(!sweep.includes("agy-profile.mjs clean"));
  assert.ok(sweep.includes(AGY_HOME), "sweepCommand still verifies AGY_HOME is gone");
});

test("keepWorkspace runs Antigravity clean as AGY_USER before BOT_USER sweep and aborts if clean fails", async () => {
  const mkStore = () => {
    const map = new Map([["workspace", { snapshot: { id: "s1" }, image: "img", at: 1 }], ["boxImage", "img"]]);
    return { map, get: async (k) => map.get(k), put: async (k, v) => map.set(k, v), delete: async (k) => map.delete(k) };
  };
  for (const cleanExit of [0, 4]) {
    const calls = [];
    let snapped = 0;
    const box = {
      running: true,
      images: { base: "img" },
      exec: async (argv, opts) => {
        const isClean = argv[2].includes("agy-profile.mjs clean");
        calls.push({ isClean, user: opts.user });
        return { exitCode: isClean ? cleanExit : 0 };
      },
      snapshotContainer: async () => { snapped += 1; return { id: "s2" }; },
    };
    const out = await keepWorkspace(box, mkStore(), { harness: "antigravity" });
    if (cleanExit === 0) {
      assert.deepEqual(calls, [{ isClean: true, user: AGY_USER }, { isClean: false, user: BOT_USER }]);
      assert.equal(out.kept, true);
      assert.equal(snapped, 1);
    } else {
      assert.deepEqual(calls, [{ isClean: true, user: AGY_USER }]);
      assert.equal(out.kept, false);
      assert.equal(snapped, 0);
    }
  }
});

test("resultCommand flags Antigravity limited:true and quota/429 error text", () => {
  const script = resultCommand()[2];
  assert.ok(script.includes("o.limited===true"));
  assert.ok(script.includes("quota|resource.?exhausted|rate.?limit"));
  const ah = read("src/agy-headless.mjs");
  assert.ok(ah.includes("limited: true"));
  assert.ok(ah.includes("if (!probe) {"));
  const runner = read("src/runner.js");
  assert.ok(runner.includes("quotaUnavailable"));
  assert.ok(runner.includes("environmentHealthyPeers === true"));
});

test("agyAction login-start builds valid bash with literal PIPESTATUS and returns pending URL without throwing", async () => {
  const { agyAction } = await import("../src/agy-box.js");
  const { execFileSync } = await import("node:child_process");
  const recorded = [];
  const storeMap = new Map();
  const runner = {
    endLogin: async () => { storeMap.delete("login"); },
    storage: {
      put: async (entries) => { for (const [k, v] of Object.entries(entries)) storeMap.set(k, v); },
      setAlarm: async () => {},
    },
    read: async (k) => storeMap.get(k),
  };
  const box = {
    running: true,
    start: () => {},
    setInactivityTimeout: async () => {},
    monitor: async () => {},
    exec: async (argv, opts) => {
      recorded.push({ argv, opts });
      const cmd = argv[2];
      if (cmd.includes("mkfifo")) {
        // Must contain literal bash PIPESTATUS expansion and parse cleanly with bash -n.
        assert.ok(cmd.includes("echo $" + "{PIPESTATUS[0]} > " + AGY_LOGIN_DIR + "/ended"), cmd);
        execFileSync("bash", ["-n", "-c", cmd]);
        return { exitCode: Promise.resolve(0) };
      }
      const stdout = cmd.includes("cat " + AGY_LOGIN_DIR + "/url")
        ? "https://accounts.google.com/o/oauth2/auth?redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&state=x&response_type=code&code_challenge=y&code_challenge_method=S256"
        : "";
      return { output: async () => ({ stdout: new TextEncoder().encode(stdout), exitCode: 0 }) };
    },
  };
  const out = await agyAction(runner, { container: box, waitUntil: () => {} }, { op: "login-start", loginId: "a".repeat(32) });
  assert.equal(out.state, "pending");
  assert.equal(out.loginId, "a".repeat(32));
  assert.equal(out.url, "https://accounts.google.com/o/oauth2/auth?redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&state=x&response_type=code&code_challenge=y&code_challenge_method=S256");
  assert.ok(recorded.length >= 2);
  assert.ok(recorded.every((call) => call.opts.user === AGY_USER));
});
