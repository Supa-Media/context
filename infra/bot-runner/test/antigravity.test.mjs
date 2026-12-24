import test from "node:test";
import assert from "node:assert/strict";
import config from "../../../packages/shared/src/botRunner.cjs";
import errors from "../../../packages/shared/src/botRunErrors.cjs";
const card = {
  runs_on: "cloudflare",
  harness: "antigravity",
  billing: "subscription",
  model: "gemini-4-neon-medium",
};
test("unverified Antigravity cannot start Claude", () =>
  assert.equal(
    config.runsOnCloudflare(card) &&
      config.runSettings(card).harness === "claude-code",
    false,
  ));
test("unfamiliar IDs round trip without a default", () =>
  assert.equal(
    config.runSettings({ ...card, model: "Fixture-ID.42" }).model,
    "Fixture-ID.42",
  ));
test("API billing refused", () =>
  assert.equal(
    config.runsOnCloudflare({ ...card, billing: "anthropic-key" }),
    false,
  ));
test("separate errors use actual harness and hide arbitrary text", () => {
  const lines = errors
    .errorLines({
      ...card,
      exit: 75,
      diagnostics: {
        modelExit: 124,
        inboxStage: "end",
        inboxCode: "http-503",
        message: "private fixture",
      },
    })
    .join("\n");
  assert.match(lines, /503/);
  assert.doesNotMatch(lines, /private fixture/);
  assert.match(lines, /Antigravity.*124/);
});

