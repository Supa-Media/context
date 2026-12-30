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
  const local = renderMeetingNote({ ...whole(), transcription: "on-device" }, { now: NOW });
  const fallback = missingMeetingPart(local, whole());
  check("a cloud fallback with no new words updates the existing disclosure",
    fallback?.session.transcript.length === 0 &&
    parseMeetingNote(continueMeetingNote(local, fallback, { now: NOW })).frontmatter.transcription === "cloud");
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

  const seamless = continueMeetingNote(note, part, { now: NOW, seam: false, status: "complete" });
  check("more of the same recording goes in without a seam", !seamless.includes("_Resumed "));
  check("and the status can be moved on with it", parseMeetingNote(seamless).frontmatter.status === "complete");
  check("a seamless completion is missing nothing after", missingMeetingPart(seamless, whole()) === null);

  /*
    A note saved while the meeting was still recording already holds every
    word when the meeting ends. It still lacks its final status and what was
    typed, and nothing is added to its transcript for them.
  */
  const saved = renderMeetingNote({ ...whole(), state: "recording", notes: "" }, { now: NOW });
  check("a saved note with every word is missing nothing without a status", missingMeetingPart(saved, whole()) === null);
  const closing = missingMeetingPart(saved, { ...whole(), notes: "ask about Monday" }, { status: "complete" });
  check("with a status it lacks the status and the typing", closing !== null && closing.session.transcript.length === 0);
  const closed = continueMeetingNote(saved, closing, { now: NOW, seam: false, status: "complete" });
  check("the transcript is left as it was", parseMeetingNote(closed).transcript === parseMeetingNote(saved).transcript);
  check("the status moves on", parseMeetingNote(closed).frontmatter.status === "complete");
  check("the typing goes in", (parseMeetingNote(closed).notes ?? "").includes("ask about Monday"));
  check(
    "and then nothing is missing",
    missingMeetingPart(closed, { ...whole(), notes: "ask about Monday" }, { status: "complete" }) === null,
  );

  /*
    The recovered note of 2026-11-30 ends in two lines at one clock, and one
    segment's words differ from the line only in case. Neither is missing.
  */
  const twoAtOnce = `${note.trimEnd()}\n\n**[39:00] Speaker** — Cool\n\n**[39:00] Speaker** — Okay, cool\n`;
  const ending = {
    ...whole(),
    transcript: [
      ...whole().transcript.slice(0, 2),
      segment({ id: "x", startMs: 39 * 60_000, endMs: 39 * 60_000 + 500, text: "cool" }),
      segment({ id: "y", startMs: 39 * 60_000 + 400, endMs: 39 * 60_000 + 900, text: "Okay, cool" }),
    ],
  };
  check("lines that share the last clock are all read, case aside", missingMeetingPart(twoAtOnce, ending) === null);

  check(
    "another meeting's note is never spliced into",
    missingMeetingPart(note, { ...whole(), id: OTHER_ID }) === null,
  );
}
