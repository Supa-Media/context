/**
 * A NOTE FILED FROM FEWER MINUTES THAN THE MEETING — `src/missingPart.js`.
 *
 * On 2026-11-30 a second browser tab filed a meeting after two minutes while
 * the first tab recorded thirty-seven more; the first tab's finalize then met
 * the short note at its own path and wrote nothing. These checks hold the
 * question that finalize now asks first: what does the note lack?
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted. Counts are FAIL lines across the
 * whole package suite.
 *
 *   `missingMeetingPart` always answering null                     1, then the suite throws
 *   the meeting-id check removed                                             1
 *   the words check removed (every segment after the last clock is "new")   3
 */

import { continueMeetingNote, continuesMeetingNote, parseMeetingNote, renderMeetingNote } from "../src/note.js";
import { missingMeetingPart } from "../src/missingPart.js";
import { applyLog, createSession } from "../src/session.js";
import { FIXTURE_ID, OTHER_ID, at, segment } from "./fixtures.mjs";

const NOW = "2026-03-04T10:00:00.000Z";

/** The meeting as the recording tab holds it: forty minutes. */
function whole() {
  const base = createSession({
    id: FIXTURE_ID,
    title: "Untitled meeting",
    startedAt: at(0),
    transcription: "cloud",
    device: { platform: "web", name: "Browser" },
  });
  return applyLog(base, [
    { type: "start", at: at(0) },
    {
      type: "segments",
      segments: [
        segment({ id: "a", startMs: 0, endMs: 4000, text: "what are some things we want to test" }),
        segment({ id: "b", startMs: 86_000, endMs: 90_000, text: "we need to run a pass" }),
        segment({ id: "c", startMs: 92_000, endMs: 95_000, text: "the pages are ugly" }),
        segment({ id: "d", startMs: 30 * 60_000, endMs: 30 * 60_000 + 4000, text: "ship it on Monday" }),
        segment({ id: "e", startMs: 39 * 60_000, endMs: 39 * 60_000 + 4000, text: "yeah" }),
      ],
    },
    { type: "end", at: at(40) },
  ]);
}

/** The note the other tab filed: the first two segments, ended at minute two. */
function shortNote() {
  const session = whole();
  return renderMeetingNote(
    {
      ...session,
      transcript: session.transcript.slice(0, 2),
      endedAt: at(2),
      recordedMs: 2 * 60_000,
      state: "complete",
      notePath: "inbox/meetings/x.md",
    },
    { now: NOW },
  );
}

export function runMissingPartChecks(check) {
  const note = shortNote();
  const part = missingMeetingPart(note, whole());

  check("a note filed from the first minutes is missing the rest", part !== null);
  check(
    "the missing part starts at the first segment the note lacks",
    part?.session.transcript.map((s) => s.id).join(",") === "c,d,e",
  );

  const completed = continueMeetingNote(note, part, { now: NOW });
  const transcript = parseMeetingNote(completed).transcript ?? "";
  check("the rest lands in the note, at its own clocks", transcript.includes("[30:00]") && transcript.includes("ship it on Monday"));
  const body = (text) => text.slice(text.indexOf("\n# "));
  check("what the note had is kept as it was", body(completed).startsWith(body(note).trimEnd()));
  check("the note now says how long the meeting really was", parseMeetingNote(completed).frontmatter.duration === "40m");

  check("a completed note is missing nothing", missingMeetingPart(completed, whole()) === null);
  check("and a retry finds its own seam", continuesMeetingNote(completed, part));

  const full = renderMeetingNote({ ...whole(), state: "complete", notePath: "inbox/meetings/x.md" }, { now: NOW });
  check("a note with the whole meeting is missing nothing", missingMeetingPart(full, whole()) === null);

  check(
    "another meeting's note is never spliced into",
    missingMeetingPart(note, { ...whole(), id: OTHER_ID }) === null,
  );
}
