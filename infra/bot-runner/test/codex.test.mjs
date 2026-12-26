import { test } from "node:test";
import assert from "node:assert/strict";
import shared from "../../../packages/shared/src/botRunner.cjs";
import { EVENT_READERS } from "../src/transcript.js";
import { runCommand } from "../src/scripts.js";
import { injectFetch } from "../src/egressPlan.js";

test("Codex cards use OpenAI, never fall through to Claude or unpriced models", () => {
  const card = { runs_on: "cloudflare", harness: "codex", billing: "subscription", model: "gpt-5.4" };
  assert.ok(shared.runsOnCloudflare(card));
  assert.equal(shared.runSettings(card).model, card.model);
  assert.equal(shared.costOf("gpt-6.3-astra", 1000000, 1000000), 48);
  assert.equal(shared.runSettings({ ...card, model: "gpt-6.3-astra" }).model, "gpt-6.3-astra");
  assert.ok(shared.costOf(card.model, 100000, 100000) > 0);
  assert.equal(shared.runsOnCloudflare({ ...card, model: "unknown" }), false);
  assert.equal(shared.runsOnCloudflare({ ...card, billing: "anthropic-key" }), false);
  assert.match(runCommand("codex")[2], /codex exec/);
  assert.doesNotMatch(runCommand("codex")[2], /claude -p/);
});
test("Codex transcript excludes private reasoning and arguments", () => {
  const events = EVENT_READERS.codex(
    ["reasoning", "agent_message", "mcp_tool_call"]
      .map((type) =>
        JSON.stringify({
          type: "item.completed",
          item: { type, text: type === "reasoning" ? "private" : "answer", tool: "fetch", arguments: "private" },
        }),
      )
      .join("\n"),
  );
  assert.equal(events.length, 2);
  assert.doesNotMatch(JSON.stringify(events), /private/);
});
test("Codex credential limited to model calls", async () => {
  const props = { host: "chatgpt.com", header: "Authorization", value: "Bearer test", codexAccount: "demo", route:"us" };
  const call = (path, method) =>
    injectFetch(new Request("https://chatgpt.com" + path, { method }), props, (req) => new Response(req.headers.get("chatgpt-account-id")));
  const discovery = await (await call("/backend-api/wham/accounts/check","GET")).json();
  assert.deepEqual(discovery.accounts,[{id:"injected",workspace_backend_origin:"https://chatgpt.com",account_routing_override:"us"}]);
  assert.equal((await call("/backend-api/me", "GET")).status, 403);
  assert.equal(await (await call("/backend-api/codex/responses", "POST")).text(), "demo");
});

import { execFileSync } from "node:child_process";
import { resultCommand } from "../src/scripts.js";
import { errorOf } from "../src/ledger.js";
import { errorLines, runDiagnostics } from "../../../packages/shared/src/botRunErrors.cjs";

test("recover only fixed failure codes from terminal events and CLI diagnostics", () => {
  const run = (events, stderr = "") => {
    const script = resultCommand()[2].replace('"/tmp/botrun/out.jsonl"', "0")
      .replace('read("/tmp/botrun/err.log")', JSON.stringify(stderr));
    const raw = execFileSync("bash", ["-c", script], {
      input: events.map(e => JSON.stringify(e)).join("\n"), encoding: "utf8",
    });
    assert.doesNotMatch(raw, /private|example.org/);
    return JSON.parse(raw).codexFailure;
  };
  const failed = {type:"turn.failed",error:{message:"unknown private@example.org"}};
  const detail = {type:"error",message:"unexpected status 429 private@example.org"};
  assert.equal(run([detail, failed]), "request-429");
  assert.equal(run([detail, {type:"turn.completed"}]), undefined);
  assert.equal(run([detail, {type:"turn.failed",error:{message:"context window exceeded"}}]), "context");
  assert.equal(run([failed], "ERROR compact HTTP 503 private@example.org"), "compact-503");
  assert.equal(run([{type:"item.completed",item:detail}, failed]), "other");
});

// A coordinator's run ends with a row of its own, so its last turn's failure was never read (SUPA-473, 2026-12-26: six runs
// in a night said only "exit 1", and each sent its bot to the backup sign-in for three hours).
test("a coordinator's run says why its last Codex turn failed, or that it was cut off and on what", () => {
  const run = (events, stderr = "") => {
    const script = resultCommand()[2].replace('"/tmp/botrun/out.jsonl"', "0").replace('read("/tmp/botrun/err.log")', JSON.stringify(stderr));
    const raw = execFileSync("bash", ["-c", script], { input: events.map((e) => JSON.stringify(e)).join("\n"), encoding: "utf8" });
    assert.doesNotMatch(raw, /private|example.org/);
    return JSON.parse(raw);
  };
  const end = (codexTurn, message = "") => ({ type: "result", subtype: "error_during_execution", is_error: true, codexTurn, error: { message }, result: "I read the private mail." });
  const started = { type: "turn.started" }, failed = { type: "turn.failed", error: { message: "unknown private@example.org" } };
  const waiting = { type: "error", message: "Reconnecting... 2/5 (unexpected status 429 private@example.org)" };
  const why = (events, stderr) => { const { codexFailure, codexCause } = run(events, stderr); return [codexFailure, codexCause]; };
  assert.deepEqual(why([started, failed, end("failed", "You've hit your usage limit.")]), ["quota", undefined]);
  assert.deepEqual(why([started, waiting, failed, end("failed", "unknown")]), ["request-429", undefined]);
  assert.deepEqual(why([started, waiting, end("cut")]), ["cut", "request-429"]);
  assert.deepEqual(why([started, waiting, { type: "turn.completed" }, started, end("cut")]), ["cut", undefined], "an earlier turn's trouble is not this one's");
  assert.deepEqual(why([started, waiting, { type: "turn.completed" }, { type: "result", subtype: "success", is_error: false }]), [undefined, undefined]);
  const cut = run([started, waiting, end("cut")]);
  assert.match(errorOf(1, cut), /ran out of time/);
  assert.match(errorLines({ exit: 1, harness: "codex", diagnostics: runDiagnostics(cut) }).join("\n"), /ran out of time\. Before that: .*HTTP 429/);
  assert.equal(runDiagnostics({ codexFailure: "cut", codexCause: "private@example.org" }).codexCause, "other");
});

