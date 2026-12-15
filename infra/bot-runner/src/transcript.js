/**
 * A run's visible transcript, read from the harness's own output when the run ends (`botTranscript.cjs` in shared says
 * what is kept and why). Each harness the runner can start has a reader here that turns its output into the shared
 * event shape; a harness added to `CLOUD_HARNESSES` without one fails the tests.
 *
 * The reader runs inside the container, over the output file, so only the short events leave it: its source is sent
 * as the `READER` environment variable, never as an argument, and it must not name anything outside itself.
 */

import botTranscript from "../../../packages/shared/src/botTranscript.cjs";

const { cleanEvents } = botTranscript;

export const RUN_OUTPUT = "/tmp/run/out.jsonl";

/**
 * Claude Code's `--output-format stream-json --verbose`: one JSON object a line. An `assistant` line's text blocks are
 * what the bot said and its `tool_use` blocks the tools it called; a `user` line's `tool_result` blocks answer them by
 * id. `thinking` and `redacted_thinking` blocks are never read, and neither is the prompt. A line with a
 * `parent_tool_use_id` came from a helper agent.
 */
export function claudeCodeEventsOf(text) {
  const MAX_EVENTS = 600;
  const MAX_TEXT = 4000;
  const MAX_RESULT = 240;
  const events = [];
  const byId = new Map();
  const short = (value, max) => {
    const s = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
    return s.length > max ? s.slice(0, max) : s;
  };
  const resultText = (content) => {
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return "";
    return content.map((part) => (part && part.type === "text" && typeof part.text === "string" ? part.text : part && part.type ? `[${part.type}]` : "")).join(" ");
  };
  for (const line of String(text).split("\n")) {
    if (events.length >= MAX_EVENTS) break;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (!row || typeof row !== "object" || !row.message || !Array.isArray(row.message.content)) continue;
    const helper = typeof row.parent_tool_use_id === "string" && row.parent_tool_use_id !== "";
    for (const block of row.message.content) {
      if (!block || typeof block !== "object" || events.length >= MAX_EVENTS) continue;
      if (row.type === "assistant" && block.type === "text" && typeof block.text === "string" && block.text.trim() !== "") {
        events.push({ who: "bot", helper, text: block.text.slice(0, MAX_TEXT) });
      } else if (row.type === "assistant" && block.type === "tool_use" && typeof block.name === "string") {
        const event = { who: "tool", helper, name: short(block.name, 80), result: "", error: false };
        if (typeof block.id === "string") byId.set(block.id, event);
        events.push(event);
      } else if (row.type === "user" && block.type === "tool_result" && byId.has(block.tool_use_id)) {
        const event = byId.get(block.tool_use_id);
        event.result = short(resultText(block.content), MAX_RESULT);
        event.error = block.is_error === true;
      }
    }
  }
  return events;
}

/** The reader for each harness a Cloudflare run can start (`CLOUD_HARNESSES`). */
export function codexEventsOf(text) {
  const events = [];
  for (const line of String(text).split("\n")) {
    if (events.length >= 600) break;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    const item = row?.item;
    if (row?.type !== "item.completed" || !item) continue;
    if (item.type === "agent_message" && typeof item.text === "string") {
      events.push({ who: "bot", helper: false, text: item.text.slice(0, 4000) });
    } else if (["mcp_tool_call","command_execution","file_change","collab_tool_call","web_search"].includes(item.type)) {
      events.push({ who: "tool", helper: false, name: String(item.tool || item.type).slice(0, 80), result: "", error: item.status === "failed" });
    }
  }
  return events;
}

export function googleEventsOf(text) {
  const events = [];
  for (const line of text.split("\n")) {
    if (events.length >= 600) break;
    try {
      const row = JSON.parse(line);
      if (row.event === "tool" && /^[a-zA-Z0-9_.-]{1,120}$/.test(row.name))
        events.push({who:"tool",helper:false,name:row.name,result:"",error:false});
      if (row.event === "result" && typeof row.result?.response === "string")
        events.push({who:"bot",helper:false,text:row.result.response.slice(0,4000)});
    } catch {}
  }
  return events;
}
export const EVENT_READERS = Object.freeze({ antigravity:googleEventsOf, codex: codexEventsOf, "claude-code": claudeCodeEventsOf });

/** Prints the run's events as one JSON array, or `[]`; the reader's source comes in `READER`. */
export function transcriptCommand() {
  return ["bash", "-c", `node -e "$READER" < ${RUN_OUTPUT} 2>/dev/null || echo '[]'`];
}

/** The `READER` program for a harness, or null when the runner has no reader for it. */
export function readerOf(harness) {
  const reader = EVENT_READERS[harness];
  if (typeof reader !== "function") return null;
  // The Worker is bundled with keep_names, so the reader's source can call esbuild's `__name(fn, "name")`; the
  // container's node has no such helper, and without this every run read as having no visible output.
  return `const __name = (target) => target;\nconst read = ${reader.toString()};\nlet s = "";\nprocess.stdin.setEncoding("utf8");\nprocess.stdin.on("data", (d) => { s += d; }).on("end", () => process.stdout.write(JSON.stringify(read(s))));`;
}

/** What the events sent to the gateway may weigh, inside its limit for this call (`gate.js`). */
export const MAX_EVENTS_CHARS = 180000;

/** The container's answer back to events, cleaned, scrubbed and cut to fit; anything unreadable is no events. */
export function eventsOf(stdout) {
  let events;
  try {
    events = cleanEvents(JSON.parse(String(stdout).trim() || "[]"));
  } catch {
    return [];
  }
  const kept = [];
  let size = 2;
  for (const event of events) {
    size += JSON.stringify(event).length + 1;
    if (size > MAX_EVENTS_CHARS) break;
    kept.push(event);
  }
  return kept;
}
