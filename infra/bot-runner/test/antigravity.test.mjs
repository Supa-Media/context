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
import { afterMigration } from "../src/work.mjs";
import { openWorkspace } from "../src/workspace.js";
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
test("Google command has one print argument, pinned ID, subscription overages off and no shell", () => {
  const args = agyCommand(card.model, { context: {} }, 80, "hello");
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
test("isolated runs never read or replace a previous workspace", async () => {
  let started;
  const box = {
    start(options) {
      started = options;
    },
  };
  const storage = new Proxy(
    {},
    {
      get() {
        throw Error("snapshot accessed");
      },
    },
  );
  const result = await openWorkspace(box, storage, { isolated: true });
  assert.equal(result.restored, false);
  assert.ok(started && !started.containerSnapshot);
});
test("migration excludes old asks and unthreaded mail", () => {
  const at = Date.now(),
    mail = { at: at + 1, kind: "mail", thread: "t_1" };
  assert.deepEqual(
    afterMigration(
      [
        mail,
        { ...mail, at },
        { ...mail, at: 0 },
        { ...mail, kind: "comment", at },
        { ...mail, thread: null },
      ],
      String(at),
    ),
    [mail],
  );
  assert.throws(() => afterMigration([mail], "bad"));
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
});

import { googlePrompt } from "../src/scripts.js";
test("current role work survives migration without replaying historical asks", () => {
  const at = Date.now();
  const live = [
    { kind: "decision", authority: { id: "d", positions: ["cto"] } },
    { kind: "project", role: "owner" },
    { kind: "comment", thread: "ct", at },
    ...["doc", "routine", "held"].map(kind => ({kind, at})),
  ];
  const old = live.slice(2).flatMap(row => [{...row,at:at-1},{...row,at:undefined}]);
  assert.deepEqual(afterMigration([...live,...old],String(at-1)),live);
  assert.deepEqual(afterMigration(old,undefined),old);
  const prompt = googlePrompt("test","card.md");
  for (const phrase of ["action comment", "reply_to", "project_authority", "expectedVersion", "review rows"]) assert.ok(prompt.includes(phrase));
});
test("blocked role work passes the four fields required by the ledger", () => {
  const fields = {owner:"lead",condition:"confirm access",deadline:"2026-12-17",reference:"projects/test/about.md"};
  assert.deepEqual(argsOf({action:"blocked",keys:["a:b"],...fields}),["blocked","a:b",...Object.values(fields)]);
  assert.throws(() => argsOf({action:"blocked",keys:["a:b"],evidence:"not a blocker"}));
});
