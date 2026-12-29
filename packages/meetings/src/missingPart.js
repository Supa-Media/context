/**
 * What a meeting's note is missing that the meeting itself still holds.
 *
 * A note is written once, create-only, and a second finalize of the same
 * meeting meets it at its own path. That second finalize used to be read as a
 * retry whose answer was lost — the note *is* the meeting, so answer with it —
 * which is right when the two writes carried the same meeting and silently
 * wrong when they did not. On 2026-11-30 a second browser tab filed a meeting
 * after its first two minutes while the first tab went on recording it for
 * thirty-seven more; when the first tab ended it, its finalize found the
 * two-minute note at its path, took it as its own, and the rest of the
 * transcript was written nowhere.
 *
 * So the second finalize asks this first: of the transcript this device holds,
 * what does the note not have yet? The answer is the tail, as a part for
 * `continueMeetingNote` to splice in after a seam — the note's own text is
 * kept byte for byte, the same promise a resumed part keeps — or `null` when
 * the note already has everything and the old answer stands.
 *
 * ## How "already in the note" is decided
 *
 * By the note's own words, not a count. Every segment that starts before the
 * note's last transcript clock is in it: that note was rendered from a prefix
 * of this same session. From that clock on, the note's last line is a *turn*
 * — several segments joined — so a segment is in the note when its words are.
 * The first one that is not starts the tail, and everything after it is the
 * tail, whatever it says: "yeah" said again at minute thirty is not "yeah"
 * from minute one.
 */

import { parseMeetingNote, RESUMED_PREFIX } from "./note.js";

/** `**[01:26] …` or `**[1:02:03] …`, as `renderTurn` writes a clock. */
const CLOCK = /^\*\*\[(?:(\d+):)?(\d{2}):(\d{2})\]/;

/** @param {unknown} text */
function words(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * The latest clock the note's transcript prints, in milliseconds. A note with
 * no transcript clock answers -1, so every segment is a candidate.
 *
 * @param {string} transcript
 */
function lastClockMs(transcript) {
  let last = -1;
  for (const line of transcript.split("\n")) {
    const clock = CLOCK.exec(line);
    if (!clock) continue;
    const ms = ((Number(clock[1] ?? 0) * 60 + Number(clock[2])) * 60 + Number(clock[3])) * 1000;
    if (ms > last) last = ms;
  }
  return last;
}

/**
 * The part of `session` the note at `markdown` lacks, or `null`.
 *
 * `null` too when the note is not this meeting's, so a caller can never splice
 * one meeting into another's file.
 *
 * With `status`, the note also lacks something when it says another status
 * or misses typed notes, even with every word in it: a note saved while the
 * meeting was still recording is completed at its end by a part with no
 * transcript, which moves its status and adds what was typed.
 *
 * @param {string} markdown  The note as it is in the bucket now.
 * @param {import("./protocol.js").MeetingSession} session  The whole meeting, as this device holds it.
 * @param {{status?: string}} [options]
 * @returns {import("./note.js").MeetingPart | null}
 */
export function missingMeetingPart(markdown, session, options = {}) {
  if (!session || !Array.isArray(session.transcript)) return null;
  const parsed = parseMeetingNote(String(markdown ?? ""));
  if (parsed.frontmatter["meeting-id"] !== session.id) return null;

  const transcript = parsed.transcript ?? "";
  const since = lastClockMs(transcript);
  /*
    The words of the note's last turns: every line from the first one that
    carries the last clock. Not the whole transcript, where a short "yeah"
    from minute one would pass for the "yeah" at minute two.
  */
  const lines = transcript.split("\n");
  const from = Math.floor(since / 1000) * 1000;
  const firstLast = lines.findIndex((line) => {
    const clock = CLOCK.exec(line);
    if (!clock) return false;
    const ms = ((Number(clock[1] ?? 0) * 60 + Number(clock[2])) * 60 + Number(clock[3])) * 1000;
    return ms >= from;
  });
  const said = words(
    (firstLast === -1 ? [] : lines.slice(firstLast))
      .filter((line) => !line.startsWith(RESUMED_PREFIX))
      .join(" "),
  );

  const ordered = [...session.transcript]
    .filter((segment) => segment && words(segment.text) !== "")
    .sort((a, b) => a.startMs - b.startMs);
  /*
    `from` is floored to the second the clock prints: a segment that starts in
    the same second as the note's last line may be in that line, so it is
    judged by its words like everything after it.
  */
  const first = ordered.findIndex(
    (segment) => segment.startMs >= from && !said.includes(words(segment.text)),
  );
  const typed = typeof session.notes === "string" ? session.notes.trim() : "";
  const noteTyped = (parsed.notes ?? "").trim();
  const newTyped =
    typed === "" || noteTyped.includes(typed)
      ? ""
      : typed.startsWith(noteTyped)
        ? typed.slice(noteTyped.length).trim()
        : typed;
  if (first === -1) {
    const status = options.status;
    const restated = typeof status === "string" && parsed.frontmatter.status !== status;
    const fallback = session.transcription === "cloud" && parsed.frontmatter.transcription === "on-device";
    if (!restated && !fallback && newTyped === "") return null;
  }

  const tail = first === -1 ? [] : ordered.slice(first);
  const tailStart = first === -1 ? (ordered.at(-1)?.endMs ?? 0) : tail[0].startMs;
  const started = Date.parse(session.startedAt);

  return {
    session: {
      ...session,
      // The seam's stamp, and so the part's identity for a retry: when the
      // missing words begin, not when the meeting did.
      startedAt: Number.isFinite(started) ? new Date(started + tailStart).toISOString() : session.startedAt,
      transcript: tail,
      flags: (session.flags ?? []).filter((flag) => typeof flag?.at === "number" && flag.at >= tailStart),
      notes: newTyped,
    },
    // The segments keep their own clocks from the meeting's start.
    offsetMs: 0,
    previousEndedAt: null,
  };
}
