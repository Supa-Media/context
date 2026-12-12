/**
 * A run's visible transcript, as the runner reads it (`src/transcript.js`): what the bot said and the tools it called,
 * never its thinking, cut to fit, with secrets already scrubbed before anything leaves the Worker. Fake values only.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

import { build } from "esbuild";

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
        { type: "tool_use", id: "tu_1", name: "Bash", input: { command: "/tmp/run/next-asks" } },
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
    const out = execFileSync("node", ["-e", readerOf(harness)], { input: STREAM }).toString();
    assert.deepEqual(JSON.parse(out), claudeCodeEventsOf(STREAM));
  }
  assert.equal(readerOf("grok"), null);
  // The reader comes in the environment and reads the run's own output file; nothing is an argument.
  const [, , script] = transcriptCommand();
  assert.match(script, /node -e "\$READER" < \/tmp\/run\/out\.jsonl/);
  assert.equal(RUN_OUTPUT, "/tmp/run/out.jsonl");
});

test("transcript: what the Worker sends on is scrubbed and cut to fit the gateway's limit", () => {
  const events = eventsOf(JSON.stringify(claudeCodeEventsOf(STREAM)));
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
  assert.match(run, /> \/tmp\/run\/out\.jsonl/);
  const [, , result] = resultCommand();
  assert.match(result, /out\.jsonl/);
  assert.match(result, /r\.type==="result"/);
  // Still counts only: the result's text never leaves.
  assert.equal(result.includes("o.result"), false);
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

/**
 * transcript.js as the deployed Worker has it: wrangler bundles with esbuild's keep-names, which wraps the reader's
 * inner functions in `__name(...)`. Every saved transcript came back empty until the reader brought its own (#727).
 */
async function bundledTranscript() {
  const dir = mkdtempSync(join(tmpdir(), "bot-runner-transcript-"));
  try {
    const out = join(dir, "transcript.mjs");
    await build({
      entryPoints: [fileURLToPath(new URL("../src/transcript.js", import.meta.url))],
      bundle: true,
      keepNames: true,
      format: "esm",
      platform: "neutral",
      outfile: out,
      logLevel: "silent",
    });
    return await import(pathToFileURL(out).href);
  } finally {
    // Once imported, the module no longer needs its file.
    rmSync(dir, { recursive: true, force: true });
  }
}

test("transcript: the reader still runs on its own after the Worker's keep-names bundle", async () => {
  const bundled = await bundledTranscript();
  for (const harness of botRunner.CLOUD_HARNESSES) {
    const program = bundled.readerOf(harness);
    // The bundle does wrap the reader, so this run is the deployed one, not the source's.
    assert.match(program, /__name\(/);
    const out = execFileSync("node", ["-e", program], { input: STREAM }).toString();
    assert.equal(readerErrorOf(out), null);
    const events = JSON.parse(out);
    assert.ok(events.length > 0);
    assert.deepEqual(events, claudeCodeEventsOf(STREAM));
  }
});

test("transcript: a reader that fails gives back its error's name and message only, and no events", async () => {
  const bundled = await bundledTranscript();
  // Without its own __name the bundled reader fails the way every run's did before #727's fix.
  const program = bundled.readerOf("claude-code").replace("const __name = (fn) => fn;", "");
  const out = execFileSync("node", ["-e", program], { input: STREAM }).toString();
  assert.deepEqual(readerErrorOf(out), { name: "ReferenceError", message: "__name is not defined" });
  assert.deepEqual(Object.keys(JSON.parse(out)), ["readerError"]);
  assert.deepEqual(Object.keys(JSON.parse(out).readerError).sort(), ["message", "name"]);
  // Nothing of the stream comes back: not the bot's words, not a tool, not a result, not the key.
  for (const piece of ["Two asks waiting", "mcp__context__write", "refused: not yours", "next-asks", FAKE_KEY]) assert.equal(out.includes(piece), false, piece);
  assert.deepEqual(eventsOf(out), []);
  // A long message is cut, and what is not a failure is not read as one.
  const long = readerErrorOf(JSON.stringify({ readerError: { name: "E".repeat(500), message: "m".repeat(5000), stack: "at secret" } }));
  assert.ok(long.name.length <= 80 && long.message.length <= 200);
  assert.deepEqual(Object.keys(long).sort(), ["message", "name"]);
  assert.equal(readerErrorOf("[]"), null);
  assert.equal(readerErrorOf(JSON.stringify(claudeCodeEventsOf(STREAM))), null);
  assert.equal(readerErrorOf("garbage"), null);
});

test("transcript: the runner logs a reader failure by its name and message alone, and still sends the run's transcript", () => {
  const source = readFileSync(new URL("../src/runner.js", import.meta.url), "utf8");
  const send = source.slice(source.indexOf("async transcript("), source.indexOf("async endRun("));
  assert.match(send, /readerErrorOf\(stdout\)/);
  assert.match(send, /log\(\{ event: "transcript_reader_failed", name: failed\.name, message: failed\.message \}\)/);
  assert.match(send, /"\/runner\/transcript"/);
  // The [] fallback stays for when node itself cannot run.
  assert.match(transcriptCommand()[2], /\|\| echo '\[\]'$/);
});