test("failed Codex turns disclose only a fixed category, including on a failed inbox refresh", () => {
  const [, , script] = resultCommand();
  for (const [message, expected] of [
    ["unexpected status 403 Forbidden https://chatgpt.com/backend-api/codex/responses/compact", /compaction.*403/],
    ["stream disconnected before completion", /interrupted/],
    ["context window exceeded", /context window/],
    ["unrecognized", /Codex turn failed/],
  ]) {
    const input = JSON.stringify({type:"turn.failed",error:{message:message+" private@example.org"}});
    const raw = execFileSync("bash", ["-c",script.replace('"/tmp/botrun/out.jsonl"', "0")],{input, encoding:"utf8"});
    const result = JSON.parse(raw);
    assert.doesNotMatch(raw, /private|example.org|https:/);
    assert.match(errorOf(1,result),expected);
    assert.match(errorOf(75,result),expected);
  }
  assert.match(errorOf(75,{}), /refresh the inbox/);
  assert.doesNotMatch(errorOf(1,{codexFailure:"private@example.org"}), /private/);
});

import { CODEX_INBOX, codexSetup } from "../src/codex.js";
import { codexFailure } from "../src/codexFailure.js";

test("managed inbox limits history and preserves review, priority and duplicate safeguards", () => {
  assert.match(codexSetup(true), /tool_output_token_limit = 4096/);
  assert.match(codexSetup(true), /model_auto_compact_token_limit = 64000/);
  assert.doesNotMatch(codexSetup(false), /model_auto_compact_token_limit/);
  assert.match(CODEX_INBOX, /scanning all rows.*actionable mail.*urgent work first/);
  assert.match(CODEX_INBOX, /existing replies.*permitted.*Verify delivery.*Do not repeat/);
  assert.equal(codexFailure("API error 413: private"),"request-413");
  assert.equal(codexFailure("The encrypted content could not be verified"),"encrypted");
  assert.equal(codexFailure("agent thread limit reached"),"threads");
  assert.equal(codexFailure("turn failed"),"unspecified");
});

test("managed Codex uses plain JSON through the relay and only configured MCP servers", async () => {
  const { harnessOf } = await import("../src/harnesses.js");
  for (const script of [harnessOf("codex").probe, runCommand("codex")[2]]) {
    for (const feature of ["apps", "plugins", "enable_request_compression"]) {
      assert.ok(script.includes("--disable " + feature), feature);
    }
  }
});

test("bad Context configuration stops Codex before inference", () => {
  const setup = codexSetup(true).replaceAll("/tmp/botrun", "$scratch");
  const result = execFileSync("bash", ["-c", [
    'scratch=$(mktemp -d) || exit 1',
    "trap 'rm -rf \"$scratch\"' EXIT",
    "(", setup, "echo launched", ") 2>/dev/null || echo failed",
  ].join("\n")], { env: { PATH: process.env.PATH, MCP_CONFIG: "{}" }, encoding: "utf8" });
  assert.equal(result.trim(), "failed");
});

test("a subscription usage limit is read as limited, never as its text, and waits instead of counting a crash", async () => {
  const { LIMITED_ERROR, LIMITED_RETRY_MS } = await import("../src/ledger.js");
  const run = (result) => {
    const script = resultCommand()[2].replace('"/tmp/botrun/out.jsonl"', "0");
    const raw = execFileSync("bash", ["-c", script], { input: JSON.stringify({ type: "result", is_error: true, result }), encoding: "utf8" });
    assert.doesNotMatch(raw, /Dec 18|resets/);
    return JSON.parse(raw);
  };
  const limited = run("You've hit your weekly limit · resets Dec 18, 9am (UTC)");
  assert.equal(limited.limited, true);
  assert.equal(errorOf(1, limited), LIMITED_ERROR);
  assert.equal(run("You've reached your usage limit").limited, true);
  assert.equal(run("The tests hit a limit of 10 retries").limited, undefined);
  assert.ok(LIMITED_RETRY_MS >= 60 * 60 * 1000);
});
