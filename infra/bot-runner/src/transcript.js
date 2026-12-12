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
export const EVENT_READERS = Object.freeze({ "claude-code": claudeCodeEventsOf });

/**
 * Prints the run's events as one JSON array, a reader failure as `{ readerError }`, or `[]` when node itself cannot
 * run; the reader's source comes in `READER`.
 */
export function transcriptCommand() {
  return ["bash", "-c", `node -e "$READER" < ${RUN_OUTPUT} 2>/dev/null || echo '[]'`];
}

/** How long a reader failure's name and message may be when they come back out of the container. */
const MAX_ERROR_NAME = 80;
const MAX_ERROR_MESSAGE = 200;

/**
 * The `READER` program for a harness, or null when the runner has no reader for it.
 *
 * Wrangler bundles the Worker with esbuild's keep-names, which wraps the reader's inner functions in `__name(...)`;
 * outside the bundle that helper does not exist, so the program defines a no-op one first (#727's empty transcripts).
 * A reader that throws answers `{ readerError: { name, message } }` instead of events: only the error's name and
 * message, cut short, never the stream or what was read from it.
 */
export function readerOf(harness) {
  const reader = EVENT_READERS[harness];
  if (typeof reader !== "function") return null;
  return [
    "const __name = (fn) => fn;",
    `const read = ${reader.toString()};`,
    'let s = "";',
    'process.stdin.setEncoding("utf8");',
    'process.stdin.on("data", (d) => { s += d; }).on("end", () => {',
    "  let out;",
    "  try {",
    "    out = JSON.stringify(read(s));",
    "  } catch (e) {",
    `    out = JSON.stringify({ readerError: { name: String((e && e.name) || "Error").slice(0, ${MAX_ERROR_NAME}), message: String((e && e.message) || "").slice(0, ${MAX_ERROR_MESSAGE}) } });`,
    "  }",
    "  process.stdout.write(out);",
    "});",
  ].join("\n");
}

/** A reader failure the container answered with, as `{ name, message }` and nothing else, or null. */
export function readerErrorOf(stdout) {
  let answer;
  try {
    answer = JSON.parse(String(stdout).trim() || "[]");
  } catch {
    return null;
  }
  const error = answer && typeof answer === "object" && !Array.isArray(answer) ? answer.readerError : null;
  if (!error || typeof error !== "object") return null;
  return { name: String(error.name ?? "Error").slice(0, MAX_ERROR_NAME), message: String(error.message ?? "").slice(0, MAX_ERROR_MESSAGE) };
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
