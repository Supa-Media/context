/**
 * One log line when reading a person's texts fails, so "texts could not be
 * read just now" can be traced to the stage that broke. Before this the texts
 * tools caught every error and dropped it.
 *
 * The person still sees the same words; only the log line and the result's
 * `reason` are new. The line names the workspace by id and nothing else about
 * the person. Error text goes through `redactFailureText` first, because a
 * bucket or fetch error can quote an object key (a backup key holds a chat
 * id, and that can be a phone number), a URL with a query string, or an
 * address.
 */

import { failureDetailOf } from "../search/d1/client.js";

/** Where reading texts can fail. The value is the `reason` put on the tool's error result. */
export const TEXTS_STAGE = Object.freeze({
  /** Listing the backup log or its pending markers in the bucket. */
  fetchLog: "fetch_log",
  /** Reading one log object out of the bucket. */
  readLog: "read_log",
  /** Writing the index: its tables, rows, state, or clearing a marker. */
  writeIndex: "write_index",
  /** Asking the index: its state, or the search, list or read itself. */
  query: "query",
  /** No search database could be opened for this workspace. */
  noIndex: "no_index",
});

const STAGES = new Set(Object.values(TEXTS_STAGE));
const MOST = { message: 300, stack: 1500 };

/** Tag an error with the stage it came from, unless an inner stage already did. Answers the error, to rethrow. */
export function atStage(error, stage) {
  if (error !== null && typeof error === "object" && !STAGES.has(error.textsStage)) {
    try {
      error.textsStage = stage;
    } catch {
      // A frozen error keeps no stage; the caller's own stage stands in.
    }
  }
  return error;
}

/** Run `work`, tagging anything it throws with `stage`. */
export async function staged(stage, work) {
  try {
    return await work();
  } catch (error) {
    throw atStage(error, stage);
  }
}

/** The stage an error was tagged with, or `fallback`. */
export function stageOf(error, fallback) {
  return error !== null && typeof error === "object" && STAGES.has(error.textsStage) ? error.textsStage : fallback;
}

/**
 * Text from an error, with what could name a person or a key taken out:
 * backup object keys, URL queries, addresses, and any run of 7 or more digits
 * (a phone number, with or without spaces, dots, dashes or brackets).
 */
export function redactFailureText(value, most = MOST.message) {
  if (value === undefined || value === null) return null;
  const text = String(value)
    .replace(/\.context\/\S*/g, "[key]")
    .replace(/\b(?:log|pending)\/\d{4}\/\S*/g, "[key]")
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s?#]*)\?[^\s#)'"]*/gi, "$1?[query]")
    .replace(/[^\s@()<>'"]+@[^\s@()<>'"]+\.[a-z]{2,}/gi, "[address]")
    .replace(/\+?\(?\d(?:[\s().-]*\d){6,}/g, "[number]");
  return text.length > most ? `${text.slice(0, most)}…` : text;
}

function statusOf(error) {
  for (const candidate of [error?.status, error?.statusCode, error?.response?.status, error?.cause?.status]) {
    if (Number.isInteger(candidate)) return candidate;
  }
  return null;
}

/** The log line's fields for one error. Exported for its tests. */
export function failureFields(error) {
  const cause = error?.cause;
  return {
    name: typeof error?.name === "string" ? error.name : typeof error,
    message: redactFailureText(error?.message ?? (typeof error === "string" ? error : null)),
    code: typeof error?.code === "string" || Number.isInteger(error?.code) ? error.code : null,
    cause:
      cause === undefined || cause === null
        ? null
        : {
            message: redactFailureText(typeof cause === "object" ? cause.message : cause),
            code: typeof cause?.code === "string" || Number.isInteger(cause?.code) ? cause.code : null,
          },
    status: statusOf(error),
    d1: failureDetailOf(error),
    stack: redactFailureText(error?.stack, MOST.stack),
  };
}

/**
 * Log one failure and answer its reason code. `tool` is the texts tool (or
 * the write path) that failed; `fallback` is the stage when the error carries
 * none of its own.
 */
export function logTextsFailure(store, { tool, fallback, error }) {
  const reason = stageOf(error, fallback);
  try {
    console.error(
      JSON.stringify({
        event: "texts_failed",
        tool,
        stage: reason,
        workspace: store?.workspaceId ?? null,
        error: failureFields(error),
      }),
    );
  } catch {
    // A log line never turns a refusal into a crash.
  }
  return reason;
}
