/**
 * Writing a meeting note's `## Summary`: when one is due, asking for a draft, having it checked, and putting it in the
 * note. What a summary says is `../src/summary.js`. Context's side is `apps/mcp/src/meetings/summarize.js`, which holds
 * the person's yes to AI, the allowance, the model and its bill, so nothing here can reach a model without them:
 *
 *  - `notes`: `read(path)` and `save({path, text, etag, summary})`, Context's own read and save as the caller.
 *  - `begin()`: asked once, right before a model is needed. `{refused: status}` when there may be no call, with `paying`
 *    beside "waiting"; else `{ask, prompts, names, done}`. `ask(request)` is one model call and gives back what it filled
 *    in, or null; `done({failed})` reports what the calls cost.
 *  - `now()`.
 *
 * A summary a person typed is never replaced on its own. Only an empty, waiting or failed section is filled without
 * `force`, and `force` is the Redo button, which a person pressed. A note that changed while the model was writing is
 * read again and only its summary is replaced, so somebody typing in `## My notes` loses nothing.
 */

import {
  MIN_TRANSCRIPT_WORDS,
  SUMMARY_FAILED,
  SUMMARY_TOO_SHORT,
  buildCheckRequest,
  buildSummaryRequest,
  isStillRecording,
  needsAutomaticSummary,
  readSummaryOutput,
  renderSummary,
  replaceSummary,
  summaryState,
  transcriptWords,
  waitingSummary,
} from "../src/summary.js";

const ACTIVITY_LINE = "summarized this meeting";

/** A note that isn't there, can't be read or is a drawing is no meeting to summarize. */
async function readMeeting(notes, path) {
  const read = await notes.read(path);
  return typeof read?.text === "string" ? read : null;
}

/**
 * Replace the summary section and write, retrying once against a note that
 * changed meanwhile. Without `force`, a section somebody filled in during the
 * wait is left alone.
 */
async function writeSummary(notes, meeting, body, { force }) {
  let current = meeting;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) {
      current = await readMeeting(notes, current.path);
      if (!current) return "failed";
      const state = summaryState(current.text);
      if (state === "not_meeting") return "skipped";
      if (!force && state === "written") return "skipped";
    }
    const next = replaceSummary(current.text, body);
    if (next === null) return "skipped";
    if (next === current.text) return "written";
    const saved = await notes.save({ path: current.path, text: next, etag: current.etag, summary: ACTIVITY_LINE });
    if (saved.answer) return "written";
    if (!saved.conflict) return "failed";
  }
  return "conflict";
}

/** The date the meeting started, which is what "Monday" in it is relative to. */
function meetingDay(markdown, now) {
  const started = /^started:\s*"?(\d{4}-\d{2}-\d{2})/m.exec(String(markdown).split("\n---")[0] ?? "");
  return started ? started[1] : new Date(now).toISOString().slice(0, 10);
}

/** One model call, as the renderer reads it, or `null`. */
async function askFor(ask, request) {
  const args = await ask(request);
  return args ? readSummaryOutput(args) : null;
}

/**
 * Write and check. `null` when no usable summary came back; a failed check
 * keeps the draft, since a summary that was not double-checked is still better
 * than none.
 */
export async function draftSummary(markdown, { instruction, today, names }, { ask, prompts }) {
  const draft = await askFor(ask, buildSummaryRequest(markdown, { instruction, today, names, system: prompts.write }));
  if (!draft) return null;
  try {
    return (await askFor(ask, buildCheckRequest(markdown, draft, { today, names, system: prompts.check }))) ?? draft;
  } catch {
    return draft;
  }
}

/**
 * Summarize one meeting note.
 *
 * @param {{path: string, instruction?: string, force?: boolean}} request
 * @returns {Promise<"written"|"skipped"|"recording"|"waiting"|"too_short"|"not_allowed"|"unavailable"|"failed"|"conflict">}
 */
export async function summarizeMeeting(request, { notes, begin, now }) {
  const meeting = await readMeeting(notes, request.path);
  if (!meeting) return "skipped";
  const state = summaryState(meeting.text);
  if (state === "not_meeting") return "skipped";
  if (!request.force && !needsAutomaticSummary(meeting.text)) {
    // A short meeting gets its one line once, without a model call.
    if (state === "placeholder" && !isStillRecording(meeting.text) && transcriptWords(meeting.text) < MIN_TRANSCRIPT_WORDS) {
      const done = await writeSummary(notes, meeting, SUMMARY_TOO_SHORT, { force: false });
      return done === "written" ? "too_short" : done;
    }
    return isStillRecording(meeting.text) ? "recording" : "skipped";
  }
  if (transcriptWords(meeting.text) < MIN_TRANSCRIPT_WORDS) {
    const done = await writeSummary(notes, meeting, SUMMARY_TOO_SHORT, { force: true });
    return done === "written" ? "too_short" : done;
  }

  const run = await begin();
  if (run.refused) {
    // Only a section with nothing of value in it learns about the wait; a
    // Redo over a real summary leaves that summary where it is.
    if (run.refused === "waiting" && (state === "placeholder" || state === "failed")) {
      await writeSummary(notes, meeting, waitingSummary({ paying: run.paying === true }), { force: false });
    }
    return run.refused;
  }

  let output = null;
  try {
    output = await draftSummary(
      meeting.text,
      {
        instruction: typeof request.instruction === "string" ? request.instruction : undefined,
        today: meetingDay(meeting.text, now()),
        names: run.names,
      },
      run,
    );
  } catch {
    output = null;
  }

  if (!output) {
    await run.done({ failed: true });
    // A Redo that failed keeps what was there; an empty section says it failed.
    if (state !== "written" && state !== "too_short") {
      await writeSummary(notes, meeting, SUMMARY_FAILED, { force: false });
    }
    return "failed";
  }
  const done = await writeSummary(notes, meeting, renderSummary(output), { force: request.force === true });
  await run.done({ failed: false });
  return done;
}
