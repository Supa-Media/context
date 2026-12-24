import { scrubSecrets } from "../../../packages/shared/src/botTranscript.cjs";
/**
 * A run's visible transcript, as the runner reads it (`src/transcript.js`): what the bot said and the tools it called,
 * never its thinking, cut to fit, with secrets already scrubbed before anything leaves the Worker. Fake values only.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

import botRunner from "../../../packages/shared/src/botRunner.cjs";
import { EVENT_READERS, MAX_EVENTS_CHARS, RUN_OUTPUT, claudeCodeEventsOf, eventsOf, readerErrorOf, readerOf, transcriptCommand } from "../src/transcript.js";
import { resultCommand, runCommand } from "../src/scripts.js";

const FAKE_KEY = "sk-ant-oat01-" + "Q".repeat(40);

/** A Claude Code `stream-json --verbose` run: a thinking block, a reply, a tool and its result, and a helper's call. */
const STREAM = [
  { type: "system", subtype: "init", tools: ["Bash"] },
  { type: "user", message: { content: [{ type: "text", text: "You are Ledger, a bot. The whole prompt." }] }, parent_tool_use_id: null },
  {
    type: "assistant",
    message: {
      content: [
        { type: "thinking", thinking: "PRIVATE REASONING about the ask" },
        { type: "redacted_thinking", data: "opaque" },
        { type: "text", text: "Two asks waiting. Starting helpers." },
        { type: "tool_use", id: "tu_1", name: "Bash", input: { command: "/tmp/botrun/next-asks" } },
      ],
    },
    parent_tool_use_id: null,
  },
  { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu_1", content: `{"type":"mail","note":"bots/nora/ledger/mail/nora.md"} key ${FAKE_KEY}` }] }, parent_tool_use_id: null },
  { type: "assistant", message: { content: [{ type: "tool_use", id: "tu_2", name: "mcp__context__write", input: { path: "x" } }] }, parent_tool_use_id: "tu_task" },
  { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu_2", is_error: true, content: [{ type: "text", text: "refused: not yours" }] }] }, parent_tool_use_id: "tu_task" },
  { type: "result", subtype: "success", usage: { input_tokens: 10, output_tokens: 5 }, result: "Done.", num_turns: 3 },
]
  .map((row) => JSON.stringify(row))
  .join("\n");

test("transcript: Claude Code's stream gives the bot's words and its tools, never its thinking or its prompt", () => {
  const events = claudeCodeEventsOf(STREAM + "\nnot json\n");
  assert.deepEqual(events.map((e) => [e.who, e.helper, e.name ?? e.text]), [
    ["bot", false, "Two asks waiting. Starting helpers."],
    ["tool", false, "Bash"],
    ["tool", true, "mcp__context__write"],
  ]);
  assert.equal(events[2].error, true);
  assert.equal(events[2].result, "refused: not yours");
  const text = JSON.stringify(events);
  assert.equal(text.includes("PRIVATE REASONING"), false);
  assert.equal(text.includes("opaque"), false);
  assert.equal(text.includes("The whole prompt"), false);
  // Short results: the reader cuts them before they leave the container.
  const long = claudeCodeEventsOf(
    [
      { type: "assistant", message: { content: [{ type: "tool_use", id: "a", name: "Read" }] } },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a", content: "x ".repeat(2000) }] } },
    ]
      .map((row) => JSON.stringify(row))
      .join("\n"),
  );
  assert.ok(long[0].result.length <= 240);
});

test("transcript: every harness a Cloudflare run can start has a reader, and its source runs on its own in node", () => {
  for (const harness of botRunner.CLOUD_HARNESSES) {
    assert.equal(typeof EVENT_READERS[harness], "function", `${harness} has no transcript reader`);
    const codex = harness === "codex";
    const google = harness === "antigravity";
    const input = google ? JSON.stringify({event:"result",result:{status:"SUCCESS",response:"Ready"}}) : codex ? JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Ready" } }) : STREAM;
    const out = execFileSync("node", ["-e", readerOf(harness)], { input }).toString();
    assert.deepEqual(JSON.parse(out), google || codex ? [{ who: "bot", helper: false, text: "Ready" }] : claudeCodeEventsOf(STREAM, scrubSecrets));
  }
  assert.equal(readerOf("grok"), null);
  // The reader comes in the environment and reads the run's own output file; nothing is an argument.
  const [, , script] = transcriptCommand();
  assert.match(script, /node -e "\$READER" < \/tmp\/botrun\/out\.jsonl/);
  assert.equal(RUN_OUTPUT, "/tmp/botrun/out.jsonl");
});

test("transcript: the reader still runs when the Worker bundle keeps function names (esbuild --keep-names)", async () => {
  // Wrangler bundles with keep_names, so a function's source can carry esbuild's `__name(...)` helper, which a bare
  // node in the container does not have. Every run then read no events ("The run left no visible output").
  const { build } = await import("esbuild");
  const bundled = await build({ entryPoints: [new URL("../src/transcript.js", import.meta.url).pathname], bundle: true, format: "esm", platform: "neutral", keepNames: true, write: false, mainFields: ["module", "main"] });
  const code = bundled.outputFiles[0].text;
  const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
  const reader = mod.readerOf("claude-code");
  assert.match(String(mod.EVENT_READERS["claude-code"]), /__name\(/, "the bundle did not keep names, so this test proves nothing");
  const out = execFileSync("node", ["-e", reader], { input: STREAM }).toString();
  assert.deepEqual(JSON.parse(out), claudeCodeEventsOf(STREAM, scrubSecrets));
});

test("transcript: a reader that throws answers only its error name and message, which the runner logs", () => {
  const secret = "SECRET-STREAM-TEXT";
  // Force a failure: swap the reader for one that throws a long message holding stream text.
  const program = readerOf("claude-code").replace(/const read = [\s\S]*?;\nconst scrub = [\s\S]*?;\nlet s = ""/, `const read = () => { throw new TypeError("bad ${secret} " + "x".repeat(500)); };\nconst scrub = () => "";\nlet s = ""`);
  assert.match(program, /new TypeError/, "the forced failure was not put in place");
  const out = execFileSync("node", ["-e", program], { input: STREAM }).toString();
  const failed = readerErrorOf(out);
  assert.equal(failed.name, "TypeError");
  assert.ok(failed.message.length <= 200);
  assert.deepEqual(Object.keys(failed).sort(), ["message", "name"]);
  assert.deepEqual(eventsOf(out), []);
  assert.equal(readerErrorOf(JSON.stringify(claudeCodeEventsOf(STREAM, scrubSecrets))), null);
  assert.equal(readerErrorOf("not json"), null);
  assert.match(readFileSync(new URL("../src/runner.js", import.meta.url), "utf8"), /transcript_reader_failed", name: failed\.name, message: failed\.message/);
});

test("transcript: what the Worker sends on is scrubbed and cut to fit the gateway's limit", () => {
  const events = eventsOf(JSON.stringify(claudeCodeEventsOf(STREAM, scrubSecrets)));
  const text = JSON.stringify(events);
  assert.equal(text.includes(FAKE_KEY), false);
  assert.ok(text.includes("[redacted]"));
  const many = Array.from({ length: 500 }, (_, i) => ({ who: "bot", text: `${i} ${"word ".repeat(700)}` }));
  const cut = eventsOf(JSON.stringify(many));
  assert.ok(cut.length > 0 && cut.length < many.length);
  assert.ok(JSON.stringify(cut).length <= MAX_EVENTS_CHARS);
  assert.deepEqual(eventsOf("garbage"), []);
});

test("transcript: the run writes JSON lines, and the result's counts are read from its last result line", () => {
  const [, , run] = runCommand();
  assert.match(run, /--output-format stream-json --verbose/);
  assert.match(run, /> \/tmp\/botrun\/out\.jsonl/);
  const [, , result] = resultCommand();
  assert.match(result, /out\.jsonl/);
  assert.match(result, /r\.type==="result"/);
  // Still counts only: the result's text never leaves. Its one read is a usage-limit test that yields a boolean.
  const reads = result.match(/o\.result[^,;]*/g) ?? [];
  assert.deepEqual(reads, ['o.result==="string"&&/\\b(hit|reached) your (weekly |daily |session |5-hour |usage )?limit\\b/i.test(o.result))||(typeof o.error==="string"&&/quota|resource.?exhausted|rate.?limit|\\b429\\b/i.test(o.error)))||undefined']);
});

test("transcript: a run's transcript is read and sent before its grant ends and its container goes", () => {
  const source = readFileSync(new URL("../src/runner.js", import.meta.url), "utf8");
  const poll = source.slice(source.indexOf("async poll()"), source.indexOf("async endRun("));
  assert.ok(poll.indexOf("this.transcript(") > 0);
  assert.ok(poll.indexOf("this.transcript(") < poll.indexOf("this.endRun("));
  const send = source.slice(source.indexOf("async transcript("), source.indexOf("async endRun("));
  assert.match(send, /"\/runner\/transcript"/);
  assert.match(send, /READER: reader/);
});

test("a screenshot command never leaves its one-time ticket in a transcript", () => {
  const value = "example-ticket-12345";
  const events = eventsOf(JSON.stringify([{ who: "bot", text: "curl -H 'X-Upload-Ticket: " + value + "'" }]));
  assert.match(JSON.stringify(events), /redacted/);
  assert.ok(!JSON.stringify(events).includes(value));
});

test("a quiet transcript reports measured overlap and distinguishes a pool failure from model or inbox failure", async () => {
  const {transcriptMarkdown}=await import("../../../packages/shared/src/botTranscript.cjs");
  const text=transcriptMarkdown({startedAt:1,endedAt:2,exit:75,diagnostics:{modelExit:0,poolFailed:true,
    helpers:{limit:10,running:0,peak:7,started:13,failed:1,details:"private details"}}});
  assert.match(text,/7 of 10 running together/);
  assert.match(text,/helper supervisor/);
  assert.doesNotMatch(text,/private details|model run failed|Inbox check/);
});

test("transcript: a long run's reader answers inside the gateway's limit, so its events still parse", () => {
  // 600 long replies would answer about 2.4 MB, past what the box hands back; the reader cuts them itself.
  const input = Array.from({ length: 600 }, (_, i) =>
    JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: i + " " + "x".repeat(3990) }] } })).join("\n");
  const out = execFileSync("node", ["-e", readerOf("claude-code")], { input, maxBuffer: 1 << 26 }).toString();
  assert.ok(out.length <= MAX_EVENTS_CHARS, `reader answered ${out.length} chars`);
  const events = eventsOf(out);
  assert.ok(events.length > 30);
  assert.ok(events[0].text.startsWith("0 "));
});
