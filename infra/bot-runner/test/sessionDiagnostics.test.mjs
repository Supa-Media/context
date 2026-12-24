import test from "node:test";
import assert from "node:assert/strict";
import { helperCounts } from "../../../packages/shared/src/botRunErrors.cjs";
import { transcriptMarkdown } from "../../../packages/shared/src/botTranscript.cjs";

const token = "sk-ant-" + "Ab3".repeat(20);
test("session summaries retain helper metadata, scrub before cutting, and never copy prompts or results", () => {
  const helpers = { limit: 2, started: 2, running: 0, peak: 2, failed: 1, details: [
    { group: 0, model: "model-a", claims: ["claim-a"], minutes: 2, toolCalls: 3, status: "done", prompt: "private prompt" },
    { group: 1, model: "model-b", claims: [], minutes: 1, toolCalls: 0, status: "failed", result: "private result" },
  ] };
  assert.equal(helperCounts(helpers).details.length, 2);
  const out = transcriptMarkdown({ startedAt: 0, endedAt: 60000, exit: 0, diagnostics: { helpers },
    events: [{ who: "tool", name: "read", error: true, path: "a/" + token, errorMessage: "failure " + token, result: "private result" }], sessionDiagnostics: true });
  assert.match(out, /```csv/);
  assert.match(out, /claim-a/);
  assert.match(out, /model-b/);
  assert.match(out, /\[redacted\]/);
  assert.ok(!out.includes(token));
  const summary = out.split("## Run")[0];
  assert.ok(!summary.includes("private prompt") && !summary.includes("private result"));
});

test("serialized reader scrubs failed tool fields before sending them out", async () => {
  const { execFileSync } = await import("node:child_process");
  const { readerOf } = await import("../src/transcript.js");
  const input = [
    { type: "assistant", message: { content: [{ type: "tool_use", id: "tool1", name: "Read", input: { path: "/" + token } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tool1", is_error: true, content: "failed " + token }] } },
  ].map(JSON.stringify).join("\n");
  const output = execFileSync(process.execPath, ["-e", readerOf("claude-code")], { input }).toString();
  const [event] = JSON.parse(output);
  assert.equal(event.error, true);
  assert.match(event.path, /\[redacted\]/);
  assert.match(event.errorMessage, /\[redacted\]/);
  assert.ok(!output.includes(token));
});
