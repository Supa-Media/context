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

import { harnesses } from "./harnesses.js";
export { claudeCodeEventsOf, codexEventsOf, googleEventsOf } from "./readers.js";
export const EVENT_READERS = Object.freeze(Object.fromEntries(
  Object.entries(harnesses).map(([id, adapter]) => [id, adapter.readEvents]),
));

/** Prints the run's events as one JSON array, or `[]`; the reader's source comes in `READER`. */
export function transcriptCommand() {
  return ["bash", "-c", `node -e "$READER" < ${RUN_OUTPUT} 2>/dev/null || echo '[]'`];
}

/** The `READER` program for a harness, or null when the runner has no reader for it. */
export function readerOf(harness) {
  const reader = Object.hasOwn(EVENT_READERS, harness) ? EVENT_READERS[harness] : null;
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