import {
  googleLogin,
  agyModels,
  agyQuota,
  agyResult,
} from "../src/antigravity.js";
import { agyCommand } from "../src/agy-headless.mjs";
import { handle, argsOf } from "../src/agy-inbox.mjs";
import { seal, restore } from "../src/agy-profile.mjs";
import { randomBytes } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  symlinkSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("only the provider's exact HTTPS callback with S256 is accepted", () => {
  const url =
    "https://accounts.google.com/o/oauth2/auth?redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&state=x&response_type=code&code_challenge=y&code_challenge_method=S256";
  assert.equal(googleLogin(url), url);
  for (const spoof of [
    url + "&state=another",
    url.replace("accounts.google.com", "accounts.google.com.example"),
    url.replace("S256", "plain"),
    url.replace("antigravity.google", "example.org"),
    url + "&access_token=x",
  ])
    assert.equal(googleLogin(spoof), null);
});
test("parse account model rows exactly, reject duplicates, unknown quota and failed streams", () => {
  const row = "Fixture-1\tSome model (High)";
  assert.deepEqual(agyModels(row), [
    { id: "Fixture-1", label: "Some model (High)" },
  ]);
  assert.deepEqual(agyModels(row + "\n" + row), []);
  assert.deepEqual(agyQuota('{"usage":{}}'), []);
  assert.equal(
    agyResult(
      '{"event":"result","result":{"status":"ERROR","error":"private"}}',
    ).is_error,
    true,
  );
  assert.equal(agyResult("").is_error, true);
});
test("Google probe command has one print argument, pinned ID, subscription overages off and no shell", () => {
  const args = agyCommand(card.model, {}, 80, "hello", true);
  assert.equal(args.at(-1), "--print=hello");
  assert.equal(args[args.indexOf("--model") + 1], card.model);
  const settings = JSON.parse(args[args.indexOf("--settings") + 1]);
  assert.equal(settings.useG1Credits, false);
  assert.ok(settings.permissions.deny.includes("command(*)"));
  assert.throws(() => agyCommand("", {}, 80, "hello"));
});
test("profile excludes symlinks, history and MCP configuration, and rejects tampering", (t) => {
  const home = mkdtempSync(join(tmpdir(), "test-agy-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const key = randomBytes(32).toString("base64");
  mkdirSync(join(home, "history"));
  for (const f of ["session", "history/chat", "mcp_config.json"])
    writeFileSync(join(home, f), "fixture");
  symlinkSync(join(home, "session"), join(home, "alias"));
  const data = seal(home, key);
  const out = join(home, "out");
  assert.throws(() => restore(out, randomBytes(32).toString("base64"), data));
  restore(out, key, data);
  assert.deepEqual(readdirSync(out), ["session"]);
});
test("MCP adapter pages large inboxes and strips failing tool output", async () => {
  const request = (offset) => ({
    method: "tools/call",
    id: 1,
    params: { name: "work", arguments: { action: "overview", offset } },
  });
  const run = async () => ({
    stdout: JSON.stringify(Array.from({ length: 45 }, (_, id) => ({ id }))),
  });
  const last = JSON.parse(
    (await handle(request(40), run)).result.content[0].text,
  );
  assert.equal(last.nextOffset, null);
  assert.equal(last.rows.length, 5);
  assert.equal(
    JSON.parse((await handle(request(0), run)).result.content[0].text)
      .nextOffset,
    20,
  );
  const failure = await handle(request(0), async () => {
    throw Error("private");
  });
  assert.equal(failure.result.isError, true);
  assert.doesNotMatch(JSON.stringify(failure), /private/);
  // SUPA-317: the box's budget lines lead the overview; the adapter hands them on beside the rows.
  const budget = "Box: Standard-3 (8 GiB, 2 vCPU)\nLight helpers: 3 of 10 running, 7 free.";
  const withBudget = JSON.parse((await handle(request(0), async () => ({ stdout: budget + "\n" + JSON.stringify([{ id: 1 }]) }))).result.content[0].text);
  assert.equal(withBudget.budget, budget);
  assert.deepEqual(withBudget.rows, [{ id: 1 }]);
});

import { googlePrompt } from "../src/scripts.js";
import { antigravityDiagnostic, emitAntigravityDiagnostic } from "../src/agyDiagnostics.js";
import { prepareGoogle } from "../src/agy-box.js";
test("Antigravity setup diagnostics allow only fixed stage and reason codes", () => {
  assert.equal(antigravityDiagnostic("dev_bypass", "bypassed", "intentional_dev_bypass"), null);
  const emitted = [];
  assert.equal(emitAntigravityDiagnostic((event) => emitted.push(event), "profile", "ok", "eligible"), true);
  assert.deepEqual(emitted, [{ event: "antigravity_setup", stage: "profile", outcome: "ok", reason: "eligible" }]);
  assert.equal(emitAntigravityDiagnostic(() => { throw Error("secret profile /repo"); }, "profile", "failed", "profile_restore_failed"), false);
  for (const args of [
    ["profile", "failed", "profile_restore_failed"],
    ["profile", "failed", "private profile: token=secret"],
    ["https://private/repo", "ok", "eligible"],
    ["models", "private output", "model_unavailable"],
  ]) {
    const event = antigravityDiagnostic(...args);
    assert.equal(event === null || !JSON.stringify(event).match(/secret|private|https|token/i), true);
  }
});
test("prepareGoogle emits only stage codes for synthetic success and failures", async () => {
  const fixture = (modelOutput, quotaOutput, restore = true) => ({ exec: async ([, , command]) => ({ output: async () => ({ exitCode: 0, stdout: new TextEncoder().encode(command.includes("agy models") ? modelOutput : command.includes("agy usage") ? quotaOutput : restore ? "ready" : "no") }) }) });
  const model = "gemini-4-neon-medium\tFixture Model";
  const quota = JSON.stringify({command:{data:{groups:[{buckets:[{window:"day",remaining_fraction:0.5,reset_time:"2030-01-01T00:00:00Z"}]}]}}});
  for (const [box, expected, result] of [
    [fixture(model, quota), ["profile:started", "profile:ok", "models:started", "models:ok", "quota:started", "quota:ok"], true],
    [fixture("", quota), ["profile:started", "profile:ok", "models:started", "models:failed"], false],
    [fixture(model, "{}"), ["profile:started", "profile:ok", "models:started", "models:ok", "quota:started", "quota:failed"], false],
    [fixture(model, quota, false), ["profile:started", "profile:failed"], false],
  ]) {
    const events=[];
    assert.equal(await prepareGoogle(box,{key:"fixture",data:"synthetic"},"gemini-4-neon-medium",(...codes)=>emitAntigravityDiagnostic(e=>events.push(e),...codes)),result);
    assert.deepEqual(events.map(e=>`${e.stage}:${e.outcome}`),expected);
    assert.doesNotMatch(JSON.stringify(events),/fixture|synthetic|gemini|secret|https/i);
  }
});
test("the Google prompt supports role work and older asks", () => {
  const prompt = googlePrompt("test","card.md");
  for (const phrase of ["action comment", "reply_to", "project_authority", "expectedVersion", "review rows", "older asks"]) assert.ok(prompt.includes(phrase));
});
test("blocked role work passes the four fields required by the ledger", () => {
  const fields = {owner:"lead",condition:"confirm access",deadline:"2026-12-17",reference:"projects/test/about.md"};
  assert.deepEqual(argsOf({action:"blocked",keys:["a:b"],...fields}),["blocked","a:b",...Object.values(fields)]);
  assert.throws(() => argsOf({action:"blocked",keys:["a:b"],evidence:"not a blocker"}));
});

test("normal runs allow native tools alongside Context and inbox, retaining URL restrictions", () => {
  for (const probe of [true, false]) {
    const args = agyCommand("fixture", { context: {}, inbox: {} }, 80, "example", probe);
    const { allow, deny } = JSON.parse(args[args.indexOf("--settings") + 1]).permissions;
    assert.ok(allow.includes("mcp(context/*)") && allow.includes("mcp(inbox/*)"));
    for (const tool of ["command(*)", "read_file(*)", "write_file(*)"]) {
      assert.equal(allow.includes(tool), !probe);
      assert.equal(deny.includes(tool), probe);
    }
    assert.ok(deny.includes("read_url(*)") && deny.includes("execute_url(*)"));
  }
});

test("Antigravity refresh pages use the saved overview and budget for lock contention", async () => {
  const commands = [];
  for (const offset of [0, 20]) {
    await handle({ id: 1, method: "tools/call", params: { name: "work", arguments: { action: "refresh", offset } } },
      async (file, args, options) => {
        commands.push([args.slice(5), options.timeout]);
        return { stdout: "[]" };
      });
  }
  assert.deepEqual(commands.map(([args]) => args), [["refresh", "--overview"], ["overview"]]);
  assert.ok(commands[0][1] >= 180000);
});
